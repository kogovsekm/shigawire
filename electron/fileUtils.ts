import fs from "node:fs/promises";
import path from "node:path";

export const EXIFTOOL_METADATA_TIMEOUT_MS = 45000;

const mediaExtensions = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".heic",
  ".heif",
  ".webp",
  ".mp4",
  ".mov",
  ".m4v",
  ".avi",
  ".mkv",
  ".3gp",
]);

/**
 * @description Tells macOS "._" companion files apart. On drives such as exFAT they hold a
 * file's extra attributes and follow it by themselves, so handling them separately fails.
 * @param name Entry name.
 * @returns True for a companion file.
 */
export const isCompanionFile = (name: string): boolean => {
  return name.startsWith("._");
};

/**
 * @description Recognises a review copy's folder, which is not part of the photo library.
 * Only meaningful for folders directly inside the selected folder.
 * @param name Folder name.
 * @returns True for a name that review copies are given.
 */
export const isReviewFolder = (name: string): boolean => {
  return /^-temp-[a-z0-9]{1,6}$/.test(name);
};

export const ignoredOutputMetadataEntries = new Set([
  ".DS_Store",
  ".directory",
  ".fseventsd",
  ".Spotlight-V100",
  ".TemporaryItems",
  ".Trash",
  ".Trash-1000",
  ".Trashes",
  ".apdisk",
  "$RECYCLE.BIN",
  "desktop.ini",
  "ehthumbs.db",
  "System Volume Information",
  "Thumbs.db",
]);

/**
 * @description Checks whether a file path points to a supported media extension.
 * @param filePath File path to inspect.
 * @returns True when extension is supported.
 */
export const isMediaFile = (filePath: string): boolean => {
  const extension = path.extname(filePath).toLowerCase();
  return mediaExtensions.has(extension);
};

/**
 * @description Recursively enumerates files under a root directory.
 * @param rootPath Root path to traverse.
 * @returns Flat array of absolute file paths.
 */
export const collectFilesRecursively = async (
  rootPath: string,
): Promise<Array<string>> => {
  const files: Array<string> = [];
  const queue: Array<string> = [rootPath];

  while (queue.length > 0) {
    const current = queue.pop();
    if (!current) {
      continue;
    }

    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        queue.push(fullPath);
      } else {
        files.push(fullPath);
      }
    }
  }

  return files;
};

/**
 * @description Tests whether a path exists.
 * @param targetPath Path to test.
 * @returns True when path is accessible.
 */
export const fileExists = async (targetPath: string): Promise<boolean> => {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
};

/**
 * @description Tells whether something is at a path, counting a link whose target is missing.
 * @param targetPath Path to test.
 * @returns True when the name is taken.
 */
export const isTaken = async (targetPath: string): Promise<boolean> => {
  return fs.lstat(targetPath).then(
    () => true,
    () => false,
  );
};

/**
 * @description Resolves a non-conflicting output path by appending a random suffix when needed.
 * @param initialPath Preferred output path.
 * @returns Available path that does not currently exist.
 */
export const resolveCollisionPath = async (initialPath: string): Promise<string> => {
  if (!(await isTaken(initialPath))) {
    return initialPath;
  }

  const parsed = path.parse(initialPath);

  for (;;) {
    const randomPart = Math.floor(Math.random() * 1000000).toString();
    const candidate = path.join(
      parsed.dir,
      `${parsed.name}-${randomPart}${parsed.ext}`,
    );
    if (!(await isTaken(candidate))) {
      return candidate;
    }
  }
};

/**
 * @description Pads a date part to two digits.
 * @param value Day, month, hour, minute or second.
 * @returns Two character string.
 */
const padDatePart = (value: number): string => {
  return String(value).padStart(2, "0");
};

/**
 * @description Formats a Date for EXIF tag writes using the exact UTC instant from Takeout metadata.
 * @param value Date to format.
 * @returns EXIF formatted datetime string.
 */
export const toExifDate = (value: Date): string => {
  return `${value.getUTCFullYear()}:${padDatePart(value.getUTCMonth() + 1)}:${padDatePart(value.getUTCDate())} ${padDatePart(value.getUTCHours())}:${padDatePart(value.getUTCMinutes())}:${padDatePart(value.getUTCSeconds())}`;
};

/**
 * @description Formats a Date for ISO-style metadata namespaces.
 * @param value Date to format.
 * @returns ISO 8601 timestamp string.
 */
export const toIsoDate = (value: Date): string => {
  return value.toISOString();
};

/**
 * @description Normalizes unknown errors to user-safe log strings.
 * @param error Unknown thrown value.
 * @returns Human-readable message.
 */
export const normalizeError = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message;
  }

  return "Unknown error";
};


/**
 * @description Checks whether a path lies below a parent directory.
 * @param childPath Path to test.
 * @param parentPath Directory expected to contain it.
 * @returns True when the child is inside the parent.
 */
export const isPathInside = (childPath: string, parentPath: string): boolean => {
  return childPath.startsWith(parentPath + path.sep);
};
