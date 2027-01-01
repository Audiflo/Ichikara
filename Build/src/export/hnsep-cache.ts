import { readdirSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";

const HNSEP_CACHE_SUFFIX = "_hnsep";

export function clearHnsepCaches(directory: string): number {
  let removed = 0;
  for (const name of readdirSync(directory)) {
    if (name.endsWith(HNSEP_CACHE_SUFFIX)) {
      unlinkSync(resolve(directory, name));
      removed++;
    }
  }
  return removed;
}
