import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearHnsepCaches } from "../../src/export/hnsep-cache";

describe("clearHnsepCaches", () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ichikara-hnsep-"));
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("removes stale hnsep caches while preserving voicebank files", () => {
    writeFileSync(join(directory, "__a_hnsep"), "stale harmonic tensor");
    writeFileSync(join(directory, "a_na_hnsep"), "stale harmonic tensor");
    writeFileSync(join(directory, "__a.wav"), "audio");
    writeFileSync(join(directory, "oto.ini"), "__a.wav=- a,0,0,-1000,0,0\n");
    writeFileSync(join(directory, "character.yaml"), "singer_type: classic\n");

    expect(clearHnsepCaches(directory)).toBe(2);
    expect(existsSync(join(directory, "__a_hnsep"))).toBe(false);
    expect(existsSync(join(directory, "a_na_hnsep"))).toBe(false);
    expect(existsSync(join(directory, "__a.wav"))).toBe(true);
    expect(existsSync(join(directory, "oto.ini"))).toBe(true);
    expect(existsSync(join(directory, "character.yaml"))).toBe(true);
  });

  it("returns zero for a directory without caches", () => {
    writeFileSync(join(directory, "__a.wav"), "audio");
    expect(clearHnsepCaches(directory)).toBe(0);
  });
});
