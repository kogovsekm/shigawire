/**
 * Organise runs: scans a folder, previews a recipe and carries it out.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { ExifTool } from "exiftool-vendored";

import {
  EXIFTOOL_METADATA_TIMEOUT_MS,
  ignoredOutputMetadataEntries,
  isMediaFile,
  isPathInside,
  normalizeError,
  resolveCollisionPath,
  toExifDate,
  toIsoDate,
} from "./fileUtils.js";
import { buildOrganisePlan, summariseFolders } from "./organisePlan.js";
import type { OrganisePlan, ScannedFile } from "./organisePlan.js";
import { copyForReview } from "./reviewCopy.js";
import type {
  DateStep,
  OrganisePreview,
  OrganiseRequest,
  PostProcessSummary,
  ProblemFile,
  ProgressUpdate,
  TimestampSyncReport,
} from "./types.js";

type ExifToolClient = InstanceType<typeof ExifTool>;

type Scan = {
  files: Array<ScannedFile>;
  emptyFolderCount: number;
};

const EMBEDDED_DATE_TAGS = [
  "DateTimeOriginal",
  "CreateDate",
  "ModifyDate",
  "MediaCreateDate",
  "TrackCreateDate",
  "TrackModifyDate",
  "XMP:DateTimeOriginal",
  "XMP:CreateDate",
  "XMP:ModifyDate",
] as const;

/**
 * @description Makes sure the selected path is a folder.
 * @param targetPath Path to check.
 * @returns Promise that resolves for a folder.
 * @throws When the path is missing or not a folder.
 */
const assertDirectory = async (targetPath: string): Promise<void> => {
  const stats = await fs.stat(targetPath).catch(() => null);
  if (!stats?.isDirectory()) {
    throw new Error(
      "Incorrect folder selected. Please choose a valid directory.",
    );
  }
};

/**
 * @description Reads every file that organising may consider, leaving system entries out.
 * @param rootPath Folder to scan.
 * @returns Files with sizes and dates, and the number of folders that hold nothing.
 */
const scanFolder = async (rootPath: string): Promise<Scan> => {
  const files: Array<ScannedFile> = [];
  let emptyFolderCount = 0;

  /**
   * @description Scans one directory and everything below it.
   * @param relativeDir Directory relative to the root, using "/".
   * @returns True when the directory holds anything worth keeping.
   */
  const walk = async (relativeDir: string): Promise<boolean> => {
    const entries = await fs.readdir(path.join(rootPath, relativeDir), {
      withFileTypes: true,
    });
    let hasContent = false;

    for (const entry of entries) {
      if (ignoredOutputMetadataEntries.has(entry.name)) {
        /* A system folder is never entered, and never counts as removable. */
        hasContent ||= entry.isDirectory();
        continue;
      }

      const relativePath = path.posix.join(relativeDir, entry.name);
      if (entry.isDirectory()) {
        const childHasContent = await walk(relativePath);
        hasContent ||= childHasContent;
        continue;
      }

      const stats = await fs.lstat(path.join(rootPath, relativePath));
      files.push({
        relativePath,
        size: stats.size,
        modifiedMs: stats.mtime.getTime(),
        createdMs: stats.birthtime.getTime(),
        isMedia: entry.isFile() && isMediaFile(entry.name),
      });
      hasContent = true;
    }

    if (!hasContent && relativeDir !== "") {
      emptyFolderCount += 1;
    }
    return hasContent;
  };

  await walk("");
  return { files, emptyFolderCount };
};

/**
 * @description Removes folders that hold nothing but system files.
 * @param dirPath Folder to clean. It is kept itself.
 * @returns Number of folders removed.
 */
const removeEmptyFolders = async (dirPath: string): Promise<number> => {
  let removed = 0;
  const entries = await fs.readdir(dirPath, { withFileTypes: true });

  for (const entry of entries) {
    if (!entry.isDirectory() || ignoredOutputMetadataEntries.has(entry.name)) {
      continue;
    }

    const subPath = path.join(dirPath, entry.name);
    removed += await removeEmptyFolders(subPath);

    const remaining = await fs.readdir(subPath, { withFileTypes: true });
    const isRemovable = remaining.every(
      (item) =>
        !item.isDirectory() && ignoredOutputMetadataEntries.has(item.name),
    );
    if (!isRemovable) {
      continue;
    }

    for (const item of remaining) {
      await fs.rm(path.join(subPath, item.name), { force: true });
    }
    /* Never recursive: a file that has just arrived must keep its folder. */
    const wasRemoved = await fs.rmdir(subPath).then(
      () => true,
      () => false,
    );
    removed += wasRemoved ? 1 : 0;
  }

  return removed;
};

/**
 * @description Sets one file's dates, both in the file system and in its embedded tags.
 * @param params Inputs.
 * @param params.filePath File to change.
 * @param params.target Date to write.
 * @param params.dates Date step being applied.
 * @param params.createdMs Creation time of the original file, which a copy does not keep.
 * @param params.exiftoolClient Shared ExifTool instance.
 * @returns Promise that resolves once written.
 * @throws When writing fails; the modified date is restored first.
 */
const writeDates = async ({
  filePath,
  target,
  dates,
  createdMs,
  exiftoolClient,
}: {
  filePath: string;
  target: Date;
  dates: Exclude<DateStep, "keep">;
  createdMs: number;
  exiftoolClient: ExifToolClient;
}): Promise<void> => {
  const { atime, mtime } = await fs.stat(filePath);

  try {
    const changesModified = target.getTime() !== mtime.getTime();
    if (
      dates === "createdToModified" ||
      (dates === "earliest" && changesModified)
    ) {
      await fs.utimes(filePath, atime, target);
    }

    if (
      dates === "modifiedToCreated" ||
      (dates === "earliest" && target.getTime() !== createdMs)
    ) {
      await exiftoolClient.write(
        filePath,
        // FileCreateDate is a valid exiftool tag but absent from the vendored
        // WriteTags type definition — cast to bypass the type restriction.
        { FileCreateDate: target } as Parameters<
          typeof exiftoolClient.write
        >[1],
        ["-overwrite_original"],
      );
    }

    const tags = (await exiftoolClient.read(filePath)) as Record<
      string,
      unknown
    >;
    const targetSeconds = Math.floor(target.getTime() / 1000);
    const exifWrites: Record<string, string> = {};

    for (const tagName of EMBEDDED_DATE_TAGS) {
      const rawValue = tags[tagName];
      if (rawValue == null) {
        continue;
      }
      /* Unparseable dates arrive as raw values and are rewritten to be safe. */
      const parsed = (rawValue as { toDate?: () => Date }).toDate?.();
      if (parsed && Math.floor(parsed.getTime() / 1000) === targetSeconds) {
        continue;
      }
      exifWrites[tagName] = tagName.startsWith("XMP")
        ? toIsoDate(target)
        : toExifDate(target);
    }

    if (Object.keys(exifWrites).length > 0) {
      await exiftoolClient.write(filePath, exifWrites, ["-overwrite_original"]);
    }

    /* ExifTool rewrites the file, which moves the modified date again. */
    await fs.utimes(filePath, atime, target);
  } catch (error: unknown) {
    await fs.utimes(filePath, atime, mtime).catch(() => {
      return;
    });
    throw error;
  }
};

/**
 * @description Finds a link among the folders a destination passes through, which could
 * lead outside the folder being organised.
 * @param rootPath Folder being organised.
 * @param relativeDir Destination directory relative to it, using "/".
 * @returns The linked folder's relative path, or null when there is none.
 */
const findLinkedFolder = async (
  rootPath: string,
  relativeDir: string,
): Promise<string | null> => {
  let current = "";

  for (const segment of relativeDir.split("/")) {
    current = path.posix.join(current, segment);
    const stats = await fs.lstat(path.join(rootPath, current)).catch(() => null);
    if (stats?.isSymbolicLink()) {
      return current;
    }
  }

  return null;
};

/**
 * @description Applies a plan to a folder: dates first, then moves.
 * @param params Inputs.
 * @param params.workPath Folder to change.
 * @param params.plan Planned changes.
 * @param params.scan Scan the plan was made from.
 * @param params.dates Date step being applied.
 * @param params.isDateArranged Whether files are sorted into folders by date.
 * @param params.onProgress Progress callback.
 * @returns Actual file locations, counts and problems.
 */
const executePlan = async ({
  workPath,
  plan,
  scan,
  dates,
  isDateArranged,
  onProgress,
}: {
  workPath: string;
  plan: OrganisePlan;
  scan: Scan;
  dates: DateStep;
  isDateArranged: boolean;
  onProgress: (update: ProgressUpdate) => void;
}): Promise<{
  locations: Map<string, string>;
  movedFilesCount: number;
  datedFilesCount: number;
  problemFiles: Array<ProblemFile>;
}> => {
  const problemFiles: Array<ProblemFile> = plan.skipped.map((item) => ({
    filePath: path.join(workPath, item.filePath),
    message: item.message,
  }));
  const scanned = new Map(scan.files.map((file) => [file.relativePath, file]));
  const locations = new Map(
    scan.files.map((file) => [file.relativePath, file.relativePath]),
  );
  const total = plan.dateChanges.length + plan.moves.length;
  let processed = 0;
  let movedFilesCount = 0;
  let datedFilesCount = 0;
  const undated = new Set<string>();

  /**
   * @description Reports the file about to be worked on.
   * @param relativePath File path relative to the folder.
   * @param message Log line.
   * @returns Nothing.
   */
  const report = (relativePath: string, message: string): void => {
    onProgress({
      processed,
      total,
      currentFile: path.posix.basename(relativePath),
      level: "info",
      message,
    });
  };

  /**
   * @description Records a file that could not be handled and keeps going.
   * @param filePath Affected file.
   * @param message What went wrong.
   * @returns Nothing.
   */
  const fail = (filePath: string, message: string): void => {
    problemFiles.push({ filePath, message });
  };

  if (dates !== "keep" && plan.dateChanges.length > 0) {
    const exiftoolClient = new ExifTool({
      taskTimeoutMillis: EXIFTOOL_METADATA_TIMEOUT_MS,
    });
    try {
      for (const { relativePath, targetMs } of plan.dateChanges) {
        const filePath = path.join(workPath, relativePath);
        report(relativePath, `Setting dates: ${relativePath}`);
        try {
          await writeDates({
            filePath,
            target: new Date(targetMs),
            dates,
            createdMs: scanned.get(relativePath)?.createdMs ?? 0,
            exiftoolClient,
          });
          datedFilesCount += 1;
        } catch (error: unknown) {
          undated.add(relativePath);
          fail(
            filePath,
            `Failed to sync timestamps for ${path.basename(filePath)}: ${normalizeError(error)}`,
          );
        }
        processed += 1;
      }
    } finally {
      await exiftoolClient.end(false).catch(() => {
        return;
      });
    }
  }

  for (const { from, to } of plan.moves) {
    /* Its planned folder was chosen for a date the file never received. */
    if (isDateArranged && undated.has(from)) {
      processed += 1;
      continue;
    }

    const sourcePath = path.join(workPath, from);
    report(from, `Moving ${from} → ${to}`);
    try {
      const linkedFolder = await findLinkedFolder(
        workPath,
        path.posix.dirname(to),
      );
      if (linkedFolder) {
        throw new Error(`"${linkedFolder}" is a link, so nothing is moved into it.`);
      }
      const wantedPath = path.join(workPath, to);
      await fs.mkdir(path.dirname(wantedPath), { recursive: true });
      const destinationPath = await resolveCollisionPath(wantedPath);
      const { atime, mtime } = await fs.stat(sourcePath);
      await fs.rename(sourcePath, destinationPath);
      await fs.utimes(destinationPath, atime, mtime);
      locations.set(
        from,
        path.relative(workPath, destinationPath).split(path.sep).join("/"),
      );
      movedFilesCount += 1;
    } catch (error: unknown) {
      fail(
        sourcePath,
        `Failed to move ${path.basename(sourcePath)}: ${normalizeError(error)}`,
      );
    }
    processed += 1;
  }

  onProgress({
    processed: total,
    total,
    currentFile: null,
    level: "info",
    message: "Organisation complete",
  });

  return { locations, movedFilesCount, datedFilesCount, problemFiles };
};

/**
 * @description Scans a folder and describes what a recipe would do, changing nothing.
 * @param request Validated organise request.
 * @returns Preview figures.
 * @throws When the folder is invalid or cannot be read.
 */
export const previewOrganise = async (
  request: OrganiseRequest,
): Promise<OrganisePreview> => {
  await assertDirectory(request.targetPath);
  const scan = await scanFolder(request.targetPath);
  return buildOrganisePlan({ ...scan, recipe: request.recipe }).preview;
};

/**
 * @description Carries out a recipe, in place or on a review copy.
 * @param request Validated organise request.
 * @param onProgress Progress callback.
 * @returns Summary of what actually happened.
 * @throws When the folder is invalid or the run cannot proceed; a review copy is removed.
 */
export const postProcessFolder = async (
  request: OrganiseRequest,
  onProgress: (update: ProgressUpdate) => void,
): Promise<PostProcessSummary> => {
  const startedAt = Date.now();
  const { targetPath, recipe } = request;
  await assertDirectory(targetPath);

  onProgress({
    processed: 0,
    total: 0,
    currentFile: null,
    level: "info",
    message: "Scanning files…",
  });

  /* Planned from the original, so a review copy still knows the real creation dates. */
  const scan = await scanFolder(targetPath);
  const plan = buildOrganisePlan({ ...scan, recipe });
  let workPath = targetPath;

  if (recipe.reviewCopy) {
    workPath = path.join(
      targetPath,
      `-temp-${Math.random().toString(36).substring(2, 8)}`,
    );
    await fs.mkdir(workPath);
  }

  try {
    if (recipe.reviewCopy) {
      await copyForReview(targetPath, workPath);
    }

    const result = await executePlan({
      workPath,
      plan,
      scan,
      dates: recipe.dates,
      isDateArranged:
        recipe.arrange === "yearMonth" || recipe.arrange === "year",
      onProgress,
    });
    const removedFoldersCount = recipe.removeEmptyFolders
      ? await removeEmptyFolders(workPath)
      : 0;

    const actualFiles = scan.files
      .filter((file) => !file.relativePath.toLowerCase().endsWith(".json"))
      .map((file) => ({
        to: result.locations.get(file.relativePath) ?? file.relativePath,
        size: file.size,
      }));
    const timestampSyncReport: TimestampSyncReport = {
      processedCount: plan.dateChanges.length + plan.skipped.length,
      successCount: result.datedFilesCount,
    };

    return {
      warnings: result.problemFiles.map((item) => item.message),
      durationMs: Date.now() - startedAt,
      report: {
        targetPath,
        movedFilesCount: result.movedFilesCount,
        removedFoldersCount,
        problemFiles: result.problemFiles,
        ...(recipe.reviewCopy ? { tempFolderPath: workPath } : {}),
        ...(recipe.split.kind !== "none"
          ? { resultFolders: summariseFolders(actualFiles) }
          : {}),
        ...(recipe.dates !== "keep" ? { timestampSyncReport } : {}),
      },
    };
  } catch (error: unknown) {
    if (recipe.reviewCopy && isPathInside(workPath, targetPath)) {
      await fs.rm(workPath, { recursive: true, force: true }).catch(() => {
        return;
      });
    }
    throw error;
  }
};
