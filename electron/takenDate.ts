/**
 * Reads when each photo or video was taken. Nothing here changes a file.
 */
import path from "node:path";
import { ExifTool } from "exiftool-vendored";

import { EXIFTOOL_METADATA_TIMEOUT_MS } from "./fileUtils.js";
import type { ScannedFile } from "./organisePlan.js";

/* Most trustworthy first; videos rarely carry DateTimeOriginal. */
const TAKEN_DATE_TAGS = [
  "DateTimeOriginal",
  "CreationDate",
  "CreateDate",
  "MediaCreateDate",
] as const;
const READS_AT_ONCE = 8;
/* Cameras with an unset clock write zeros or similar nonsense. */
const EARLIEST_YEAR = 1826;

/**
 * @description Picks the capture time out of a file's tags.
 * @param tags Tags as read by ExifTool, not yet trusted.
 * @returns Time in milliseconds, or null when no tag holds a usable date.
 */
const pickTakenMs = (tags: Record<string, unknown>): number | null => {
  for (const tagName of TAKEN_DATE_TAGS) {
    const value = tags[tagName] as { toDate?: () => Date } | null | undefined;
    const date = value?.toDate?.();
    if (date && date.getFullYear() >= EARLIEST_YEAR) {
      return date.getTime();
    }
  }
  return null;
};

/**
 * @description Adds the capture time to every media file that has one.
 * @param rootPath Folder the files were scanned from.
 * @param files Scanned files.
 * @returns The files, with takenMs set where the metadata provides it.
 */
export const addTakenDates = async (
  rootPath: string,
  files: Array<ScannedFile>,
): Promise<Array<ScannedFile>> => {
  const client = new ExifTool({
    taskTimeoutMillis: EXIFTOOL_METADATA_TIMEOUT_MS,
  });

  /**
   * @description Reads one file; an unreadable one counts as having no date.
   * @param file Scanned file.
   * @returns The file, dated when possible.
   */
  const addDate = async (file: ScannedFile): Promise<ScannedFile> => {
    if (!file.isMedia) {
      return file;
    }
    const takenMs = await client
      .read(path.join(rootPath, file.relativePath))
      .then((tags) => pickTakenMs(tags as Record<string, unknown>))
      .catch(() => null);
    return takenMs === null ? file : { ...file, takenMs };
  };

  try {
    const dated: Array<ScannedFile> = [];
    for (let start = 0; start < files.length; start += READS_AT_ONCE) {
      const batch = files.slice(start, start + READS_AT_ONCE);
      dated.push(...(await Promise.all(batch.map(addDate))));
    }
    return dated;
  } finally {
    await client.end(false).catch(() => {
      return;
    });
  }
};
