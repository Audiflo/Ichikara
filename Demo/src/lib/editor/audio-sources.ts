import { isAudioTrack, type Project } from "@audiflo/ichikara";

/** Distinct clip source keys referenced by a project's audio tracks. */
export function audioSourcesOf(project: Project): string[] {
  const sources = new Set<string>();
  for (const track of project.tracks) {
    if (!isAudioTrack(track)) continue;
    for (const clip of track.clips) sources.add(clip.source);
  }
  return [...sources];
}

function basename(value: string): string {
  return value.split(/[\\/]/).pop() ?? value;
}

export function stripExtension(value: string): string {
  return value.replace(/\.[^.]+$/, "");
}

function sameBytes(left: ArrayBuffer, right: ArrayBuffer): boolean {
  const a = new Uint8Array(left);
  const b = new Uint8Array(right);
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function alternateName(name: string, suffix: number): string {
  const extension = name.slice(stripExtension(name).length);
  return `${stripExtension(name)}-${suffix}${extension}`;
}

/** Browser-owned WAV buffers keyed by the source strings stored in .ichi documents.
 * Bytes stay in host memory and are passed to renderers on demand, never into the project file.
 */
export class AudioSourceRegistry {
  private readonly sources = new Map<string, ArrayBuffer>();

  /** Read a file and return a stable key; identical bytes reuse the existing key. */
  async addFile(file: File): Promise<string> {
    const bytes = await file.arrayBuffer();
    const existing = this.sources.get(file.name);
    if (existing && sameBytes(existing, bytes)) return file.name;
    let key = file.name;
    for (let suffix = 2; this.sources.has(key); suffix++) key = alternateName(file.name, suffix);
    this.sources.set(key, bytes);
    return key;
  }

  /** Attach files to source keys already referenced by a loaded project (relinking by file name). */
  async linkFiles(project: Project, files: File[]): Promise<void> {
    const missing = this.missing(project);
    for (const file of files) {
      const bytes = await file.arrayBuffer();
      const candidates = [
        file.name,
        ...missing.filter((source) => {
          const sourceName = basename(source).toLowerCase();
          const fileName = file.name.toLowerCase();
          return sourceName === fileName || stripExtension(sourceName) === stripExtension(fileName);
        }),
      ];
      for (const key of new Set(candidates)) this.sources.set(key, bytes);
    }
  }

  /** Return the buffer for a source key, or throw when unlinked. */
  resolve(source: string): ArrayBuffer {
    const bytes = this.sources.get(source);
    if (!bytes) throw new Error(`Audio file "${source}" is not loaded. Use "Link WAV files" to attach it.`);
    return bytes;
  }

  /** Currently registered source keys. */
  keys(): string[] {
    return [...this.sources.keys()];
  }

  /** Source keys referenced by the project that have no loaded buffer. */
  missing(project: Project): string[] {
    return audioSourcesOf(project).filter((source) => !this.sources.has(source));
  }

  /** Copy only the buffers needed to render this project, for transfer to a worker. */
  buffersFor(project: Project): Record<string, ArrayBuffer> {
    const result: Record<string, ArrayBuffer> = {};
    for (const source of audioSourcesOf(project)) {
      const bytes = this.sources.get(source);
      if (bytes) result[source] = bytes;
    }
    return result;
  }
}
