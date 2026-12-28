import { buildVoicebank } from "../../src/export/voicebank";
import { japanese, english, mandarin } from "../../src/langs";
import { chitoseChika, chitoseSho } from "../../src/voices";
import type { LanguageModule, PhonemeDef, ReclistEntry } from "../../src/core/types";
import type { BuildVoicebankOptions } from "../../src/export/voicebank";
import { elementAt } from "../../src/core/validation";

const testPhonemes = new Map<string, PhonemeDef>([
  ["a", { symbol: "a", type: "vowel", formants: [{ f: 700, bw: 80 }] }],
  ["k", { symbol: "k", type: "consonant", consonantType: "plosive", noise: { amplitude: 0.3 } }],
]);
function fakeLang(entries: ReclistEntry[]): LanguageModule {
  return {
    id: "xx",
    name: "Test",
    phonemes: testPhonemes,
    lyricToPhonemes: (l) => l.split(" "),
    reclist: () => entries,
  };
}

function expectValidWav(buf: ArrayBuffer) {
  const bytes = new Uint8Array(buf);
  const str = (off: number, len: number) => String.fromCharCode(...bytes.slice(off, off + len));
  expect(str(0, 4)).toBe("RIFF");
  expect(str(8, 4)).toBe("WAVE");
  expect(str(12, 4)).toBe("fmt ");
  expect(str(36, 4)).toBe("data");
  const view = new DataView(buf);
  expect(view.getUint16(22, true)).toBe(1);
  expect(view.getUint32(24, true)).toBe(44100);
  expect(view.getUint16(34, true)).toBe(16);
  expect(buf.byteLength).toBeGreaterThan(44);
}
describe("buildVoicebank (CV/VCV oto conventions)", () => {
  const cvEntries: ReclistEntry[] = [
    { alias: "a", phonemes: ["a"] },
    { alias: "k a", phonemes: ["k", "a"] },
  ];
  const vcvEntries: ReclistEntry[] = [
    { alias: "- a", phonemes: ["a"] },
    { alias: "a -", phonemes: ["a"] },
    { alias: "a ka", phonemes: ["a", "k", "a"] },
  ];
  it("CV: pure vowel has zero preutter; consonant sample anchors at 0", () => {
    const bundle = buildVoicebank({ language: fakeLang(cvEntries), voice: chitoseChika, style: "cv" });
    expect(bundle.samples).toHaveLength(2);
    const vowel = bundle.samples.find((s) => s.alias === "a");
    if (!vowel) throw new Error("Voicebank must contain the vowel alias a");
    expect(vowel.offset).toBe(0);
    expect(vowel.preutter).toBe(0);
    expect(vowel.consonant).toBe(0);
    expect(vowel.cutoff).toBeLessThan(0);
    expectValidWav(vowel.wav);
    const cons = bundle.samples.find((s) => s.alias === "k a");
    if (!cons) throw new Error("Voicebank must contain the consonant alias k a");
    expect(cons.offset).toBe(0);
    expect(cons.preutter).toBeGreaterThan(0);
    expect(cons.consonant).toBe(cons.preutter);
    expect(cons.overlap).toBe(Math.round(cons.preutter / 2));
    expectValidWav(cons.wav);
  });
  it("VCV: consonant sample places offset at the consonant start", () => {
    const bundle = buildVoicebank({ language: fakeLang(vcvEntries), voice: chitoseChika, style: "vcv" });
    const vcv = bundle.samples.find((s) => s.alias === "a ka");
    if (!vcv) throw new Error("Voicebank must contain the VCV alias a ka");
    expect(vcv.offset).toBeGreaterThan(0);
    expect(vcv.preutter).toBeGreaterThan(0);
    expect(vcv.consonant).toBe(vcv.preutter);
    expect(vcv.cutoff).toBeLessThan(0);
    expectValidWav(vcv.wav);
  });
  it("VCV: a short sample's negative cutoff retains the complete vowel tail", () => {
    const bundle = buildVoicebank({
      language: fakeLang([{ alias: "a ka", phonemes: ["a", "k", "a"] }]),
      voice: chitoseChika,
      style: "vcv",
      sampleTicks: 48,
    });
    const sample = elementAt(bundle.samples, 0);
    const wav = new DataView(sample.wav);
    const byteRate = wav.getUint32(28, true);
    const dataBytes = wav.getUint32(40, true);
    const durationMs = (dataBytes / byteRate) * 1000;
    const roundingToleranceMs = 1;
    expect(sample.offset).toBeGreaterThan(0);
    expect(sample.preutter).toBeGreaterThan(0);
    expect(sample.cutoff).toBeLessThan(0);
    expect(Math.abs(sample.offset + Math.abs(sample.cutoff) - durationMs)).toBeLessThanOrEqual(roundingToleranceMs);
  });
  it("oto.ini has one parseable line per sample with valid ranges", () => {
    const bundle = buildVoicebank({ language: fakeLang(vcvEntries), voice: chitoseChika, style: "vcv" });
    const lines = bundle.otoIni.trim().split("\n");
    expect(lines).toHaveLength(bundle.samples.length);
    for (const line of lines) {
      const [file, rest] = line.split("=");
      if (rest === undefined) throw new Error(`Missing oto.ini timing fields: ${line}`);
      const parts = rest.split(",");
      expect(parts).toHaveLength(6);
      const [offset, consonant, cutoff, preutter, overlap] = parts.slice(1).map(Number);
      if (offset === undefined || consonant === undefined || cutoff === undefined) throw new Error(`Incomplete oto.ini timing: ${line}`);
      expect(file).toMatch(/\.wav$/);
      expect(offset).toBeGreaterThanOrEqual(0);
      expect(preutter).toBeGreaterThanOrEqual(0);
      expect(consonant).toBeGreaterThanOrEqual(0);
      expect(overlap).toBeGreaterThanOrEqual(0);
      expect(cutoff).toBeLessThan(0);
      expect(offset + consonant).toBeLessThanOrEqual(-cutoff + offset);
    }
    expect(bundle.characterTxt).toContain("name=");
  });
  it("emits character.txt with the voice name", () => {
    const bundle = buildVoicebank({ language: fakeLang(cvEntries), voice: chitoseChika, style: "cv" });
    expect(bundle.characterTxt).toBe(`name=${chitoseChika.name}\n`);
  });
});
describe("buildVoicebank integration (real languages)", () => {
  function sliceLang(lang: LanguageModule, style: "cv" | "vcv", n = 12): LanguageModule {
    if (!lang.reclist) throw new Error(`${lang.id} must provide a reclist`);
    const entries = lang.reclist(style).slice(0, n);
    return { ...lang, reclist: () => entries };
  }
  it("JP CV covers core aliases", () => {
    const entries = japanese.reclist?.("cv") ?? [];
    expect(entries.some((e) => e.alias === "a")).toBe(true);
    expect(entries.some((e) => e.alias === "ka")).toBe(true);
    for (const e of entries) expect(e.phonemes.length).toBeGreaterThan(0);
  });
  it.each([japanese, mandarin])("$id VCV provides a leading alias for every CV unit", (language) => {
    const cv = language.reclist?.("cv") ?? [];
    const vcv = language.reclist?.("vcv") ?? [];
    expect(cv.length).toBeGreaterThan(0);
    for (const entry of cv) {
      expect(vcv.filter((candidate) => candidate.alias === `- ${entry.alias}`).map(({ alias, phonemes }) => ({ alias, phonemes }))).toEqual(
        [{ alias: `- ${entry.alias}`, phonemes: entry.phonemes }],
      );
    }
    expect(vcv).toContainEqual({ alias: "a -", phonemes: ["a"] });
    expect(vcv).toContainEqual({ alias: "a ka", phonemes: ["a", "k", "a"] });
  });
  it("EN and ZH reclists produce non-empty cv/vcv tables with valid phonemes", () => {
    for (const lang of [english, mandarin]) {
      const cv = lang.reclist?.("cv") ?? [];
      const vcv = lang.reclist?.("vcv") ?? [];
      expect(cv.length).toBeGreaterThan(0);
      expect(vcv.length).toBeGreaterThan(cv.length);
      for (const e of [...cv, ...vcv]) {
        for (const p of e.phonemes) expect(lang.phonemes.has(p)).toBe(true);
      }
    }
  });
  it("bakes valid WAVs for a real phoneme set (jp cv/vcv, en/zh cv)", () => {
    const cases: Array<[LanguageModule, "cv" | "vcv"]> = [
      [japanese, "cv"],
      [japanese, "vcv"],
      [english, "cv"],
      [mandarin, "cv"],
    ];
    for (const [lang, style] of cases) {
      const bundle = buildVoicebank({ language: sliceLang(lang, style), voice: chitoseChika, style });
      expect(bundle.samples.length).toBeGreaterThan(0);
      expect(bundle.samples.every((s) => s.filename.endsWith(".wav"))).toBe(true);
      expectValidWav(elementAt(bundle.samples, 0).wav);
    }
  });
  it("builds for both male and female voices", () => {
    for (const voice of [chitoseSho, chitoseChika]) {
      const bundle = buildVoicebank({ language: sliceLang(japanese, "cv"), voice, style: "cv" });
      expect(bundle.samples.length).toBeGreaterThan(0);
      expectValidWav(elementAt(bundle.samples, 0).wav);
    }
  });
  it("throws on unknown language and on missing reclist", () => {
    expect(() => buildVoicebank({ language: "qq", voice: chitoseChika, style: "cv" })).toThrow();
    const noReclist: LanguageModule = {
      id: "nr",
      name: "NoReclist",
      phonemes: testPhonemes,
      lyricToPhonemes: (l) => l.split(" "),
    };
    expect(() => buildVoicebank({ language: noReclist, voice: chitoseChika, style: "cv" })).toThrow();
  });
});

describe("voicebank output validation", () => {
  const options: BuildVoicebankOptions = {
    language: fakeLang([{ alias: "a", phonemes: ["a"] }]),
    voice: chitoseChika,
    style: "cv",
    sampleTicks: 48,
  };

  it("keeps distinct aliases in separate files on case-insensitive filesystems", () => {
    const language = fakeLang(["a b", "a-b", "a_b", "A_B"].map((alias) => ({ alias, phonemes: ["a"] })));
    const bundle = buildVoicebank({ ...options, language });
    const filenames = bundle.samples.map((sample) => sample.filename.toLowerCase());
    expect(new Set(filenames).size).toBe(4);
    for (const sample of bundle.samples) expect(bundle.otoIni).toContain(`${sample.filename}=${sample.alias},`);
  });

  it.each(["../a.wav", "folder/a.wav", "C:\\a.wav", "a=b.wav", "a\nb.wav", "CON.wav", "a.mp3"])(
    "rejects unsafe or incompatible output filename %s",
    (filename) => {
      const language = fakeLang([{ alias: "a", filename, phonemes: ["a"] }]);
      expect(() => buildVoicebank({ ...options, language })).toThrow(/filename/i);
    },
  );

  it.each<Partial<BuildVoicebankOptions>>([
    { pitch: -1 },
    { pitch: 128 },
    { pitch: 60.5 },
    { tempo: 0 },
    { tempo: Number.NaN },
    { resolution: 0 },
    { resolution: 1.5 },
    { sampleTicks: -1 },
    { sampleTicks: Infinity },
    { characterName: "Chika\nauthor=other" },
  ])("rejects invalid options before rendering: %j", (invalid) => {
    expect(() => buildVoicebank({ ...options, ...invalid })).toThrow();
  });

  it("rejects duplicate aliases instead of creating ambiguous oto entries", () => {
    const language = fakeLang([
      { alias: "a", phonemes: ["a"] },
      { alias: "a", phonemes: ["k", "a"] },
    ]);
    expect(() => buildVoicebank({ ...options, language })).toThrow(/alias/i);
  });

  it.each(["a,b", "a=b", "a\nb", ""])("rejects malformed oto alias %j", (alias) => {
    expect(() => buildVoicebank({ ...options, language: fakeLang([{ alias, phonemes: ["a"] }]) })).toThrow(/alias/i);
  });
});

function pcm16(wav: ArrayBuffer): Float32Array {
  const view = new DataView(wav);
  const frames = Math.floor((wav.byteLength - 44) / 2);
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) out[i] = view.getInt16(44 + i * 2, true) / 32768;
  return out;
}

function rms(samples: Float32Array, start: number, end: number): number {
  let sum = 0;
  for (let i = start; i < Math.min(end, samples.length); i++) {
    const v = elementAt(samples, i);
    sum += v * v;
  }
  return Math.sqrt(sum / Math.max(1, Math.min(end, samples.length) - start));
}

describe("voicebank OpenUTAU metadata and sample startup", () => {
  function slice(lang: LanguageModule, style: "cv" | "vcv", pick: (e: ReclistEntry) => boolean): LanguageModule {
    const entries = (lang.reclist?.(style) ?? []).filter(pick);
    return { ...lang, reclist: () => entries };
  }

  it("emits character.yaml for OpenUTAU with phonemizer and artwork references", () => {
    const language = slice(japanese, "vcv", (e) => e.alias === "- a");
    const plain = buildVoicebank({ language, voice: chitoseChika, style: "vcv" });
    expect(plain.characterYaml).toBe(
      "singer_type: classic\ntext_file_encoding: utf-8\ndefault_phonemizer: OpenUtau.Plugin.Builtin.JapaneseVCVPhonemizer\n",
    );
    const withArt = buildVoicebank({
      language,
      voice: chitoseChika,
      style: "vcv",
      artwork: { icon: "icon.png", portrait: "portrait.png" },
    });
    expect(withArt.characterYaml).toContain("image: icon.png\nportrait: portrait.png\n");
    expect(buildVoicebank({ language, voice: chitoseChika, style: "cv" }).characterYaml).not.toContain("default_phonemizer");
    expect(() => buildVoicebank({ language, voice: chitoseChika, style: "vcv", artwork: { icon: "a: b" } })).toThrow(/artwork/i);
  });

  it("exports lowercase n nasal and breath aliases sharing their samples", () => {
    const language = slice(japanese, "vcv", (e) => e.alias === "- N" || e.alias === "a N" || e.alias === "- br");
    const bundle = buildVoicebank({ language, voice: chitoseChika, style: "vcv" });
    expect(bundle.samples).toHaveLength(3);
    const lines = bundle.otoIni.trim().split("\n");
    expect(lines).toHaveLength(bundle.samples.reduce((count, s) => count + 1 + s.extraAliases.length, 0));
    const aliases = lines.map((line) => line.split("=")[1]?.split(",")[0]);
    for (const alias of ["- N", "a N", "- n", "a n", "- br", "br", "a br", "息", "吸", "R"]) {
      expect(aliases).toContain(alias);
    }
    const nLine = lines.find((line) => line.startsWith("__N.wav=- n,"));
    const upperLine = lines.find((line) => line.startsWith("__N.wav=- N,"));
    expect(nLine).toBeDefined();
    expect(upperLine).toBeDefined();
    expect(nLine?.split(",").slice(1)).toEqual(upperLine?.split(",").slice(1));
  });

  it("starts vowel samples in steady oscillation by trimming the rendered pre-roll", () => {
    const bundle = buildVoicebank({
      language: fakeLang([{ alias: "a", phonemes: ["a"] }]),
      voice: chitoseChika,
      style: "cv",
    });
    const samples = pcm16(elementAt(bundle.samples, 0).wav);
    expect(samples).toHaveLength(44100);
    const head = rms(samples, 0, Math.round(0.005 * 44100));
    const body = rms(samples, Math.round(0.01 * 44100), Math.round(0.03 * 44100));
    expect(head).toBeGreaterThan(body * 0.75);
  });

  it("keeps the breath sample quieter than a sung vowel", () => {
    const language = slice(japanese, "cv", (e) => e.alias === "a" || e.alias === "br");
    const bundle = buildVoicebank({ language, voice: chitoseChika, style: "cv" });
    const vowel = bundle.samples.find((s) => s.alias === "a");
    const breath = bundle.samples.find((s) => s.alias === "br");
    if (!vowel || !breath) throw new Error("Voicebank must contain vowel and breath samples");
    expect(rms(pcm16(breath.wav), 0, 44100)).toBeLessThan(rms(pcm16(vowel.wav), 0, 44100) * 0.6);
  });
});
