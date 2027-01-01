import { createProject, addTrack, addPart, addAudioTrack, addAudioClip } from "../../src/project/document";
import { appendProject } from "../../src/project/merge";
import { validateProject } from "../../src/project/validation";
import { chitoseChika, chitoseSho } from "../../src/voices";
import { elementAt } from "../../src/core/validation";
import { isAudioTrack, isVocalTrack, type Project, type VocalTrack } from "../../src/project/types";

function idFactory(prefix: string): () => string {
  let counter = 0;
  return () => `${prefix}-${counter++}`;
}

function vocal(project: Project, index: number): VocalTrack {
  const track = elementAt(project.tracks, index);
  if (!isVocalTrack(track)) throw new Error("Expected a vocal track");
  return track;
}

function noteProject(name: string, trackName: string, options: { resolution?: number; tempo?: number; part?: boolean } = {}) {
  const id = idFactory(name);
  const project = createProject(name, id);
  project.resolution = options.resolution ?? 480;
  project.tempos = [{ tick: 0, tempo: options.tempo ?? 120 }];
  const track = addTrack(project, trackName, chitoseChika, "jp", id);
  if (options.part !== false) {
    const part = addPart(track, "Existing", 0, 1920, id);
    part.notes.push({ id: id(), lyric: "a", noteNum: 60, tick: 0, length: 480 });
  }
  return { project, track, id };
}

describe("appendProject", () => {
  it("converts source timing through real time and preserves the target timeline", () => {
    const target = noteProject("Target", "Lead").project;
    const source = noteProject("Source", "Guest", { resolution: 240, tempo: 60, part: false }).project;
    const sourceTrack = vocal(source, 0);
    const sourcePart = addPart(sourceTrack, "Verse", 0, 480, () => "source-part");
    sourcePart.notes.push({
      id: "source-note",
      lyric: "a",
      noteNum: 60,
      tick: 0,
      length: 480,
      pitchBend: { ticks: [0, 240, 480], values: [0, 1, 0] },
    });
    const targetPart = elementAt(vocal(target, 0).parts, 0);

    appendProject(target, source, idFactory("merged"));

    expect(target.resolution).toBe(480);
    expect(target.tempos).toEqual([{ tick: 0, tempo: 120 }]);
    expect(targetPart.tick).toBe(0);
    const appended = vocal(target, 1);
    expect(elementAt(appended.parts, 0).tick).toBe(targetPart.length);
    expect(elementAt(appended.parts, 0).length).toBe(1920);
    const note = elementAt(elementAt(appended.parts, 0).notes, 0);
    expect(note.tick).toBe(0);
    expect(note.length).toBe(1920);
    expect(note.pitchBend).toEqual({ ticks: [0, 960, 1920], values: [0, 1, 0] });
  });

  it("uses source tempo changes when placing appended notes", () => {
    const target = noteProject("Target", "Lead").project;
    const source = noteProject("Source", "Guest", { resolution: 240, tempo: 60, part: false }).project;
    source.tempos.push({ tick: 240, tempo: 120 });
    const sourcePart = addPart(vocal(source, 0), "Verse", 240, 240, () => "source-part");
    sourcePart.notes.push({ id: "source-note", lyric: "a", noteNum: 60, tick: 0, length: 240 });

    appendProject(target, source, idFactory("merged"));

    const appended = vocal(target, 1);
    expect(elementAt(appended.parts, 0).tick).toBe(2880);
    expect(elementAt(appended.parts, 0).length).toBe(480);
  });

  it("regenerates identities, deduplicates names, and keeps track settings", () => {
    const { project: target, id } = noteProject("Target", "Lead");
    const source = noteProject("Source", "Lead").project;
    vocal(source, 0).voice = structuredClone(chitoseSho);
    vocal(source, 0).gain = 0.75;
    const second = addTrack(source, "Harmony", chitoseSho, "en", id);
    second.pan = -0.5;

    appendProject(target, source, idFactory("merged"));

    expect(target.tracks.map((track) => track.name)).toEqual(["Lead", "Lead (2)", "Harmony"]);
    expect(vocal(target, 1).voice).toEqual(chitoseSho);
    expect(vocal(target, 1).gain).toBe(0.75);
    expect(vocal(target, 2).language).toBe("en");
    expect(vocal(target, 2).pan).toBe(-0.5);
    expect(elementAt(source.tracks, 0).id).toBe("Source-1");
    expect(() => validateProject(target)).not.toThrow();
  });

  it("bakes source voice defaults into appended track parameters", () => {
    const target = noteProject("Target", "Lead").project;
    target.voiceDefaults = { gender: -0.5 };

    const source = noteProject("Source", "Guest", { part: false }).project;
    source.voiceDefaults = { breathiness: 0.2, tension: 0.8 };
    const sourceTrack = vocal(source, 0);
    sourceTrack.parameters = { tension: 0.3 };
    addPart(sourceTrack, "Verse", 0, 480, () => "part-1");

    appendProject(target, source, idFactory("merged"));

    const appended = vocal(target, 1);
    expect(appended.parameters).toEqual({ breathiness: 0.2, tension: 0.3 });
  });

  it("appends every part of a track at the project end", () => {
    const target = noteProject("Target", "Lead").project;
    const source = noteProject("Source", "Guest", { part: false }).project;
    const sourceTrack = vocal(source, 0);
    addPart(sourceTrack, "First", 0, 480, () => "part-1");
    addPart(sourceTrack, "Second", 960, 480, () => "part-2");
    const targetEnd = elementAt(vocal(target, 0).parts, 0).length;

    appendProject(target, source, idFactory("merged"));

    expect(vocal(target, 1).parts.map((part) => part.tick)).toEqual([targetEnd, targetEnd + 960]);
  });

  it("appends audio tracks after the last vocal or audio clip and retimes clips", () => {
    const target = noteProject("Target", "Lead").project;
    target.version = 1;
    const source = noteProject("Source", "Guest", { resolution: 240, tempo: 60, part: false }).project;
    const sourceAudio = addAudioTrack(source, "Backing", () => "source-audio");
    addAudioClip(sourceAudio, "Intro", "intro.wav", 240, 480, () => "source-clip", { offsetSamples: 220, gain: 0.6 });
    addAudioClip(sourceAudio, "Outro", "outro.wav", 960, 240, () => "source-clip-2");

    appendProject(target, source, idFactory("merged"));

    expect(target.version).toBe(2);
    expect(target.tracks.map((track) => track.name)).toEqual(["Lead", "Guest", "Backing"]);
    const appended = elementAt(target.tracks, 2);
    if (!isAudioTrack(appended)) throw new Error("Expected an audio track");
    expect(appended.clips.map((clip) => [clip.tick, clip.length])).toEqual([
      [2880, 1920],
      [5760, 960],
    ]);
    expect(elementAt(appended.clips, 0).offsetSamples).toBe(220);
    expect(elementAt(appended.clips, 0).gain).toBe(0.6);
    expect(elementAt(appended.clips, 0).id).toBe("merged-2");
    expect(() => validateProject(target)).not.toThrow();
  });
});
