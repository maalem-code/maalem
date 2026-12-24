import { existsSync } from "node:fs";
import { statfs } from "node:fs/promises";
import path from "node:path";

/** Copies that would leave less than this on the disk are refused. */
export const MIN_FREE = 1024 ** 3;

/** Bytes free where `dir` is, or will be. */
export async function freeBytes(dir: string): Promise<number> {
  while (!existsSync(dir)) dir = path.dirname(dir);
  const s = await statfs(dir);
  return s.bavail * s.bsize;
}
