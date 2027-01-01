<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { Plus, FolderOpen, Save, Undo2, Redo2, Settings, PanelLeft, Music2, Trash2, Volume2 } from "@lucide/svelte";
  import { Dialog, Tooltip as BitsTooltip } from "bits-ui";
  import {
    addTrack,
    addPart,
    addAudioTrack,
    addAudioClip,
    createProject,
    projectFromScore,
    projectFromWav,
    parseProject,
    serializeProject,
    streamProject,
    mixChunks,
    decodeWav,
    encodeWav,
    chitoseChika,
    importProjectFromFile,
    importProjectFromFiles,
    appendProject,
    exportProjectToBytes,
    StreamPlayer,
    TempoMap,
    scaleVoice,
    resolveVoiceParameters,
    getLanguage,
    listLanguages,
    isVocalTrack,
    isAudioTrack,
    type Project,
    type ProjectNote,
    type AudioClip,
    type AudioTrack,
    type Track,
    type VocalTrack,
    type VoiceConfig,
    type AudioChunk,
  } from "@audiflo/ichikara";
  import Arrangement from "./components/Arrangement.svelte";
  import PianoRoll from "./components/PianoRoll.svelte";
  import NoteInspector from "./components/NoteInspector.svelte";
  import VoicePanel from "./components/VoicePanel.svelte";
  import TransportBar from "./components/TransportBar.svelte";
  import SettingsPanel from "./components/SettingsPanel.svelte";
  import TimelinePanel from "./components/TimelinePanel.svelte";
  import ResizeHandle from "./components/ui/ResizeHandle.svelte";
  import { createDemoScore } from "./lib/score";
  import { EditorHistory } from "./lib/editor/history";
  import { downloadFile } from "./lib/editor/files";
  import { readDraft, writeDraft } from "./lib/editor/draft";
  import { setTrackLanguage, detectProjectLanguages, applyTrackLanguages, projectEndTick } from "./lib/editor/tracks";
  import { AudioSourceRegistry, audioSourcesOf, stripExtension } from "./lib/editor/audio-sources";
  import { defaultPreferences, layoutBounds, readPreferences, writePreferences } from "./lib/editor/preferences";
  import { constrainPane, workspaceSize } from "./lib/editor/layout";
  import { createWorkerStream } from "./lib/workerStream";
  import { createResilientStream } from "./lib/render/resilient-stream";

  const id = (): string => crypto.randomUUID();
  const WAV_FILE = /\.wav$/i;
  const initial = projectFromScore(createDemoScore("jp"), "First phrase", "jp", id);
  let project = $state<Project>(initial);
  const history = new EditorHistory(initial);
  let trackId = $state<string | null>(initial.tracks[0]?.id ?? null);
  let partId = $state<string | null>(firstItemId(initial.tracks[0]));
  let selectedNote = $state<number | null>(null);
  const audioSources = new AudioSourceRegistry();
  let audioKeys = $state<string[]>([]);
  const missingSources = $derived.by(() => {
    const loaded = new Set(audioKeys);
    return new Set(audioSourcesOf(project).filter((source) => !loaded.has(source)));
  });
  const track = $derived(project.tracks.find((candidate) => candidate.id === trackId));
  const vocalTrack = $derived(track && isVocalTrack(track) ? track : undefined);
  const audioTrack = $derived(track && isAudioTrack(track) ? track : undefined);
  const part = $derived(vocalTrack?.parts.find((candidate) => candidate.id === partId));
  const clip = $derived(audioTrack?.clips.find((candidate) => candidate.id === partId));
  const note = $derived(selectedNote === null ? undefined : part?.notes[selectedNote]);
  let canUndo = $state(false);
  let canRedo = $state(false);
  let savedDocument = serializeProject(initial);
  let savedSignature = $state(JSON.stringify(initial));
  const dirty = $derived(JSON.stringify(project) !== savedSignature);
  let pendingProject: Project | null = $state(null);
  let replaceOpen = $state(false);
  let pendingImport: Project | null = $state(null);
  let importLanguages: string[] = $state([]);
  let importMode = $state<"replace" | "append">("replace");
  let importPickerOpen = $state(false);
  const languageOptions = listLanguages().map((lang) => ({ id: lang.id, name: lang.name }));
  let recoveryMessage = $state("");
  let settingsOpen = $state(false);
  let timelineOpen = $state(false);
  let inspectorOpen = $state(true);
  let advancedOpen = $state(false);
  let preferences = $state({ ...defaultPreferences });
  let preferencesReady = $state(false);
  let preferencesMessage = $state("");
  let editorsHeight = $state(1);
  let workspaceWidth = $state(0);
  const usableHeight = $derived(Math.max(workspaceSize.arrangement + workspaceSize.part, editorsHeight - workspaceSize.divider));
  const arrangementSize = $derived(
    constrainPane(
      preferences.arrangementRatio * usableHeight,
      usableHeight,
      Math.max(workspaceSize.arrangement, usableHeight * layoutBounds.arrangementRatio.min),
      usableHeight * layoutBounds.arrangementRatio.max,
      workspaceSize.part,
    ),
  );
  const inspectorSize = $derived(
    constrainPane(
      preferences.inspectorWidth,
      workspaceWidth,
      layoutBounds.inspectorWidth.min,
      layoutBounds.inspectorWidth.max,
      workspaceSize.editorWidth + workspaceSize.divider,
    ),
  );
  let errorMessage = $state("");
  let renderNotice = $state("");
  let fileInput: HTMLInputElement | undefined;
  let audioFileInput: HTMLInputElement | undefined;
  let audioPickerMode = $state<"new-tracks" | "link" | "add-clips">("new-tracks");
  let audioTargetTrackId: string | null = null;
  let volume = $state(0.8);
  let exporting = $state(false);
  let buffering = $state(false);
  let playerState = $state("idle");
  let bufferAhead = $state(0);
  let playheadTick = $state<number | null>(null);
  let player: StreamPlayer | null = $state(null);
  let currentStream: ReturnType<typeof createResilientStream> | null = null;
  let frame = 0;
  let playbackTiming: TempoMap | null = null;
  const timing = $derived(new TempoMap(project.tempos, project.resolution));
  const totalTicks = $derived(projectEndTick(project));

  function synchronizeHistory(): void {
    canUndo = history.canUndo;
    canRedo = history.canRedo;
  }

  function syncAudioKeys(): void {
    audioKeys = audioSources.keys();
  }

  function resolveAudio(source: string): ArrayBuffer {
    return audioSources.resolve(source);
  }

  function clipLengthTicks(bytes: ArrayBuffer, target: Project): number {
    const decoded = decodeWav(bytes);
    const seconds = (decoded.data[0]?.length ?? 0) / decoded.sampleRate;
    return Math.max(1, Math.round(new TempoMap(target.tempos, target.resolution).tickAt(seconds)));
  }

  function firstItemId(target: Track | undefined): string | null {
    if (!target) return null;
    return isVocalTrack(target) ? (target.parts[0]?.id ?? null) : (target.clips[0]?.id ?? null);
  }

  function saveSnapshot(): void {
    if (part) part.length = part.notes.reduce((end, note) => Math.max(end, note.tick + note.length), part.length);
    history.push($state.snapshot(project));
    synchronizeHistory();
    persistDraft();
  }

  function updateNote(next: ProjectNote): void {
    if (!part) return;
    const index = part.notes.findIndex((note) => note.id === next.id);
    if (index < 0) return;
    part.notes[index] = next;
    saveSnapshot();
  }

  function setClipNumber(
    target: AudioClip,
    key: "tick" | "length" | "offsetSamples" | "gain" | "fadeInSeconds" | "fadeOutSeconds",
    raw: string,
  ): void {
    const value = Number(raw);
    if (!Number.isFinite(value)) return;
    const bounded = Math.min(4, Math.max(key === "length" ? 1 : 0, value));
    target[key] = key === "tick" || key === "length" || key === "offsetSamples" ? Math.round(bounded) : bounded;
    saveSnapshot();
  }

  function select(nextTrack: string, nextPart: string | null): void {
    trackId = nextTrack;
    partId = nextPart;
    selectedNote = null;
  }

  function restore(next: Project): void {
    handleStop();
    project = next;
    const selectedTrack = next.tracks.find((candidate) => candidate.id === trackId) ?? next.tracks[0];
    const selectedItem = selectedTrack
      ? isVocalTrack(selectedTrack)
        ? (selectedTrack.parts.find((item) => item.id === partId)?.id ?? selectedTrack.parts[0]?.id ?? null)
        : (selectedTrack.clips.find((item) => item.id === partId)?.id ?? selectedTrack.clips[0]?.id ?? null)
      : null;
    select(selectedTrack?.id ?? "", selectedItem);
    syncAudioKeys();
    synchronizeHistory();
    persistDraft();
  }

  function undo(): void {
    restore(history.undo());
  }
  function redo(): void {
    restore(history.redo());
  }

  function newTrack(): void {
    const added = addTrack(project, `Vocal ${project.tracks.length + 1}`, chitoseChika, "jp", id);
    const region = addPart(added, "Untitled part", 0, project.resolution * 16, id);
    select(added.id, region.id);
    saveSnapshot();
  }

  function newPart(target: VocalTrack): void {
    const end = target.parts.reduce((end, part) => Math.max(end, part.tick + part.length), 0);
    const region = addPart(target, "Untitled part", end, project.resolution * 16, id);
    select(target.id, region.id);
    saveSnapshot();
  }

  function deleteTrack(): void {
    project.tracks = project.tracks.filter((candidate) => candidate.id !== trackId);
    const next = project.tracks[0];
    select(next?.id ?? "", firstItemId(next));
    saveSnapshot();
  }

  function duplicatePart(): void {
    if (vocalTrack && part) {
      const copy = {
        ...$state.snapshot(part),
        id: id(),
        tick: part.tick + part.length,
        notes: part.notes.map((note) => ({ ...$state.snapshot(note), id: id() })),
      };
      vocalTrack.parts.push(copy);
      select(vocalTrack.id, copy.id);
      saveSnapshot();
    } else if (audioTrack && clip) {
      const copy = { ...$state.snapshot(clip), id: id(), tick: clip.tick + clip.length };
      audioTrack.clips.push(copy);
      select(audioTrack.id, copy.id);
      saveSnapshot();
    }
  }

  function deletePart(): void {
    if (vocalTrack && part) {
      vocalTrack.parts = vocalTrack.parts.filter((candidate) => candidate.id !== partId);
      partId = vocalTrack.parts[0]?.id ?? null;
    } else if (audioTrack && clip) {
      audioTrack.clips = audioTrack.clips.filter((candidate) => candidate.id !== partId);
      partId = audioTrack.clips[0]?.id ?? null;
    } else return;
    selectedNote = null;
    saveSnapshot();
  }

  function setTempo(value: number): void {
    if (!Number.isFinite(value) || value < 20 || value > 400) return;
    const first = project.tempos[0];
    if (first) first.tempo = value;
    saveSnapshot();
  }

  function stopFrame(): void {
    cancelAnimationFrame(frame);
    frame = 0;
  }
  function tickLoop(): void {
    if (!player || playerState !== "playing" || !playbackTiming) return;
    playheadTick = playbackTiming.tickAt(player.currentTime);
    frame = requestAnimationFrame(tickLoop);
  }

  function handleStop(): void {
    const previous = player;
    player = null;
    previous?.stop();
    currentStream?.cancel();
    currentStream = null;
    stopFrame();
    playerState = "idle";
    buffering = false;
    bufferAhead = 0;
    playheadTick = null;
  }

  function liveVoice(track: VocalTrack, sampleRate: number): VoiceConfig {
    const current = project.tracks.find((candidate) => candidate.id === track.id);
    const source = current && isVocalTrack(current) ? current : track;
    const parameters = resolveVoiceParameters(project.voiceDefaults, source.parameters);
    return { ...scaleVoice(source.voice, parameters), sampleRate, channels: 1 as const };
  }

  function pushVoiceUpdate(trackId: string): void {
    const target = project.tracks.find((candidate) => candidate.id === trackId);
    const stream = currentStream;
    if (!target || !isVocalTrack(target) || !stream) return;
    const parameters = resolveVoiceParameters(project.voiceDefaults, target.parameters);
    stream.updateVoice(trackId, $state.snapshot(target.voice), $state.snapshot(parameters));
  }

  async function handlePlay(): Promise<void> {
    handleStop();
    errorMessage = "";
    renderNotice = "";
    const p = new StreamPlayer();
    player = p;
    buffering = true;
    const snapshot = $state.snapshot(project);
    const audioSourcesForJob = audioSources.buffersFor(snapshot);
    const { sampleRate, preBufferSeconds } = preferences;
    playbackTiming = new TempoMap(snapshot.tempos, snapshot.resolution);
    const source = createResilientStream(
      () => createWorkerStream({ project: snapshot, sampleRate, applyMix: false, audioSources: audioSourcesForJob }),
      () =>
        streamProject(snapshot, sampleRate, {
          applyMix: false,
          resolveAudio,
          voiceForTrack: (track) => liveVoice(track, sampleRate),
        }),
      () => {
        if (player === p) renderNotice = "Rendering locally. Worker unavailable.";
      },
    );
    currentStream = source;
    p.on((event) => {
      if (player !== p) return;
      if (event.type === "stateChange") {
        playerState = event.state;
        stopFrame();
        if (event.state === "playing") {
          buffering = false;
          frame = requestAnimationFrame(tickLoop);
        }
      } else if (event.type === "progress") {
        bufferAhead = event.bufferAhead;
      } else if (event.type === "bufferUnderrun") bufferAhead = event.bufferAhead;
      else if (event.type === "error") errorMessage = `Playback failed: ${event.error.message}`;
    });
    try {
      await p.play(source.stream, volume, sampleRate, { preBufferThreshold: preBufferSeconds });
    } finally {
      source.cancel();
      if (player === p) handleStop();
    }
  }

  $effect(() => {
    player?.setVolume(volume);
  });

  $effect(() => {
    const active = player;
    if (!active || playerState !== "playing") return;
    for (const track of project.tracks) {
      active.setTrackVolume(track.id, Math.max(0, Math.min(2, track.gain)));
      active.setTrackMute(track.id, track.mute);
      active.setTrackPan(track.id, Math.max(-1, Math.min(1, track.pan)));
    }
    const soloId = project.tracks.find((track) => track.solo)?.id ?? null;
    active.setSolo(soloId);
  });
  onDestroy(handleStop);

  function persistDraft(): void {
    try {
      writeDraft(localStorage, $state.snapshot(project), savedDocument);
      recoveryMessage = "Draft saved on this device";
    } catch (error) {
      recoveryMessage = `Draft recovery unavailable: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  onMount(() => {
    inspectorOpen = matchMedia("(min-width: 701px)").matches;
    try {
      preferences = readPreferences(localStorage);
    } catch (error) {
      preferencesMessage = `Could not restore preferences: ${error instanceof Error ? error.message : String(error)}`;
    }
    preferencesReady = true;
    try {
      const draft = readDraft(localStorage);
      if (draft) {
        savedDocument = draft.savedDocument;
        savedSignature = JSON.stringify(parseProject(savedDocument));
        history.reset(draft.project);
        restore(draft.project);
        recoveryMessage = "Restored draft from this device";
      }
    } catch (error) {
      recoveryMessage = `Could not recover draft: ${error instanceof Error ? error.message : String(error)}`;
    }
  });

  $effect(() => {
    if (!preferencesReady) return;
    try {
      writePreferences(localStorage, $state.snapshot(preferences));
    } catch (error) {
      preferencesMessage = `Could not save preferences: ${error instanceof Error ? error.message : String(error)}`;
    }
  });

  function beforeUnload(event: BeforeUnloadEvent): void {
    persistDraft();
    if (dirty) event.preventDefault();
  }

  function requestReplacement(next: Project): void {
    if (dirty) {
      pendingProject = next;
      replaceOpen = true;
    } else replaceProject(next);
  }

  function confirmReplacement(save: boolean): void {
    if (save && !saveFile()) return;
    if (pendingProject) replaceProject($state.snapshot(pendingProject));
    pendingProject = null;
    replaceOpen = false;
  }

  function replaceProject(next: Project): void {
    savedDocument = serializeProject(next);
    savedSignature = JSON.stringify(next);
    history.reset(next);
    restore(next);
  }

  function newSong(): void {
    const next = createProject("Untitled", id);
    const added = addTrack(next, "Vocal 1", chitoseChika, "jp", id);
    addPart(added, "Untitled part", 0, next.resolution * 16, id);
    requestReplacement(next);
  }

  async function openWavProject(files: File[]): Promise<void> {
    const loaded: { key: string; bytes: ArrayBuffer; name: string }[] = [];
    for (const file of files) {
      const key = await audioSources.addFile(file);
      loaded.push({ key, bytes: audioSources.resolve(key), name: stripExtension(file.name) || file.name });
    }
    syncAudioKeys();
    const first = loaded[0];
    if (!first) throw new Error("No WAV file selected");
    if (loaded.length === 1) {
      requestReplacement(projectFromWav(first.bytes, first.name, first.key, id));
      return;
    }
    const next = createProject("Untitled", id);
    for (const item of loaded) {
      const track = addAudioTrack(next, item.name, id);
      addAudioClip(track, item.name, item.key, 0, clipLengthTicks(item.bytes, next), id);
    }
    requestReplacement(next);
  }

  function openAudioPicker(mode: "new-tracks" | "link" | "add-clips", targetTrackId: string | null = null): void {
    audioPickerMode = mode;
    audioTargetTrackId = targetTrackId;
    audioFileInput?.click();
  }

  async function handleAudioFiles(): Promise<void> {
    const input = audioFileInput;
    const files = Array.from(input?.files ?? []);
    if (files.length === 0) return;
    try {
      if (audioPickerMode === "link") {
        await audioSources.linkFiles(project, files);
        syncAudioKeys();
        errorMessage = "";
        return;
      }
      const loaded: { key: string; bytes: ArrayBuffer; name: string }[] = [];
      for (const file of files) {
        const key = await audioSources.addFile(file);
        loaded.push({ key, bytes: audioSources.resolve(key), name: stripExtension(file.name) || file.name });
      }
      syncAudioKeys();
      if (audioPickerMode === "add-clips" && audioTargetTrackId) {
        const target = project.tracks.find((candidate) => candidate.id === audioTargetTrackId);
        if (!target || !isAudioTrack(target)) throw new Error("The target audio track no longer exists");
        let tick = target.clips.reduce((end, existing) => Math.max(end, existing.tick + existing.length), 0);
        let lastClip: AudioClip | undefined;
        for (const item of loaded) {
          const length = clipLengthTicks(item.bytes, project);
          lastClip = addAudioClip(target, item.name, item.key, tick, length, id);
          tick += length;
        }
        if (lastClip) select(target.id, lastClip.id);
      } else {
        let firstTrack: AudioTrack | undefined;
        let firstClipId: string | null = null;
        for (const item of loaded) {
          const track = addAudioTrack(project, item.name, id);
          const clip = addAudioClip(track, item.name, item.key, 0, clipLengthTicks(item.bytes, project), id);
          if (!firstTrack) {
            firstTrack = track;
            firstClipId = clip.id;
          }
        }
        if (firstTrack) select(firstTrack.id, firstClipId);
      }
      errorMessage = "";
      saveSnapshot();
    } catch (error) {
      errorMessage = `Could not add audio: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      if (input) input.value = "";
    }
  }

  async function openFile(): Promise<void> {
    const input = fileInput;
    const files = Array.from(input?.files ?? []);
    if (files.length === 0) return;
    try {
      const wavFiles = files.filter((file) => WAV_FILE.test(file.name));
      if (wavFiles.length > 0) {
        if (wavFiles.length !== files.length) throw new Error("Open WAV files separately from project files");
        await openWavProject(wavFiles);
      } else {
        const native = files.filter((file) => /\.(ichi|ichikara)$/i.test(file.name));
        if (native.length > 0) {
          if (files.length > 1) throw new Error("Open .ichi projects one at a time");
          const nativeFile = native[0];
          if (!nativeFile) throw new Error("No project file selected");
          requestReplacement(parseProject(await nativeFile.text()));
        } else {
          const single = files.length === 1 ? files[0] : undefined;
          const next = single ? await importProjectFromFile(single, "jp", id) : await importProjectFromFiles(files, "jp", id);
          pendingImport = next;
          importLanguages = detectProjectLanguages(next);
          importMode = "replace";
          importPickerOpen = true;
        }
      }
      errorMessage = "";
    } catch (error) {
      const names = files.map((file) => file.name).join(", ");
      errorMessage = `Could not open ${names}: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      if (input) input.value = "";
    }
  }

  function confirmImport(): void {
    const next = pendingImport;
    if (!next) return;
    applyTrackLanguages(next, importLanguages);
    pendingImport = null;
    importPickerOpen = false;
    if (importMode === "append") {
      const existing = new Set(project.tracks.map((track) => track.id));
      history.push($state.snapshot(project));
      appendProject(project, $state.snapshot(next), id);
      const added = project.tracks.find((track) => !existing.has(track.id));
      if (added) select(added.id, firstItemId(added));
      synchronizeHistory();
      persistDraft();
      return;
    }
    requestReplacement($state.snapshot(next));
  }

  function cancelImport(): void {
    pendingImport = null;
    importPickerOpen = false;
  }

  function saveFile(): boolean {
    try {
      saveSnapshot();
      const document = serializeProject($state.snapshot(project));
      downloadFile(new Blob([document], { type: "application/json" }), `${project.name || "Untitled"}.ichi`);
      savedDocument = document;
      savedSignature = JSON.stringify(project);
      persistDraft();
      errorMessage = "";
      return true;
    } catch (error) {
      errorMessage = `Save failed: ${error instanceof Error ? error.message : String(error)}`;
      return false;
    }
  }

  async function exportAudio(): Promise<void> {
    exporting = true;
    try {
      const chunks: AudioChunk[] = [];
      for await (const chunk of streamProject($state.snapshot(project), preferences.sampleRate, { resolveAudio })) chunks.push(chunk);
      downloadFile(new Blob([encodeWav([mixChunks(chunks)], volume)], { type: "audio/wav" }), `${project.name || "Untitled"}.wav`);
    } catch (error) {
      errorMessage = `Audio export failed: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      exporting = false;
    }
  }

  async function exportSong(): Promise<void> {
    try {
      const bytes = await exportProjectToBytes($state.snapshot(project), { format: "ustx" });
      downloadFile(new Blob([new Uint8Array(bytes)]), `${project.name || "Untitled"}.ustx`);
    } catch (error) {
      errorMessage = `Score export failed: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  function keydown(event: KeyboardEvent): void {
    const target = event.target;
    const editing = target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key.toLowerCase() === "s") {
      event.preventDefault();
      saveFile();
    } else if (mod && event.key.toLowerCase() === "o") {
      event.preventDefault();
      fileInput?.click();
    } else if (!editing && mod && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    } else if (!editing && event.code === "Space") {
      event.preventDefault();
      if (playerState === "playing") player?.pause();
      else if (playerState === "paused") player?.resume();
      else
        handlePlay().catch((error: unknown) => {
          errorMessage = String(error);
          handleStop();
        });
    }
  }
</script>

<svelte:window onkeydown={keydown} onbeforeunload={beforeUnload} />
<BitsTooltip.Provider>
  <div class="editor-shell">
    <header class="document-bar">
      <button
        class="sidebar-toggle icon-btn"
        aria-label="Toggle inspector"
        aria-pressed={inspectorOpen}
        onclick={() => {
          inspectorOpen = !inspectorOpen;
        }}><PanelLeft size={18} /></button
      >
      <span class="app-wordmark">Ichikara</span>
      <span class="document-divider"></span>
      <input class="document-name" aria-label="Project name" bind:value={project.name} onchange={saveSnapshot} />
      <span class="document-state">{dirty ? "Edited" : "Local project"}</span>
      <div class="spacer"></div>
      <button title="New song" onclick={newSong}><Plus size={15} /><span>New</span></button>
      <button title="Open project" onclick={() => fileInput?.click()}><FolderOpen size={15} /><span>Open</span></button>
      <button title="Save project (Cmd/Ctrl+S)" onclick={saveFile}><Save size={15} /><span>Save</span></button>
      <span class="document-divider"></span>
      <button class="icon-btn" title="Undo" disabled={!canUndo} onclick={undo}><Undo2 size={16} /></button>
      <button class="icon-btn" title="Redo" disabled={!canRedo} onclick={redo}><Redo2 size={16} /></button>
      <button
        title="Settings"
        class="icon-btn"
        onclick={() => {
          settingsOpen = true;
        }}><Settings size={16} /></button
      >
      <input
        type="file"
        hidden
        multiple
        bind:this={fileInput}
        accept=".ichi,.ichikara,.ust,.ustx,.vsqx,.vpr,.svp,.mid,.midi,.musicxml,.ufdata,.wav,audio/wav"
        onchange={openFile}
      />
      <input type="file" hidden multiple accept=".wav,audio/wav" bind:this={audioFileInput} onchange={handleAudioFiles} />
    </header>
    {#if missingSources.size > 0}<div class="editor-message" role="alert">
        <span
          >{missingSources.size} WAV {missingSources.size === 1 ? "file is" : "files are"} not linked: {[...missingSources].join(
            ", ",
          )}</span
        >
        <button onclick={() => openAudioPicker("link")}>Link WAV files</button>
      </div>{/if}
    <TransportBar
      state={playerState}
      bind:volume
      tempo={project.tempos[0]?.tempo ?? 120}
      onTempoChange={setTempo}
      meterLabel={`${project.meters[0]?.numerator ?? 4}/${project.meters[0]?.denominator ?? 4}`}
      onTimelineEdit={() => {
        timelineOpen = true;
      }}
      {buffering}
      {bufferAhead}
      {playheadTick}
      {totalTicks}
      {timing}
      {exporting}
      onPlay={handlePlay}
      onPause={() => player?.pause()}
      onResume={() => player?.resume()}
      onStop={handleStop}
      onExport={exportAudio}
      onScoreExport={exportSong}
    />
    {#if errorMessage}<div class="editor-message" role="alert">
        {errorMessage}<button
          onclick={() => {
            errorMessage = "";
          }}>Dismiss</button
        >
      </div>{/if}
    <main
      class="workspace"
      class:inspector-open={inspectorOpen}
      bind:clientWidth={workspaceWidth}
      style:--inspector-width="{inspectorSize.value}px"
      style:--divider-size="{workspaceSize.divider}px"
      style:--editors-min-height="{workspaceSize.arrangement + workspaceSize.part + workspaceSize.divider}px"
    >
      {#if inspectorOpen}
        <aside id="inspector" class="inspector" aria-label="Inspector">
          <div class="section-toolbar"><h2>Inspector</h2></div>
          {#if track}
            <div class="track-inspector">
              <div class="track-heading">
                <h3>{track.name}</h3>
                <button class="icon-btn" title="Delete selected track" onclick={deleteTrack}><Trash2 size={14} /></button>
              </div>
              {#if vocalTrack}
                <label
                  >Language<select
                    aria-label="Track language"
                    value={getLanguage(vocalTrack.language)?.id ?? vocalTrack.language}
                    onchange={(event) => {
                      if (setTrackLanguage(project, vocalTrack.id, event.currentTarget.value)) saveSnapshot();
                    }}
                    >{#each languageOptions as option (option.id)}<option value={option.id}>{option.name}</option>{/each}</select
                  ></label
                >
              {:else}
                <div class="track-kind">WAV track</div>
              {/if}
              <label
                >Level<input
                  aria-label="Track level"
                  type="range"
                  min="0"
                  max="2"
                  step="0.01"
                  bind:value={track.gain}
                  onchange={saveSnapshot}
                /></label
              >
              <label
                >Pan<input
                  aria-label="Track pan"
                  type="range"
                  min="-1"
                  max="1"
                  step="0.01"
                  bind:value={track.pan}
                  onchange={saveSnapshot}
                /></label
              >
            </div>
            {#if vocalTrack}
              {#if note}<NoteInspector
                  {note}
                  language={vocalTrack.language}
                  onChange={updateNote}
                  onError={(message: string) => {
                    errorMessage = message;
                  }}
                />{/if}
              <div class="voice-settings" role="group" aria-label="Voice settings">
                <VoicePanel
                  bind:params={vocalTrack.parameters}
                  bind:baseVoice={vocalTrack.voice}
                  bind:advancedOpen
                  onCommit={saveSnapshot}
                  onLiveChange={() => pushVoiceUpdate(vocalTrack.id)}
                />
              </div>
            {:else if audioTrack}
              <div class="clip-inspector" role="group" aria-label="Audio clip settings">
                <h4>Audio clip</h4>
                {#if clip}
                  <label>Clip name<input aria-label="Clip name" bind:value={clip.name} onchange={saveSnapshot} /></label>
                  <div class="clip-source" title={clip.source}>{clip.source}</div>
                  {#if missingSources.has(clip.source)}
                    <button onclick={() => openAudioPicker("link")}>Link missing WAV file</button>
                  {/if}
                  <label
                    >Clip gain<input
                      aria-label="Clip gain"
                      type="range"
                      min="0"
                      max="4"
                      step="0.01"
                      value={clip.gain ?? 1}
                      onchange={(event) => setClipNumber(clip, "gain", event.currentTarget.value)}
                    /></label
                  >
                  <label
                    >Start (ticks)<input
                      aria-label="Clip start"
                      type="number"
                      min="0"
                      step="1"
                      value={clip.tick}
                      onchange={(event) => setClipNumber(clip, "tick", event.currentTarget.value)}
                    /></label
                  >
                  <label
                    >Length (ticks)<input
                      aria-label="Clip length"
                      type="number"
                      min="1"
                      step="1"
                      value={clip.length}
                      onchange={(event) => setClipNumber(clip, "length", event.currentTarget.value)}
                    /></label
                  >
                  <label
                    >Source offset (samples)<input
                      aria-label="Clip source offset"
                      type="number"
                      min="0"
                      step="1"
                      value={clip.offsetSamples ?? 0}
                      onchange={(event) => setClipNumber(clip, "offsetSamples", event.currentTarget.value)}
                    /></label
                  >
                  <label
                    >Fade in (seconds)<input
                      aria-label="Clip fade in"
                      type="number"
                      min="0"
                      step="0.01"
                      value={clip.fadeInSeconds ?? 0}
                      onchange={(event) => setClipNumber(clip, "fadeInSeconds", event.currentTarget.value)}
                    /></label
                  >
                  <label
                    >Fade out (seconds)<input
                      aria-label="Clip fade out"
                      type="number"
                      min="0"
                      step="0.01"
                      value={clip.fadeOutSeconds ?? 0}
                      onchange={(event) => setClipNumber(clip, "fadeOutSeconds", event.currentTarget.value)}
                    /></label
                  >
                  <button onclick={() => openAudioPicker("add-clips", audioTrack.id)}>Add WAV clip to track</button>
                {:else}<p class="inspector-empty">Select an audio clip to edit it.</p>{/if}
              </div>
            {/if}
          {:else}<p class="inspector-empty">Select a track to edit its voice and mix.</p>{/if}
        </aside>
        <div class="inspector-divider">
          <ResizeHandle
            label="Inspector width"
            controls="inspector"
            axis="x"
            {...inspectorSize}
            onChange={(value: number) => {
              preferences.inspectorWidth = value;
            }}
          />
        </div>
      {/if}
      <div class="editors" bind:clientHeight={editorsHeight} style:--arrangement-height="{arrangementSize.value}px">
        <div id="arrangement-pane" class="arrangement-pane">
          <Arrangement
            bind:project
            {trackId}
            {partId}
            {playheadTick}
            autoScroll={preferences.autoScroll && playerState === "playing"}
            followMode={preferences.followMode}
            bind:trackHeight={preferences.trackHeight}
            bind:trackWidth={preferences.trackHeaderWidth}
            {missingSources}
            onSelect={select}
            onChange={saveSnapshot}
            onAddTrack={newTrack}
            onAddAudioTrack={() => openAudioPicker("new-tracks")}
            onAddPart={newPart}
            onAddClip={(targetId: string) => openAudioPicker("add-clips", targetId)}
            onDuplicate={duplicatePart}
            onDelete={deletePart}
          />
        </div>
        <ResizeHandle
          label="Arrangement height"
          controls="arrangement-pane"
          axis="y"
          {...arrangementSize}
          onChange={(value: number) => {
            preferences.arrangementRatio = value / usableHeight;
          }}
        />
        <section class="part-pane" aria-label={clip ? "Audio clip editor" : "Vocal part editor"}>
          <div class="section-toolbar">
            {#if clip}<Volume2 size={14} />{:else}<Music2 size={14} />{/if}
            {#if part}<input aria-label="Part name" class="part-title" bind:value={part.name} onchange={saveSnapshot} /><span
                class="section-meta">{part.notes.length} notes</span
              >
            {:else if clip}<input aria-label="Clip name" class="part-title" bind:value={clip.name} onchange={saveSnapshot} /><span
                class="section-meta">{clip.length} ticks</span
              >
            {:else}<h2>{audioTrack ? "Audio clips" : "Vocal editor"}</h2>{/if}
            <div class="spacer"></div>
            <span class="section-meta">{clip ? "Audio clip" : "Piano roll"}</span>
          </div>
          {#if part}
            {#key part.id}<PianoRoll
                bind:notes={part.notes}
                bind:selectedNote
                playheadTick={playheadTick === null ? null : playheadTick - part.tick}
                bind:autoScroll={preferences.autoScroll}
                following={playerState === "playing"}
                followMode={preferences.followMode}
                bind:showKeyboard={preferences.showKeyboard}
                showExpression={preferences.showExpression}
                bind:expressionHeight={preferences.expressionHeight}
                noteHeight={preferences.noteHeight}
                bind:snap={preferences.snap}
                ticksPerBeat={project.resolution}
                meters={project.meters}
                partTick={part.tick}
                {saveSnapshot}
              />{/key}
          {:else if clip}<div class="part-empty">
              <Volume2 size={28} />
              <h3>{clip.name}</h3>
              <p>Source: {clip.source}</p>
              {#if missingSources.has(clip.source)}
                <p class="clip-warning">This WAV file is not linked. Playback and export will fail until you link it.</p>
                <button onclick={() => openAudioPicker("link")}>Link WAV files</button>
              {:else}<button onclick={() => openAudioPicker("add-clips", audioTrack?.id ?? null)}>Add WAV clip</button>{/if}
            </div>
          {:else}<div class="part-empty">
              {#if audioTrack}<Volume2 size={28} />{:else}<Music2 size={28} />{/if}
              <h3>{audioTrack ? "Select an audio clip" : "Select a vocal part"}</h3>
              <p>
                {audioTrack
                  ? "Choose a clip above to edit its timing and gain."
                  : "Choose a region above to edit its notes, lyrics, and pitch."}
              </p>
              {#if vocalTrack}<button
                  onclick={() => {
                    newPart(vocalTrack);
                  }}>Add vocal part</button
                >{:else if audioTrack}<button onclick={() => openAudioPicker("add-clips", audioTrack.id)}>Add WAV clip</button>{/if}
            </div>{/if}
        </section>
      </div>
    </main>
    <footer class="editor-status">
      <span role="status">{renderNotice || recoveryMessage || "OneVoice synthesis"}</span><span>{project.resolution} ticks / quarter</span>
      <div class="spacer"></div>
      <span>Space: play / pause</span><span>Cmd/Ctrl+S: save</span>
    </footer>
  </div>
  <SettingsPanel bind:open={settingsOpen} bind:preferences message={preferencesMessage} />
  {#if timelineOpen}<TimelinePanel
      {project}
      onApply={(next: Project) => {
        restore(next);
        saveSnapshot();
      }}
      onClose={() => {
        timelineOpen = false;
      }}
    />{/if}
  <Dialog.Root bind:open={replaceOpen}>
    <Dialog.Portal>
      <Dialog.Overlay class="dialog-overlay" />
      <Dialog.Content class="dialog-content">
        <div class="dialog-header"><Dialog.Title class="dialog-title">Save changes to {project.name || "Untitled"}?</Dialog.Title></div>
        <div class="dialog-body">
          <Dialog.Description>Your current song has changes that have not been saved to a file.</Dialog.Description>
          <div class="document-actions">
            <Dialog.Close>Cancel</Dialog.Close>
            <button onclick={() => confirmReplacement(false)}>Discard changes</button>
            <button onclick={() => confirmReplacement(true)}>Save and continue</button>
          </div>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
  <Dialog.Root bind:open={importPickerOpen}>
    <Dialog.Portal>
      <Dialog.Overlay class="dialog-overlay" />
      <Dialog.Content class="dialog-content">
        <div class="dialog-header"><Dialog.Title class="dialog-title">Import project</Dialog.Title></div>
        <div class="dialog-body">
          <Dialog.Description>Choose how to import these tracks, then confirm the detected language for each one.</Dialog.Description>
          <div class="import-languages">
            <label
              ><span>Import mode</span><select bind:value={importMode} aria-label="Import mode">
                <option value="replace">Replace current project</option>
                <option value="append">Append as new tracks</option>
              </select></label
            >
            {#each pendingImport?.tracks ?? [] as track, index (track.id)}
              {#if isVocalTrack(track)}
                <label
                  ><span>{track.name}</span><select bind:value={importLanguages[index]} aria-label={`Language for ${track.name}`}>
                    {#each languageOptions as option (option.id)}<option value={option.id}>{option.name}</option>{/each}
                  </select></label
                >
              {/if}
            {/each}
          </div>
          <div class="document-actions">
            <button onclick={cancelImport}>Cancel</button>
            <button onclick={confirmImport}>Import</button>
          </div>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
</BitsTooltip.Provider>
