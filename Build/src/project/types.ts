import type { Note, TempoEvent, VoiceConfig } from "../core/types";
import type { VoiceParameters } from "../voices";

export type IdFactory = () => string;

export type { VoiceParameters } from "../voices";

export interface ProjectNote extends Note {
  id: string;
  tick: number;
}

export interface VocalPart {
  id: string;
  name: string;
  tick: number;
  length: number;
  notes: ProjectNote[];
}

export interface TrackBase {
  id: string;
  name: string;
  gain: number;
  pan: number;
  mute: boolean;
  solo: boolean;
}

export interface VocalTrack extends TrackBase {
  kind: "vocal";
  language: string;
  voice: VoiceConfig;
  parameters: VoiceParameters;
  parts: VocalPart[];
}

export interface AudioClip {
  id: string;
  name: string;
  source: string;
  tick: number;
  length: number;
  offsetSamples?: number;
  gain?: number;
  fadeInSeconds?: number;
  fadeOutSeconds?: number;
}

export interface AudioTrack extends TrackBase {
  kind: "audio";
  clips: AudioClip[];
}

export type Track = VocalTrack | AudioTrack;

export function isVocalTrack(track: Track): track is VocalTrack {
  return track.kind === "vocal";
}

export function isAudioTrack(track: Track): track is AudioTrack {
  return track.kind === "audio";
}

export interface MeterEvent {
  tick: number;
  numerator: number;
  denominator: number;
}

export interface Project {
  format: "ichikara";
  version: 1 | 2;
  id: string;
  name: string;
  resolution: number;
  tempos: TempoEvent[];
  meters: MeterEvent[];
  voiceDefaults?: VoiceParameters;
  tracks: Track[];
}
