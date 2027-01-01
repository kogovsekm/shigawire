/**
 * Fingerprints file contents so that exact copies can be found. Nothing here changes a file.
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";

import type { ScannedFile } from "./organisePlan.js";

/**
 * @description Hashes one file without loading it into memory.
 * @param filePath File to read.
 * @returns SHA-256 of the contents.
 */
const hashFile = async (filePath: string): Promise<string> => {
  const hash = createHash("sha256");
  await pipeline(createReadStream(filePath), hash);
  return hash.digest("hex");
};

/**
 * @description Adds a content hash to every media file that could have an exact copy.
 * @param rootPath Folder the files were scanned from.
 * @param files Scanned files.
 * @returns The files, with contentHash set where another one has the same size.
 */
export const addContentHashes = async (
  rootPath: string,
  files: Array<ScannedFile>,
): Promise<Array<ScannedFile>> => {
  const bySize = Map.groupBy(
    files.filter((file) => file.isMedia && file.size > 0),
    (file) => file.size,
  );
  const hashed: Array<ScannedFile> = [];

  /* One at a time: parallel reads slow down spinning and external drives. */
  for (const file of files) {
    const sameSize = file.isMedia ? bySize.get(file.size) : undefined;
    if (!sameSize || sameSize.length < 2) {
      hashed.push(file);
      continue;
    }

    /* An unreadable file is never treated as a duplicate. */
    const contentHash = await hashFile(
      path.join(rootPath, file.relativePath),
    ).catch(() => undefined);
    hashed.push(contentHash ? { ...file, contentHash } : file);
  }

  return hashed;
};
