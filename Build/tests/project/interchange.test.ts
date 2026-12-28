import { createProject, addTrack, addPart, addAudioTrack, addAudioClip } from "../../src/project/document";
import { projectToUfData, ufDataToProject, importWavFile } from "../../src/project/interchange";
import { chitoseChika } from "../../src/voices";
import { elementAt } from "../../src/core/validation";
import { isAudioTrack, isVocalTrack } from "../../src/project/types";
import { encodeWav } from "../../src/core/dsp/wav";

describe("song interchange", () => {
  it("preserves every track, region placement, tempo, meter and explicit phoneme", () => {
    let counter = 0;
    const id = () => `interchange-${counter++}`;
    const project = createProject("Duet", id);
    project.resolution = 960;
    project.tempos.push({ tick: 3840, tempo: 90 });
    project.meters.push({ tick: 3840, numerator: 3, denominator: 4 });
    for (const name of ["Lead", "Harmony"]) {
      const track = addTrack(project, name, chitoseChika, "jp", id);
      const part = addPart(track, "Verse", 1920, 1920, id);
      part.notes.push({ id: id(), lyric: "a", phonemes: ["a"], noteNum: 60, tick: 480, length: 960 });
    }
    const data = projectToUfData(project);
    expect(data.project.tracks.map((track) => track.name)).toEqual(["Lead", "Harmony"]);
    expect(elementAt(data.project.tracks, 1).notes[0]?.tickOn).toBe(1200);
    expect(data.project.timeSignatures).toEqual([
      { measurePosition: 0, numerator: 4, denominator: 4 },
      { measurePosition: 1, numerator: 3, denominator: 4 },
    ]);
    const restored = ufDataToProject(data, "jp", id);
    expect(restored.tracks.map((track) => track.name)).toEqual(["Lead", "Harmony"]);
    const restoredTrack = elementAt(restored.tracks, 1);
    if (!isVocalTrack(restoredTrack)) throw new Error("Interchange import must produce vocal tracks");
    expect(elementAt(elementAt(restoredTrack.parts, 0).notes, 0).phonemes).toEqual(["a"]);
    expect(restored.meters[1]).toEqual({ tick: 1920, numerator: 3, denominator: 4 });
    expect(restored.tempos[1]).toEqual({ tick: 1920, tempo: 90 });
  });

  it("rejects interchange export of audio tracks instead of silently dropping them", () => {
    let counter = 0;
    const id = () => `audio-export-${counter++}`;
    const project = createProject("With Audio", id);
    addTrack(project, "Vocal", chitoseChika, "jp", id);
    const audio = addAudioTrack(project, "Backing", id);
    addAudioClip(audio, "Beat", "beat.wav", 0, 480, id);
    expect(() => projectToUfData(project)).toThrow(/audio tracks/i);
  });

  it("imports a WAV file as a single audio track referencing the file name", async () => {
    const wav = encodeWav([{ data: [new Float32Array(8000)], sampleRate: 8000, startSample: 0, channels: 1 }]);
    const file = new File([wav], "backing.wav", { type: "audio/wav" });
    let counter = 0;
    const project = await importWavFile(file, () => `wav-import-${counter++}`);
    const track = elementAt(project.tracks, 0);
    if (!isAudioTrack(track)) throw new Error("Expected an audio track");
    expect(track.name).toBe("Audio 1");
    expect(elementAt(track.clips, 0).name).toBe("backing");
    expect(elementAt(track.clips, 0).source).toBe("backing.wav");
    expect(elementAt(track.clips, 0).length).toBe(960);
  });
});
