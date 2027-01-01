import { createProject, addPart, addTrack, addAudioTrack, addAudioClip } from "../../src/project/document";
import { streamProject } from "../../src/project/render";
import { buildVoice } from "../../src/voices";
import type { AudioChunk } from "../../src/core/types";
import { elementAt } from "../../src/core/validation";
import { encodeWav } from "../../src/core/dsp/wav";

function constantWav(sampleRate: number, frames: number, value: number): ArrayBuffer {
  return encodeWav([{ data: [new Float32Array(frames).fill(value)], sampleRate, startSample: 0, channels: 1 }]);
}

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
    expect(Array.from(elementAt(elementAt(defaultsChunks, 0).data, 0))).toEqual(Array.from(elementAt(elementAt(trackChunks, 0).data, 0)));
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

    expect(Array.from(elementAt(elementAt(overridden, 0).data, 0))).not.toEqual(Array.from(elementAt(elementAt(baseline, 0).data, 0)));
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

  it("places audio clips at their tick position with offset, gain, fades, and zero padding", async () => {
    let counter = 0;
    const id = () => `audio-clip-${counter++}`;
    const project = createProject("Audio", id);
    const track = addAudioTrack(project, "Backing", id);
    addAudioClip(track, "Beat", "beat.wav", 480, 960, id, {
      offsetSamples: 1000,
      gain: 0.5,
      fadeInSeconds: 0.001,
      fadeOutSeconds: 0.001,
    });
    const resolveAudio = () => constantWav(8000, 9000, 0.8);

    const chunks: AudioChunk[] = [];
    for await (const chunk of streamProject(project, 8000, { resolveAudio })) chunks.push(chunk);

    expect(chunks.map((chunk) => chunk.startSample)).toEqual([4000, 8096]);
    const first = elementAt(elementAt(chunks, 0).data, 0);
    const last = elementAt(elementAt(chunks, 1).data, 0);
    expect(first[0]).toBeCloseTo(0.05 * Math.SQRT1_2, 5);
    expect(first[8]).toBeCloseTo(0.4 * Math.SQRT1_2, 5);
    expect(elementAt(first, first.length - 1)).toBeCloseTo(0.4 * Math.SQRT1_2, 5);
    expect(last[0]).toBeCloseTo(0.4 * Math.SQRT1_2, 5);
    expect(elementAt(last, last.length - 1)).toBeCloseTo(0.05 * Math.SQRT1_2, 5);
  });

  it("resamples audio clips to the render rate and mixes them with vocal tracks", async () => {
    let counter = 0;
    const id = () => `mix-${counter++}`;
    const project = createProject("Mix", id);
    const vocal = addTrack(project, "Vocal", buildVoice(), "jp", id);
    const part = addPart(vocal, "Verse", 0, 480, id);
    part.notes.push({ id: id(), tick: 0, length: 48, lyric: "a", noteNum: 60 });
    const audio = addAudioTrack(project, "Bed", id);
    addAudioClip(audio, "Drone", "drone.wav", 0, 480, id);

    const resolveAudio = () => constantWav(44100, 4410, 0.5);
    const resampledProject = createProject("Drone", id);
    const resampledTrack = addAudioTrack(resampledProject, "Bed", id);
    addAudioClip(resampledTrack, "Drone", "drone.wav", 0, 480, id);
    const resampled: AudioChunk[] = [];
    for await (const chunk of streamProject(resampledProject, 8000, { resolveAudio })) resampled.push(chunk);
    const bedChannel = elementAt(elementAt(resampled, 0).data, 0);
    expect(bedChannel[100]).toBeCloseTo(0.5 * Math.SQRT1_2, 2);
    expect(elementAt(bedChannel, 900)).toBe(0);

    const chunks: AudioChunk[] = [];
    for await (const chunk of streamProject(project, 8000, { resolveAudio })) chunks.push(chunk);
    expect(chunks.every((chunk) => chunk.channels === 2 && chunk.sampleRate === 8000)).toBe(true);
    expect(chunks.some((chunk) => chunk.startSample === 0 && elementAt(chunk.data, 0).some((sample) => sample !== 0))).toBe(true);

    audio.mute = true;
    const muted: TaggedChunk[] = [];
    for await (const chunk of streamProject(project, 8000, { applyMix: false, resolveAudio })) muted.push(chunk);
    const audioChunks = muted.filter((chunk) => chunk.trackId === audio.id);
    expect(audioChunks.length).toBeGreaterThan(0);
    expect(audioChunks.every((chunk) => chunk.trackMute === true)).toBe(true);

    audio.mute = false;
    audio.solo = true;
    const solo: AudioChunk[] = [];
    for await (const chunk of streamProject(project, 8000, { resolveAudio })) solo.push(chunk);
    expect(solo.length).toBe(1);
    expect(elementAt(elementAt(solo, 0).data, 0)[100]).toBeCloseTo(0.5 * Math.SQRT1_2, 2);
  });

  it("tags raw audio chunks with their track and requires a resolver for audio clips", async () => {
    let counter = 0;
    const id = () => `raw-audio-${counter++}`;
    const project = createProject("Audio", id);
    const track = addAudioTrack(project, "Backing", id);
    track.pan = 1;
    track.gain = 0.5;
    addAudioClip(track, "Beat", "beat.wav", 0, 480, id);

    await expect(streamProject(project, 8000).next()).rejects.toThrow(/resolveAudio/i);

    const chunks: TaggedChunk[] = [];
    for await (const chunk of streamProject(project, 8000, { applyMix: false, resolveAudio: () => constantWav(8000, 8000, 0.5) })) {
      chunks.push(chunk);
    }
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.every((chunk) => chunk.trackId === track.id && chunk.trackVolume === 0.5 && chunk.trackPan === 1)).toBe(true);
    expect(elementAt(elementAt(chunks, 0).data, 0)[0]).toBeCloseTo(0.5, 5);
  });
});
