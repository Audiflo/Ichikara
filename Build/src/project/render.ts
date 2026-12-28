import type { AudioChunk, Note, VoiceConfig } from "../core/types";
import { elementAt, integerInRange } from "../core/validation";
import { resampleAudio } from "../core/dsp/resample";
import { decodeWav, type DecodedAudio } from "../core/dsp/wav";
import { TempoMap } from "../core/timing";
import { streamScore } from "../synth/stream";
import { resolveVoiceParameters, scaleVoice } from "../voices";
import { validateProject } from "./validation";
import type { AudioClip, AudioTrack, Project, TrackBase, VocalTrack } from "./types";

const DEFAULT_SAMPLE_RATE = 44100;
const AUDIO_CHUNK_FRAMES = 4096;

export type AudioSourceInput = ArrayBuffer | Uint8Array | DecodedAudio;

export type AudioSourceResolver = (source: string) => AudioSourceInput | Promise<AudioSourceInput>;

export interface StreamProjectOptions {
  applyMix?: boolean;
  voiceForTrack?: (track: VocalTrack, note: Note, startSample: number) => VoiceConfig | undefined;
  resolveAudio?: AudioSourceResolver;
}

interface Producer {
  track: TrackBase;
  stream: AsyncGenerator<AudioChunk>;
}

function applyMix(chunk: AudioChunk, track: TrackBase): AudioChunk {
  const angle = ((track.pan + 1) / 2) * (Math.PI / 2);
  const left = track.pan === 1 ? 0 : Math.cos(angle) * track.gain;
  const right = track.pan === -1 ? 0 : Math.sin(angle) * track.gain;
  const first = elementAt(chunk.data, 0);
  const second = chunk.channels === 2 ? elementAt(chunk.data, 1) : first;
  return { ...chunk, channels: 2, data: [first.map((value) => value * left), second.map((value) => value * right)] };
}

function tagForLiveMix(chunk: AudioChunk, track: TrackBase): AudioChunk {
  return {
    ...chunk,
    trackId: track.id,
    trackVolume: track.gain,
    trackPan: track.pan,
    trackMute: track.mute,
    trackSolo: track.solo,
  };
}

function toDecodedAudio(input: AudioSourceInput): DecodedAudio {
  if (input instanceof ArrayBuffer) return decodeWav(input);
  if (ArrayBuffer.isView(input)) return decodeWav(new Uint8Array(input.buffer, input.byteOffset, input.byteLength));
  return input;
}

function* chunksForClip(audio: DecodedAudio, clip: AudioClip, tempoMap: TempoMap, sampleRate: number): Generator<AudioChunk> {
  const startSample = Math.round(tempoMap.secondsAt(clip.tick) * sampleRate);
  const endSample = Math.round(tempoMap.secondsAt(clip.tick + clip.length) * sampleRate);
  const frames = Math.max(0, endSample - startSample);
  if (frames === 0) return;
  const sourceFrames = elementAt(audio.data, 0).length;
  const offsetFrames = Math.max(0, Math.round(((clip.offsetSamples ?? 0) * sampleRate) / audio.sampleRate));
  const gain = clip.gain ?? 1;
  const fadeIn = Math.min(frames, Math.round((clip.fadeInSeconds ?? 0) * sampleRate));
  const fadeOut = Math.min(frames - fadeIn, Math.round((clip.fadeOutSeconds ?? 0) * sampleRate));

  for (let position = 0; position < frames; position += AUDIO_CHUNK_FRAMES) {
    const count = Math.min(AUDIO_CHUNK_FRAMES, frames - position);
    const data = audio.data.map(() => new Float32Array(count));
    for (let i = 0; i < count; i++) {
      const frame = position + i;
      let multiplier = gain;
      if (fadeIn > 0 && frame < fadeIn) multiplier *= (frame + 1) / fadeIn;
      if (fadeOut > 0 && frame >= frames - fadeOut) multiplier *= (frames - frame) / fadeOut;
      const sourceIndex = offsetFrames + frame;
      if (sourceIndex >= sourceFrames || multiplier === 0) continue;
      for (const [channelIndex, channel] of audio.data.entries()) {
        elementAt(data, channelIndex)[i] = elementAt(channel, sourceIndex) * multiplier;
      }
    }
    yield { data, sampleRate, channels: audio.channels, startSample: startSample + position };
  }
}

async function* streamAudioTrack(
  track: AudioTrack,
  project: Project,
  sampleRate: number,
  resolveAudio: AudioSourceResolver,
  cache: Map<string, DecodedAudio>,
): AsyncGenerator<AudioChunk> {
  const tempoMap = new TempoMap(project.tempos, project.resolution);
  const clips = [...track.clips].sort((a, b) => a.tick - b.tick || a.id.localeCompare(b.id));
  for (const clip of clips) {
    let audio = cache.get(clip.source);
    if (!audio) {
      audio = resampleAudio(toDecodedAudio(await resolveAudio(clip.source)), sampleRate);
      cache.set(clip.source, audio);
    }
    yield* chunksForClip(audio, clip, tempoMap, sampleRate);
  }
}

export async function* streamProject(
  project: Project,
  sampleRate = DEFAULT_SAMPLE_RATE,
  options: StreamProjectOptions = {},
): AsyncGenerator<AudioChunk> {
  validateProject(project);
  integerInRange(sampleRate, "sample rate", 8000, 192000);
  const raw = options.applyMix === false;
  const voiceForTrack = options.voiceForTrack;
  const solo = project.tracks.some((track) => track.solo);
  const activeTracks = raw ? project.tracks : project.tracks.filter((track) => !track.mute && (!solo || track.solo));
  const audioCache = new Map<string, DecodedAudio>();
  const producers: Producer[] = [];

  for (const track of activeTracks) {
    if (track.kind === "audio") {
      if (track.clips.length === 0) continue;
      if (!options.resolveAudio) throw new TypeError("Audio tracks require StreamProjectOptions.resolveAudio");
      producers.push({
        track,
        stream: streamAudioTrack(track, project, sampleRate, options.resolveAudio, audioCache),
      });
      continue;
    }
    const notes = track.parts.flatMap((part) => part.notes.map((note) => ({ ...note, tick: part.tick + note.tick })));
    if (notes.length === 0) continue;
    const parameters = resolveVoiceParameters(project.voiceDefaults, track.parameters);
    const voice = { ...scaleVoice(track.voice, parameters), sampleRate, channels: 1 as const };
    producers.push({
      track,
      stream: streamScore(
        {
          resolution: project.resolution,
          tempos: project.tempos,
          notes,
        },
        voice,
        track.language,
        {
          ...(voiceForTrack ? { voiceForNote: (note: Note, startSample: number) => voiceForTrack(track, note, startSample) ?? voice } : {}),
        },
      ),
    });
  }

  try {
    const heads: IteratorResult<AudioChunk>[] = [];
    for (const producer of producers) heads.push(await producer.stream.next());
    while (true) {
      let earliest = -1;
      let earliestSample = Infinity;
      for (const [index, head] of heads.entries()) {
        if (!head.done && head.value.startSample < earliestSample) {
          earliest = index;
          earliestSample = head.value.startSample;
        }
      }
      if (earliest < 0) return;
      const head = elementAt(heads, earliest);
      const producer = elementAt(producers, earliest);
      if (head.done) throw new Error("The selected render head must contain audio");
      yield raw ? tagForLiveMix(head.value, producer.track) : applyMix(head.value, producer.track);
      heads[earliest] = await producer.stream.next();
    }
  } finally {
    await Promise.all(producers.map((producer) => producer.stream.return(undefined)));
  }
}
