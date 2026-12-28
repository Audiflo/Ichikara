import {
  createProject,
  addTrack,
  addPart,
  addAudioTrack,
  addAudioClip,
  projectFromScore,
  projectFromWav,
  parseProject,
  serializeProject,
} from "../../src/project/document";
import { encodeWav } from "../../src/core/dsp/wav";
import { isAudioTrack } from "../../src/project/types";
import { chitoseChika } from "../../src/voices";
import { elementAt } from "../../src/core/validation";
import { isVocalTrack, type Track, type VocalTrack } from "../../src/project/types";

function ids(): () => string {
  let next = 0;
  return () => `id-${next++}`;
}

function vocal(track: Track): VocalTrack {
  if (!isVocalTrack(track)) throw new Error("Expected a vocal track");
  return track;
}

describe("native projects", () => {
  it.each([{ fScale: -1 }, { oq: 2 }, { breathiness: -0.1 }, { vRate: -1 }, { gender: 3 }])(
    "rejects out-of-range voice controls %j",
    (parameters) => {
      const id = ids();
      const project = createProject("Song", id);
      const track = addTrack(project, "Lead", chitoseChika, "jp", id);
      track.parameters = parameters;
      expect(() => serializeProject(project)).toThrow(/parameters/i);
    },
  );

  it("round trips sparse project voice defaults", () => {
    const id = ids();
    const project = createProject("Song", id);
    project.voiceDefaults = { gender: 0.25, breathiness: 0.4 };
    addTrack(project, "Lead", chitoseChika, "jp", id);

    const restored = parseProject(serializeProject(project));
    expect(restored.voiceDefaults).toEqual({ gender: 0.25, breathiness: 0.4 });
  });

  it("rejects invalid project voice defaults", () => {
    const id = ids();
    const project = createProject("Song", id);
    addTrack(project, "Lead", chitoseChika, "jp", id);
    project.voiceDefaults = { gender: 2 };

    expect(() => serializeProject(project)).toThrow(/voiceDefaults|parameters/i);
  });
  it("creates independent tracks, parts, voices, and stable note identities", () => {
    const id = ids();
    const project = createProject("Song", id);
    const track = addTrack(project, "Lead", chitoseChika, "jp", id);
    const part = addPart(track, "Verse", 1920, 1920, id);
    expect(new Set([project.id, track.id, part.id]).size).toBe(3);
    track.voice.formant.scale = 2;
    expect(chitoseChika.formant.scale).not.toBe(2);
  });

  it("round trips all note expression, tempo, meter, voice and mix settings", () => {
    const project = projectFromScore(
      {
        resolution: 960,
        voice: chitoseChika.name,
        tempos: [
          { tick: 0, tempo: 120 },
          { tick: 1920, tempo: 90 },
        ],
        notes: [
          {
            lyric: "hi",
            noteNum: 60,
            length: 960,
            velocity: 90,
            intensity: 80,
            modulation: 20,
            pitchAccent: 0.3,
            vibratoOverride: { rate: 6, depth: 12, attack: 0.2 },
            pitchBend: { ticks: [0, 480, 960], values: [-1, 0, 1] },
          },
        ],
      },
      "Song",
      "en",
      ids(),
    );
    const track = vocal(elementAt(project.tracks, 0));
    track.gain = 0.75;
    track.pan = -0.25;
    track.solo = true;
    project.meters.push({ tick: 3840, numerator: 3, denominator: 4 });
    expect(parseProject(serializeProject(project))).toEqual(project);
  });

  it("preserves distinct track languages and aliases through a document round trip", () => {
    const id = ids();
    const project = createProject("Multilingual", id);
    const first = addTrack(project, "Japanese", chitoseChika, "ja", id);
    const second = addTrack(project, "English", chitoseChika, "en", id);
    const third = addTrack(project, "Mandarin", chitoseChika, "cmn", id);
    addPart(first, "Verse", 0, 480, id);
    addPart(second, "Verse", 0, 480, id);
    addPart(third, "Verse", 0, 480, id);

    const restored = parseProject(serializeProject(project));
    expect(restored.tracks.map((track) => vocal(track).language)).toEqual(["ja", "en", "cmn"]);
    expect(restored).toEqual(project);
  });

  it("materializes implicit note positions without losing score resolution", () => {
    const project = projectFromScore(
      {
        resolution: 96,
        tempos: [],
        notes: [
          { lyric: "a", noteNum: 60, length: 96 },
          { lyric: "i", noteNum: 62, length: 48 },
          { lyric: "u", noteNum: 64, tick: 240, length: 96 },
        ],
      },
      "Import",
      "jp",
      ids(),
    );
    const part = elementAt(vocal(elementAt(project.tracks, 0)).parts, 0);
    expect(project.resolution).toBe(96);
    expect(part.notes.map((note) => note.tick)).toEqual([0, 96, 240]);
    expect(new Set(part.notes.map((note) => note.id)).size).toBe(3);
  });

  it.each([
    (value: Record<string, unknown>) => {
      value["version"] = 99;
    },
    (value: Record<string, unknown>) => {
      value["resolution"] = 0;
    },
    (value: Record<string, unknown>) => {
      value["tempos"] = [{ tick: 0, tempo: -1 }];
    },
    (value: Record<string, unknown>) => {
      value["meters"] = [{ tick: 0, numerator: 4, denominator: 3 }];
    },
    (value: Record<string, unknown>) => {
      value["tracks"] = [{ id: "broken" }];
    },
  ])("rejects invalid native documents at the load boundary", (corrupt) => {
    const value: Record<string, unknown> = { ...createProject("Song", ids()) };
    corrupt(value);
    expect(() => parseProject(JSON.stringify(value))).toThrow();
  });

  it("rejects duplicate identities, mismatched pitch arrays, and out-of-part notes", () => {
    const project = projectFromScore(
      { resolution: 480, tempos: [], notes: [{ lyric: "a", noteNum: 60, length: 480 }] },
      "Song",
      "jp",
      ids(),
    );
    const part = elementAt(vocal(elementAt(project.tracks, 0)).parts, 0);
    const note = elementAt(part.notes, 0);
    const originalId = note.id;
    note.id = part.id;
    expect(() => serializeProject(project)).toThrow(/id/i);
    note.id = originalId;
    note.pitchBend = { ticks: [0], values: [] };
    expect(() => serializeProject(project)).toThrow(/pitch/i);
    delete note.pitchBend;
    note.tick = part.length;
    expect(() => serializeProject(project)).toThrow(/part/i);
  });

  it("round trips audio tracks, clips, trims, and mix settings", () => {
    const id = ids();
    const project = createProject("With Audio", id);
    addTrack(project, "Lead", chitoseChika, "jp", id);
    const audio = addAudioTrack(project, "Backing", id);
    audio.pan = -0.5;
    audio.gain = 0.8;
    const clip = addAudioClip(audio, "Drums", "drums.wav", 960, 1920, id, {
      offsetSamples: 441,
      gain: 0.75,
      fadeInSeconds: 0.02,
      fadeOutSeconds: 0.05,
    });
    expect(project.version).toBe(2);

    const restored = parseProject(serializeProject(project));
    expect(restored.version).toBe(2);
    const restoredAudio = elementAt(restored.tracks, 1);
    if (!isAudioTrack(restoredAudio)) throw new Error("Expected an audio track");
    expect(restoredAudio).toEqual(audio);
    expect(elementAt(restoredAudio.clips, 0)).toEqual(clip);
  });

  it("creates an audio project from WAV bytes with a clip spanning the decoded duration", () => {
    const wav = encodeWav([{ data: [new Float32Array(4410)], sampleRate: 44100, startSample: 0, channels: 1 }]);
    const project = projectFromWav(wav, "Theme", "theme.wav", ids());
    expect(project.version).toBe(2);
    const track = elementAt(project.tracks, 0);
    if (!isAudioTrack(track)) throw new Error("Expected an audio track");
    expect(elementAt(track.clips, 0)).toEqual({
      id: "id-2",
      name: "Theme",
      source: "theme.wav",
      tick: 0,
      length: 96,
    });
  });

  it("rejects audio tracks in version 1 documents and invalid clip fields", () => {
    const id = ids();
    const project = createProject("Legacy", id);
    addAudioTrack(project, "Backing", id);
    project.version = 1;
    expect(() => serializeProject(project)).toThrow(/version 2/i);

    project.version = 2;
    const audio = elementAt(project.tracks, 0);
    if (!isAudioTrack(audio)) throw new Error("Expected an audio track");
    expect(() => addAudioClip(audio, "Bad", "  ", 0, 480, id)).toThrow(/source/i);
    expect(() => addAudioClip(audio, "Bad", "a.wav", -1, 480, id)).toThrow(/tick/i);
    expect(() => addAudioClip(audio, "Bad", "a.wav", 0, 480, id, { gain: -1 })).toThrow(/gain/i);
    expect(() => addAudioClip(audio, "Bad", "a.wav", 0, 480, id, { fadeInSeconds: -1 })).toThrow(/fadeInSeconds/i);
  });
});
