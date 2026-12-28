import { detectLanguage, isAudioTrack, isVocalTrack, type Project } from "@audiflo/ichikara";

export function projectEndTick(project: Project): number {
  return project.tracks.reduce((end, track) => {
    if (isAudioTrack(track)) {
      return track.clips.reduce((end, clip) => Math.max(end, clip.tick + clip.length), end);
    }
    return track.parts.reduce((end, part) => Math.max(end, part.tick + part.length), end);
  }, 0);
}

export function setTrackLanguage(project: Project, trackId: string, language: string): boolean {
  const track = project.tracks.find((candidate) => candidate.id === trackId);
  if (!track || !isVocalTrack(track)) return false;
  track.language = language;
  return true;
}

export function detectProjectLanguages(project: Project): string[] {
  return project.tracks.map((track) =>
    isVocalTrack(track) ? detectLanguage(track.parts.flatMap((part) => part.notes.map((note) => note.lyric))) : "",
  );
}

export function applyTrackLanguages(project: Project, languages: readonly string[]): void {
  project.tracks.forEach((track, index) => {
    if (!isVocalTrack(track)) return;
    const language = languages[index];
    if (language !== undefined) track.language = language;
  });
}
