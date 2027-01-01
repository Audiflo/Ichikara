import type { LanguageModule, PhonemeDef, ReclistEntry, ReclistStyle, VoiceConfig } from "../core/types";
import { encodeWav } from "../core/dsp/wav";
import { renderPhonemes, ticksToDuration } from "../synth/renderer";
import { getLanguage } from "../langs";
import { elementAt, finiteInRange, integerInRange } from "../core/validation";

const DEFAULT_TEMPO = 120;
const DEFAULT_RESOLUTION = 480;
const SAMPLE_TICKS = 960;
const MAX_FILENAME_BYTES = 255;
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const ARTWORK_NAME = /^[A-Za-z0-9._-]+$/;
const PREROLL_SECONDS = 0.05;
const MAX_PREROLL_FRACTION = 0.25;
const UNVOICED_SAMPLE_GAIN = 0.5;
const OPENUTAU_CLASSIC_PHONEMIZERS: Record<string, Partial<Record<ReclistStyle, string>>> = {
  jp: { vcv: "OpenUtau.Plugin.Builtin.JapaneseVCVPhonemizer" },
};

export interface VoicebankSample {
  alias: string;
  filename: string;
  wav: ArrayBuffer;
  offset: number;
  consonant: number;
  cutoff: number;
  preutter: number;
  overlap: number;
  extraAliases: string[];
}

export interface VoicebankBundle {
  language: string;
  style: ReclistStyle;
  pitch: number;
  characterTxt: string;
  characterYaml: string;
  otoIni: string;
  samples: VoicebankSample[];
}

export interface BuildVoicebankOptions {
  language: string | LanguageModule;
  voice: VoiceConfig;
  style: ReclistStyle;
  pitch?: number;
  tempo?: number;
  resolution?: number;
  sampleTicks?: number;
  characterName?: string;
  artwork?: { icon?: string; portrait?: string };
}

function aliasToFilename(alias: string): string {
  const safe = alias.replace(/[^A-Za-z0-9]/g, "_");
  return `${WINDOWS_DEVICE.test(safe) ? "_" : ""}${safe}.wav`;
}

function validateIniField(value: string, name: string): void {
  if (!value.trim() || /[,=]/.test(value) || Array.from(value).some((char) => char.charCodeAt(0) < 32)) {
    throw new Error(`buildVoicebank: invalid ${name}`);
  }
}

function validateFilename(filename: string): void {
  validateIniField(filename, "filename");
  if (
    !/\.wav$/i.test(filename) ||
    /[<>:"/\\|?*]/.test(filename) ||
    WINDOWS_DEVICE.test(filename) ||
    new TextEncoder().encode(filename).length > MAX_FILENAME_BYTES
  ) {
    throw new Error(`buildVoicebank: invalid filename "${filename}"`);
  }
}

function validateArtworkName(name: string): void {
  if (!ARTWORK_NAME.test(name)) throw new Error(`buildVoicebank: invalid artwork filename "${name}"`);
}

function allocateFilenames(entries: ReclistEntry[]): (ReclistEntry & { filename: string })[] {
  const aliases = new Set<string>();
  const filenames = new Set<string>();
  return entries.map((entry) => {
    validateIniField(entry.alias, "alias");
    const extras = entry.extraAliases ?? [];
    if (aliases.has(entry.alias)) throw new Error(`buildVoicebank: duplicate alias "${entry.alias}"`);
    aliases.add(entry.alias);
    for (const extra of extras) {
      validateIniField(extra, "alias");
      if (aliases.has(extra)) throw new Error(`buildVoicebank: duplicate alias "${extra}"`);
      aliases.add(extra);
    }
    if (!entry.phonemes.length) throw new Error(`buildVoicebank: empty phonemes for alias "${entry.alias}"`);
    const requested = entry.filename ?? aliasToFilename(entry.alias);
    validateFilename(requested);
    let filename = requested;
    let suffix = 2;
    while (filenames.has(filename.normalize("NFC").toLowerCase())) {
      filename = `${requested.slice(0, -4)}_${suffix}.wav`;
      suffix++;
    }
    validateFilename(filename);
    filenames.add(filename.normalize("NFC").toLowerCase());
    return { ...entry, filename };
  });
}

function computeOto(
  phonemes: PhonemeDef[],
  phonemeStarts: number[],
  noteLen: number,
  sr: number,
): { offset: number; consonant: number; cutoff: number; preutter: number; overlap: number } {
  let fv = phonemes.length - 1;
  for (let i = phonemes.length - 1; i >= 0; i--) {
    const phoneme = elementAt(phonemes, i);
    if (phoneme.type === "vowel" || phoneme.type === "diphthong") {
      fv = i;
      break;
    }
  }
  const vowelStart = phonemeStarts[fv] ?? 0;

  let offset = 0;
  for (let i = fv - 1; i >= 0; i--) {
    if (elementAt(phonemes, i).type === "consonant") offset = elementAt(phonemeStarts, i);
    else break;
  }

  const ms = (samples: number) => Math.round((samples / sr) * 1000);
  const preutter = ms(vowelStart - offset);
  const consonant = preutter;
  const overlap = Math.round(preutter / 2);
  const cutoff = -ms(noteLen - offset);
  return { offset: ms(offset), consonant, cutoff, preutter, overlap };
}

function hasPlosiveOnset(phonemes: PhonemeDef[]): boolean {
  const first = phonemes[0];
  return first !== undefined && (first.consonantType === "plosive" || first.consonantType === "affricate");
}

function isUnvoicedOnly(phonemes: PhonemeDef[]): boolean {
  return phonemes.every((p) => p.type === "consonant" && p.voiced === false);
}

function bakeEntry(
  entry: ReclistEntry & { filename: string },
  lang: LanguageModule,
  opts: Required<Omit<BuildVoicebankOptions, "language" | "voice" | "characterName" | "artwork">> & {
    voice: VoiceConfig;
    characterName: string;
  },
): VoicebankSample {
  const phonemes = entry.phonemes.map((s) => {
    const p = lang.phonemes.get(s);
    if (!p) throw new Error(`buildVoicebank: missing phoneme "${s}" for alias "${entry.alias}"`);
    return p;
  });

  const prerollTicks = hasPlosiveOnset(phonemes)
    ? 0
    : Math.min(Math.round((PREROLL_SECONDS * opts.tempo * opts.resolution) / 60), Math.floor(opts.sampleTicks * MAX_PREROLL_FRACTION));
  const note = {
    lyric: entry.alias,
    noteNum: opts.pitch,
    length: opts.sampleTicks + prerollTicks,
    vibratoOverride: { depth: 0, rate: opts.voice.vibrato.rate, attack: opts.voice.vibrato.attack },
  };

  const unvoiced = isUnvoicedOnly(phonemes);
  const { chunk, phonemeStarts } = renderPhonemes(
    phonemes,
    note,
    opts.voice,
    opts.tempo,
    opts.resolution,
    undefined,
    0,
    undefined,
    unvoiced ? { skipLeveling: true } : undefined,
  );

  const baseSamples = Math.max(1, Math.round(ticksToDuration(opts.sampleTicks, opts.tempo, opts.resolution, opts.voice.sampleRate)));
  const prerollSamples = Math.max(0, elementAt(chunk.data, 0).length - baseSamples);
  const data = chunk.data.map((channel) => {
    const trimmedChannel = channel.subarray(prerollSamples);
    if (unvoiced) {
      for (let i = 0; i < trimmedChannel.length; i++) {
        trimmedChannel[i] = elementAt(trimmedChannel, i) * UNVOICED_SAMPLE_GAIN;
      }
    }
    return trimmedChannel;
  });
  const trimmed: typeof chunk = { ...chunk, data };
  const starts = phonemeStarts.map((start) => Math.max(0, start - prerollSamples));
  const oto = computeOto(phonemes, starts, elementAt(data, 0).length, opts.voice.sampleRate);
  const wav = encodeWav([trimmed]);

  return { alias: entry.alias, filename: entry.filename, wav, ...oto, extraAliases: entry.extraAliases ?? [] };
}

function characterYaml(langId: string, style: ReclistStyle, artwork?: BuildVoicebankOptions["artwork"]): string {
  const lines = ["singer_type: classic", "text_file_encoding: utf-8"];
  if (artwork?.icon) {
    validateArtworkName(artwork.icon);
    lines.push(`image: ${artwork.icon}`);
  }
  if (artwork?.portrait) {
    validateArtworkName(artwork.portrait);
    lines.push(`portrait: ${artwork.portrait}`);
  }
  const phonemizer = OPENUTAU_CLASSIC_PHONEMIZERS[langId]?.[style];
  if (phonemizer) lines.push(`default_phonemizer: ${phonemizer}`);
  return `${lines.join("\n")}\n`;
}

export function buildVoicebank(options: BuildVoicebankOptions): VoicebankBundle {
  const lang = typeof options.language === "string" ? getLanguage(options.language) : options.language;
  if (!lang)
    throw new Error(`buildVoicebank: unknown language "${typeof options.language === "string" ? options.language : options.language.id}"`);
  if (!lang.reclist) {
    throw new Error(`buildVoicebank: language "${lang.id}" does not provide a reclist generator`);
  }

  const resolved = {
    voice: { ...options.voice, channels: 1 as const },
    style: options.style,
    pitch: options.pitch ?? 60,
    tempo: options.tempo ?? DEFAULT_TEMPO,
    resolution: options.resolution ?? DEFAULT_RESOLUTION,
    sampleTicks: options.sampleTicks ?? SAMPLE_TICKS,
    characterName: options.characterName ?? options.voice.name,
    artwork: options.artwork,
  };
  if (!new Set<string>(["cv", "vcv"]).has(resolved.style)) throw new Error("buildVoicebank: style must be cv or vcv");
  integerInRange(resolved.pitch, "pitch", 0, 127);
  finiteInRange(resolved.tempo, "tempo", Number.MIN_VALUE);
  integerInRange(resolved.resolution, "resolution", 1);
  integerInRange(resolved.sampleTicks, "sampleTicks", 1);
  integerInRange(resolved.voice.sampleRate, "sampleRate", 1);
  validateIniField(resolved.characterName, "characterName");

  const entries = allocateFilenames(lang.reclist(resolved.style));
  const samples = entries.map((e) => bakeEntry(e, lang, resolved));

  const otoLines = samples.flatMap((s) =>
    [s.alias, ...s.extraAliases].map((alias) => `${s.filename}=${alias},${s.offset},${s.consonant},${s.cutoff},${s.preutter},${s.overlap}`),
  );
  const otoIni = otoLines.join("\n") + "\n";

  const characterTxt = `name=${resolved.characterName}\n`;

  return {
    language: lang.id,
    style: resolved.style,
    pitch: resolved.pitch,
    characterTxt,
    characterYaml: characterYaml(lang.id, resolved.style, resolved.artwork),
    otoIni,
    samples,
  };
}
