/**
 * Organise runs: scans a folder, previews a recipe and carries it out.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { ExifTool } from "exiftool-vendored";

import {
  EXIFTOOL_METADATA_TIMEOUT_MS,
  ignoredOutputMetadataEntries,
  isCompanionFile,
  isReviewFolder,
  isMediaFile,
  isPathInside,
  normalizeError,
  resolveCollisionPath,
  toExifDate,
} from "./fileUtils.js";
import { buildOrganisePlan, summariseFolders } from "./organisePlan.js";
import type { OrganisePlan, ScannedFile } from "./organisePlan.js";
import { addContentHashes } from "./contentHash.js";
import { copyContents, copyForReview } from "./reviewCopy.js";
import { addTakenDates } from "./takenDate.js";
import type {
  DateStep,
  OrganisePreview,
  OrganiseRecipe,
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
  reviewCopyCount: number;
};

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
 * @description Makes sure a new folder can receive a copy without overwriting anything.
 * @param params Inputs.
 * @param params.targetPath Folder being organised.
 * @param params.outputPath Chosen new folder.
 * @returns Promise that resolves for a usable folder.
 * @throws When it is missing, not empty, or is or lies inside the folder being organised.
 */
const assertOutputFolder = async ({
  targetPath,
  outputPath,
}: {
  targetPath: string;
  outputPath: string;
}): Promise<void> => {
  await assertDirectory(outputPath);
  const source = await fs.stat(targetPath);

  /* Compared by identity, as one folder can be spelled in several ways. */
  let current = await fs.realpath(outputPath);
  for (;;) {
    const stats = await fs.stat(current);
    if (stats.dev === source.dev && stats.ino === source.ino) {
      throw new Error(
        "The new folder cannot be inside the folder being organised.",
      );
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }

  const entries = await fs.readdir(outputPath);
  const isOccupied = entries.some(
    (name) => !ignoredOutputMetadataEntries.has(name) && !isCompanionFile(name),
  );
  if (isOccupied) {
    throw new Error("The new folder must be empty, so nothing is overwritten.");
  }
};

/**
 * @description Makes sure a copy will fit before any of it is written.
 * @param folderPath Folder that will receive the copy.
 * @param files Files to be copied.
 * @returns Promise that resolves when there is room.
 * @throws When the disk has less free space than the files need.
 */
const assertFreeSpace = async (
  folderPath: string,
  files: Array<ScannedFile>,
): Promise<void> => {
  const needed = files.reduce((total, file) => total + file.size, 0);
  const { bavail, bsize } = await fs.statfs(folderPath);
  if (bavail * bsize < needed) {
    const toSize = (bytes: number): string =>
      bytes >= 1e9
        ? `${(bytes / 1e9).toFixed(1)} GB`
        : `${(bytes / 1e6).toFixed(1)} MB`;
    throw new Error(
      `Not enough disk space: the copy needs ${toSize(needed)} and ${toSize(bavail * bsize)} is free.`,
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
  let reviewCopyCount = 0;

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

      /* An unapplied review copy would otherwise be organised as if it were photos. */
      if (relativeDir === "" && entry.isDirectory() && isReviewFolder(entry.name)) {
        reviewCopyCount += 1;
        continue;
      }

      /* Left to follow its file; a stray one still keeps its folder. */
      if (isCompanionFile(entry.name)) {
        hasContent = true;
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
        isLink: entry.isSymbolicLink(),
      });
      hasContent = true;
    }

    if (!hasContent && relativeDir !== "") {
      emptyFolderCount += 1;
    }
    return hasContent;
  };

  await walk("");
  return { files, emptyFolderCount, reviewCopyCount };
};

/**
 * @description Scans a folder, reading dates and contents only when the recipe needs them.
 * @param rootPath Folder to scan.
 * @param recipe Chosen steps.
 * @returns The scan.
 */
const scanForRecipe = async (
  rootPath: string,
  recipe: OrganiseRecipe,
): Promise<Scan> => {
  const scan = await scanFolder(rootPath);
  let { files } = scan;
  if (recipe.dates === "taken") {
    files = await addTakenDates(rootPath, files);
  }
  if (recipe.moveDuplicates) {
    files = await addContentHashes(rootPath, files);
  }
  return { ...scan, files };
};

/**
 * @description Removes folders that hold nothing but system files.
 * @param dirPath Folder to clean. It is kept itself.
 * @param isRoot Whether this is the selected folder, whose review copies are left alone.
 * @returns Number of folders removed.
 */
const removeEmptyFolders = async (
  dirPath: string,
  isRoot = true,
): Promise<number> => {
  let removed = 0;
  const entries = await fs.readdir(dirPath, { withFileTypes: true });

  for (const entry of entries) {
    if (
      !entry.isDirectory() ||
      ignoredOutputMetadataEntries.has(entry.name) ||
      (isRoot && isReviewFolder(entry.name))
    ) {
      continue;
    }

    const subPath = path.join(dirPath, entry.name);
    removed += await removeEmptyFolders(subPath, false);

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
    const wasRemoved = await fs
      .rmdir(subPath)
      /* On exFAT, macOS lists accented names in a spelling it then fails to find. */
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") {
          throw error;
        }
        return fs.rmdir(subPath.normalize("NFC"));
      })
      .then(
        () => true,
        () => false,
      );
    removed += wasRemoved ? 1 : 0;
  }

  return removed;
};

/**
 * @description Sets a file's creation date, which only macOS and Windows allow.
 * @param params Inputs.
 * @param params.filePath File to change.
 * @param params.target Date to write.
 * @param params.exiftoolClient Shared ExifTool instance.
 * @returns Promise that resolves once written.
 */
const writeCreatedDate = async ({
  filePath,
  target,
  exiftoolClient,
}: {
  filePath: string;
  target: Date;
  exiftoolClient: ExifToolClient;
}): Promise<void> => {
  await exiftoolClient.write(
    filePath,
    /*
     * A Date object cannot be encoded, and a time without an offset is read as local.
     * FileCreateDate is also absent from the vendored WriteTags type, hence the cast.
     */
    { FileCreateDate: `${toExifDate(target)}+00:00` } as Parameters<
      typeof exiftoolClient.write
    >[1],
    ["-overwrite_original"],
  );
};

/**
 * @description Sets one file's file system dates. Its contents, including the date taken
 * in its metadata, are never rewritten.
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
  const newModified = dates === "modifiedToCreated" ? mtime : target;
  /* Linux cannot set a creation date, which must not stop the modified date there. */
  const changesCreated =
    dates === "modifiedToCreated" ||
    (dates === "earliest" && target.getTime() !== createdMs) ||
    (dates === "taken" && process.platform !== "linux");

  try {
    if (changesCreated) {
      await writeCreatedDate({ filePath, target, exiftoolClient });
    }
    await fs.utimes(filePath, atime, newModified);
  } catch (error: unknown) {
    await fs.utimes(filePath, atime, mtime).catch(() => {
      return;
    });
    throw error;
  }
};

/**
 * @description Points links at the new homes of the files they referred to.
 * @param params Inputs.
 * @param params.workPath Folder that was changed.
 * @param params.targetPath Folder that was selected.
 * @param params.finalRoot Where the result will live once any copy is applied.
 * @param params.links Relative paths of the links, which have not moved.
 * @param params.locations Original to new relative path of every file.
 * @returns Links that could not be updated.
 */
const repointLinks = async ({
  workPath,
  targetPath,
  finalRoot,
  links,
  locations,
}: {
  workPath: string;
  targetPath: string;
  finalRoot: string;
  links: Array<string>;
  locations: Map<string, string>;
}): Promise<Array<ProblemFile>> => {
  const problems: Array<ProblemFile> = [];
  const roots = [path.resolve(targetPath), await fs.realpath(targetPath)];

  for (const link of links) {
    const linkPath = path.join(workPath, link);
    try {
      const raw = await fs.readlink(linkPath);
      const pointedAt = path.resolve(roots[0] ?? "", path.dirname(link), raw);
      const moved = roots
        .map((root) =>
          path.relative(root, pointedAt).split(path.sep).join("/"),
        )
        .find((relativePath) => locations.has(relativePath));
      const destination = moved ? locations.get(moved) : undefined;
      /* An absolute link into a new folder's source must follow even when nothing moved. */
      const stillPointsRight =
        destination === moved &&
        (!path.isAbsolute(raw) || finalRoot === targetPath);
      if (!destination || stillPointsRight) {
        continue;
      }

      const nextTarget = path.isAbsolute(raw)
        ? path.join(path.resolve(finalRoot), destination)
        : path.relative(path.dirname(link), destination);
      /* Made beside the old link and swapped in, so a failure leaves the old one. */
      const nextPath = await resolveCollisionPath(`${linkPath}.new`);
      await fs.symlink(nextTarget, nextPath);
      await fs.rename(nextPath, linkPath);
    } catch (error: unknown) {
      problems.push({
        filePath: linkPath,
        message: `Failed to update the link ${path.basename(link)}: ${normalizeError(error)}`,
      });
    }
  }

  return problems;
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
 * @param params.isDateArranged Whether folders or names depend on the file dates.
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
  const scan = await scanForRecipe(request.targetPath, request.recipe);
  return buildOrganisePlan({ ...scan, recipe: request.recipe }).preview;
};

/**
 * @description Carries out a recipe in place, on a review copy or on a copy in a new folder.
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
  const { targetPath, recipe, outputPath } = request;
  await assertDirectory(targetPath);
  if (outputPath) {
    await assertOutputFolder({ targetPath, outputPath });
  }

  onProgress({
    processed: 0,
    total: 0,
    currentFile: null,
    level: "info",
    message: "Scanning files…",
  });

  /* Planned from the original, so a review copy still knows the real creation dates. */
  const scan = await scanForRecipe(targetPath, recipe);
  const plan = buildOrganisePlan({ ...scan, recipe });
  let workPath = outputPath ?? targetPath;

  if (outputPath || recipe.reviewCopy) {
    await assertFreeSpace(workPath, scan.files);
    onProgress({
      processed: 0,
      total: 0,
      currentFile: null,
      level: "info",
      message: "Copying files…",
    });
  }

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
    } else if (outputPath) {
      await copyContents({
        sourcePath: targetPath,
        destinationPath: outputPath,
      });
    }

    const result = await executePlan({
      workPath,
      plan,
      scan,
      dates: recipe.dates,
      isDateArranged:
        recipe.arrange === "yearMonth" ||
        recipe.arrange === "year" ||
        Boolean(recipe.renameByDate),
      onProgress,
    });
    result.problemFiles.push(
      ...(await repointLinks({
        workPath,
        targetPath,
        finalRoot: outputPath ?? targetPath,
        links: scan.files
          .filter((file) => file.isLink)
          .map((file) => file.relativePath),
        locations: result.locations,
      })),
    );
    const removedFoldersCount = recipe.removeEmptyFolders
      ? await removeEmptyFolders(workPath)
      : 0;

    const actualFiles = scan.files
      .filter(
        (file) =>
          !file.isLink && !file.relativePath.toLowerCase().endsWith(".json"),
      )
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
        ...(outputPath ? { outputPath } : {}),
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
    /* Nothing is deleted from a folder the user chose. */
    if (outputPath) {
      throw new Error(
        `${normalizeError(error)} Your original folder is unchanged. The new folder is incomplete; empty it before trying again.`,
        { cause: error },
      );
    }
    throw error;
  }
};
