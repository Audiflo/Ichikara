import type { Score, VoiceConfig } from "../core/types";
import { chitoseChika, getVoice } from "../voices";
import { elementAt, finiteInRange, integerInRange } from "../core/validation";
import { decodeWav } from "../core/dsp/wav";
import { TempoMap } from "../core/timing";
import { validateProject } from "./validation";
import type { AudioClip, AudioTrack, IdFactory, Project, VocalPart, VocalTrack } from "./types";

const DEFAULT_RESOLUTION = 480;
const DEFAULT_TEMPO = 120;
const DEFAULT_BEATS_PER_BAR = 4;

export function createProject(name: string, id: IdFactory): Project {
  return {
    format: "ichikara",
    version: 2,
    id: id(),
    name,
    resolution: DEFAULT_RESOLUTION,
    tempos: [{ tick: 0, tempo: DEFAULT_TEMPO }],
    meters: [{ tick: 0, numerator: 4, denominator: 4 }],
    tracks: [],
  };
}

export function addTrack(project: Project, name: string, voice: VoiceConfig, language: string, id: IdFactory): VocalTrack {
  const track: VocalTrack = {
    id: id(),
    name,
    kind: "vocal",
    voice: structuredClone(voice),
    language,
    parameters: {},
    gain: 1,
    pan: 0,
    mute: false,
    solo: false,
    parts: [],
  };
  project.tracks.push(track);
  return track;
}

export function addPart(track: VocalTrack, name: string, tick: number, length: number, id: IdFactory): VocalPart {
  integerInRange(tick, "part tick", 0);
  integerInRange(length, "part length", 1);
  integerInRange(tick + length, "part end", 1);
  const part: VocalPart = { id: id(), name, tick, length, notes: [] };
  track.parts.push(part);
  return part;
}

export function addAudioTrack(project: Project, name: string, id: IdFactory): AudioTrack {
  project.version = 2;
  const track: AudioTrack = { id: id(), name, kind: "audio", gain: 1, pan: 0, mute: false, solo: false, clips: [] };
  project.tracks.push(track);
  return track;
}

export function addAudioClip(
  track: AudioTrack,
  name: string,
  source: string,
  tick: number,
  length: number,
  id: IdFactory,
  options: { offsetSamples?: number; gain?: number; fadeInSeconds?: number; fadeOutSeconds?: number } = {},
): AudioClip {
  if (!source.trim()) throw new TypeError("clip.source must be a string with content");
  integerInRange(tick, "clip tick", 0);
  integerInRange(length, "clip length", 1);
  integerInRange(tick + length, "clip end", 1);
  const clip: AudioClip = { id: id(), name, source, tick, length };
  if (options.offsetSamples !== undefined) {
    clip.offsetSamples = integerInRange(options.offsetSamples, "clip offsetSamples", 0);
  }
  if (options.gain !== undefined) clip.gain = finiteInRange(options.gain, "clip gain", 0, 4);
  if (options.fadeInSeconds !== undefined) clip.fadeInSeconds = finiteInRange(options.fadeInSeconds, "clip fadeInSeconds", 0);
  if (options.fadeOutSeconds !== undefined) clip.fadeOutSeconds = finiteInRange(options.fadeOutSeconds, "clip fadeOutSeconds", 0);
  track.clips.push(clip);
  return clip;
}

export function projectFromWav(source: ArrayBuffer | Uint8Array, name: string, sourceKey: string, id: IdFactory): Project {
  const decoded = decodeWav(source);
  const project = createProject(name, id);
  const seconds = elementAt(decoded.data, 0).length / decoded.sampleRate;
  const length = Math.max(1, Math.round(new TempoMap(project.tempos, project.resolution).tickAt(seconds)));
  const track = addAudioTrack(project, "Audio 1", id);
  addAudioClip(track, name || sourceKey, sourceKey, 0, length, id);
  validateProject(project);
  return project;
}

export function projectFromScore(score: Score, name: string, language: string, id: IdFactory): Project {
  const project = createProject(name, id);
  project.resolution = score.resolution;
  project.tempos = structuredClone(score.tempos).sort((a, b) => a.tick - b.tick);
  if (project.tempos[0]?.tick !== 0) project.tempos.unshift({ tick: 0, tempo: DEFAULT_TEMPO });
  const track = addTrack(project, "Vocal 1", getVoice(score.voice ?? chitoseChika.name) ?? chitoseChika, language, id);
  let nextTick = 0;
  const notes = score.notes.map((source) => {
    const note = { ...structuredClone(source), id: id(), tick: source.tick ?? nextTick };
    nextTick = note.tick + note.length;
    return note;
  });
  const end = notes.reduce((end, note) => Math.max(end, note.tick + note.length), score.resolution * DEFAULT_BEATS_PER_BAR);
  const part = addPart(track, name || "Vocal part", 0, end, id);
  part.notes = notes;
  validateProject(project);
  return project;
}

export function parseProject(source: string): Project {
  const value: unknown = JSON.parse(source);
  validateProject(value);
  return value;
}

export function serializeProject(project: Project): string {
  validateProject(project);
  return JSON.stringify(project, null, 2) + "\n";
}
