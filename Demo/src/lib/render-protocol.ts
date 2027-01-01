import { scaleVoice, type Project, type Score, type VoiceConfig } from "@audiflo/ichikara";

export type VoiceParameters = Parameters<typeof scaleVoice>[1];

export type RenderJob =
  | {
      project: Project;
      sampleRate?: number;
      applyMix?: boolean;
      audioSources?: Record<string, ArrayBuffer>;
    }
  | {
      score: Score;
      voice: VoiceConfig;
      langId: string;
    };

export type RenderRequest =
  | ({ type: "start" } & RenderJob)
  | { type: "ack" }
  | { type: "update"; trackId: string; baseVoice: VoiceConfig; parameters: VoiceParameters };

export type RenderResponse =
  | {
      type: "chunk";
      data: ArrayBuffer[];
      startSample: number;
      sampleRate: number;
      trackId?: string | undefined;
      trackVolume?: number | undefined;
      trackPan?: number | undefined;
      trackMute?: boolean | undefined;
      trackSolo?: boolean | undefined;
    }
  | { type: "done" }
  | { type: "error"; error: string };

export const RENDER_QUEUE_CAPACITY = 6;
