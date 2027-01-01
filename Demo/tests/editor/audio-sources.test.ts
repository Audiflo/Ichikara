import assert from "node:assert/strict";
import { it } from "node:test";
import { addAudioClip, addAudioTrack, createProject, encodeWav } from "@audiflo/ichikara";
import { AudioSourceRegistry, audioSourcesOf, stripExtension } from "../../src/lib/editor/audio-sources.ts";

function wavFile(name: string, value: number): File {
  const wav = encodeWav([{ data: [new Float32Array([value])], sampleRate: 8000, startSample: 0, channels: 1 }]);
  return new File([wav], name, { type: "audio/wav" });
}

await it("assigns stable keys, reuses identical bytes, and separates same-name files", async () => {
  const registry = new AudioSourceRegistry();
  const first = await registry.addFile(wavFile("drums.wav", 0.25));
  assert.equal(first, "drums.wav");
  assert.equal(await registry.addFile(wavFile("drums.wav", 0.25)), "drums.wav");

  const second = await registry.addFile(wavFile("drums.wav", 0.5));
  assert.equal(second, "drums-2.wav");
  assert.deepEqual(registry.keys(), ["drums.wav", "drums-2.wav"]);
  assert.notEqual(registry.resolve("drums.wav"), registry.resolve("drums-2.wav"));
  assert.equal(stripExtension("folder/backing.wav"), "folder/backing");
});

await it("reports missing sources and copies only buffers used by the project", async () => {
  const registry = new AudioSourceRegistry();
  const key = await registry.addFile(wavFile("beat.wav", 0.4));
  await registry.addFile(wavFile("unused.wav", 0.8));

  const project = createProject("Song", () => "id");
  const audio = addAudioTrack(project, "Backing", () => "id");
  addAudioClip(audio, "Beat", key, 0, 480, () => "id");
  addAudioClip(audio, "Missing", "lost.wav", 480, 480, () => "id");

  assert.deepEqual(audioSourcesOf(project), ["beat.wav", "lost.wav"]);
  assert.deepEqual(registry.missing(project), ["lost.wav"]);
  assert.deepEqual(Object.keys(registry.buffersFor(project)), ["beat.wav"]);
  assert.throws(() => registry.resolve("lost.wav"), /not loaded/i);
});

await it("relinks project source keys from file names and paths", async () => {
  const registry = new AudioSourceRegistry();
  const project = createProject("Song", () => "id");
  const audio = addAudioTrack(project, "Backing", () => "id");
  addAudioClip(audio, "Intro", "/Users/me/audio/intro.wav", 0, 480, () => "id");
  addAudioClip(audio, "Outro", "outro", 480, 480, () => "id");

  assert.deepEqual(registry.missing(project), ["/Users/me/audio/intro.wav", "outro"]);
  await registry.linkFiles(project, [wavFile("intro.wav", 0.2), wavFile("outro.wav", 0.6)]);
  assert.deepEqual(registry.missing(project), []);
  assert.deepEqual(Object.keys(registry.buffersFor(project)), ["/Users/me/audio/intro.wav", "outro"]);
});
