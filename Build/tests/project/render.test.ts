import { createProject, addPart, addTrack } from "../../src/project/document";
import { streamProject } from "../../src/project/render";
import { buildVoice } from "../../src/voices";
import type { AudioChunk } from "../../src/core/types";
import { elementAt } from "../../src/core/validation";

interface TaggedChunk extends AudioChunk {
  trackId?: string;
}

describe("song rendering", () => {
  it("merges regions in absolute order and applies track pan and gain", async () => {
    let next = 0;
    const id = () => `render-${next++}`;
    const project = createProject("Song", id);
    const voice = buildVoice();
    const late = addTrack(project, "Late", voice, "jp", id);
    const early = addTrack(project, "Early", voice, "jp", id);
    late.pan = 1;
    early.pan = -1;
    const latePart = addPart(late, "Later", 480, 480, id);
    const earlyPart = addPart(early, "First", 0, 480, id);
    latePart.notes.push({ id: id(), tick: 0, length: 48, lyric: "a", noteNum: 60 });
    earlyPart.notes.push({ id: id(), tick: 0, length: 48, lyric: "a", noteNum: 64 });
    const chunks: AudioChunk[] = [];
    for await (const chunk of streamProject(project, 8000)) chunks.push(chunk);
    expect(chunks.map((chunk) => chunk.startSample)).toEqual([0, 4000]);
    expect(elementAt(elementAt(chunks, 0).data, 1).every((value) => value === 0)).toBe(true);
    expect(elementAt(elementAt(chunks, 1).data, 0).every((value) => value === 0)).toBe(true);
    expect(elementAt(elementAt(chunks, 0).data, 0).some((value) => value !== 0)).toBe(true);

    late.solo = true;
    late.gain = 0;
    const solo: AudioChunk[] = [];
    for await (const chunk of streamProject(project, 8000)) solo.push(chunk);
    expect(solo).toHaveLength(1);
    expect(elementAt(solo, 0).data.every((channel) => channel.every((value) => value === 0))).toBe(true);
    late.mute = true;
    const muted: AudioChunk[] = [];
    for await (const chunk of streamProject(project, 8000)) muted.push(chunk);
    expect(muted).toHaveLength(0);
  });

  it("tags raw chunks with their track for live mixing", async () => {
    let next = 0;
    const id = () => `raw-${next++}`;
    const project = createProject("Song", id);
    const voice = buildVoice();
    const early = addTrack(project, "Early", voice, "jp", id);
    const late = addTrack(project, "Late", voice, "jp", id);
    const earlyPart = addPart(early, "First", 0, 480, id);
    const latePart = addPart(late, "Later", 480, 480, id);
    earlyPart.notes.push({ id: id(), tick: 0, length: 48, lyric: "a", noteNum: 60 });
    latePart.notes.push({ id: id(), tick: 0, length: 48, lyric: "a", noteNum: 64 });

    const chunks: TaggedChunk[] = [];
    for await (const chunk of streamProject(project, 8000, { applyMix: false })) chunks.push(chunk);

    expect(chunks.map((chunk) => chunk.trackId)).toEqual([early.id, late.id]);
    expect(chunks.every((chunk) => chunk.channels === 1)).toBe(true);
  });

  it("applies project voice defaults when a track has no override", async () => {
    let next = 0;
    const id = () => `defaults-${next++}`;
    const withProjectDefaults = createProject("Song", id);
    withProjectDefaults.voiceDefaults = { breathiness: 0.1, tension: 0.9 };
    const trackA = addTrack(withProjectDefaults, "Lead", buildVoice(), "jp", id);
    const partA = addPart(trackA, "Verse", 0, 480, id);
    partA.notes.push({ id: id(), tick: 0, length: 96, lyric: "a", noteNum: 60 });

    const withTrackParams = createProject("Song", id);
    const trackB = addTrack(withTrackParams, "Lead", buildVoice(), "jp", id);
    trackB.parameters = { breathiness: 0.1, tension: 0.9 };
    const partB = addPart(trackB, "Verse", 0, 480, id);
    partB.notes.push({ id: id(), tick: 0, length: 96, lyric: "a", noteNum: 60 });

    const defaultsChunks: AudioChunk[] = [];
    for await (const chunk of streamProject(withProjectDefaults, 8000, { applyMix: false })) defaultsChunks.push(chunk);
    const trackChunks: AudioChunk[] = [];
    for await (const chunk of streamProject(withTrackParams, 8000, { applyMix: false })) trackChunks.push(chunk);

    expect(defaultsChunks).toHaveLength(trackChunks.length);
    expect(Array.from(elementAt(elementAt(defaultsChunks, 0).data, 0))).toEqual(
      Array.from(elementAt(elementAt(trackChunks, 0).data, 0)),
    );
  });

  it("lets track voice parameters override project defaults", async () => {
    let next = 0;
    const id = () => `override-${next++}`;
    const project = createProject("Song", id);
    project.voiceDefaults = { breathiness: 0.1, tension: 0.9 };
    const track = addTrack(project, "Lead", buildVoice(), "jp", id);
    track.parameters = { breathiness: 1, tension: 0.1 };
    const part = addPart(track, "Verse", 0, 480, id);
    part.notes.push({ id: id(), tick: 0, length: 96, lyric: "a", noteNum: 60 });

    const overridden: AudioChunk[] = [];
    for await (const chunk of streamProject(project, 8000, { applyMix: false })) overridden.push(chunk);

    const defaultsOnly = createProject("Song", id);
    defaultsOnly.voiceDefaults = { breathiness: 0.1, tension: 0.9 };
    const defaultTrack = addTrack(defaultsOnly, "Lead", buildVoice(), "jp", id);
    const defaultPart = addPart(defaultTrack, "Verse", 0, 480, id);
    defaultPart.notes.push({ id: id(), tick: 0, length: 96, lyric: "a", noteNum: 60 });
    const baseline: AudioChunk[] = [];
    for await (const chunk of streamProject(defaultsOnly, 8000, { applyMix: false })) baseline.push(chunk);

    expect(Array.from(elementAt(elementAt(overridden, 0).data, 0))).not.toEqual(
      Array.from(elementAt(elementAt(baseline, 0).data, 0)),
    );
  });

  it("continues a dash across contiguous parts of one track", async () => {
    let next = 0;
    const id = () => `cross-${next++}`;
    const project = createProject("Song", id);
    const track = addTrack(project, "Voice", buildVoice(), "jp", id);
    const head = addPart(track, "Head", 0, 480, id);
    const tail = addPart(track, "Tail", 48, 480, id);
    head.notes.push({ id: id(), tick: 0, length: 48, lyric: "ka", noteNum: 60 });
    tail.notes.push({ id: id(), tick: 0, length: 48, lyric: "-", noteNum: 60 });

    const chunks: AudioChunk[] = [];
    for await (const chunk of streamProject(project, 8000, { applyMix: false })) chunks.push(chunk);

    expect(chunks).toHaveLength(2);
    expect(elementAt(elementAt(chunks, 1).data, 0).some((sample) => sample !== 0)).toBe(true);
  });
});
