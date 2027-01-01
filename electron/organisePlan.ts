/**
 * Planning for organise runs. Nothing here touches the file system.
 * Relative paths always use "/" as the separator.
 */
import path from "node:path";

import type {
  ArrangeStep,
  DateStep,
  OrganisePreview,
  OrganiseRecipe,
  OrganiseRequest,
  ProblemFile,
  ResultFolder,
  SplitCorrection,
  SplitStep,
} from "./types.js";

export type ScannedFile = {
  relativePath: string;
  size: number;
  modifiedMs: number;
  createdMs: number;
  isMedia: boolean;
  /** Links stay where they are. */
  isLink?: boolean;
  /** Capture time from the metadata, read only when a step needs it. */
  takenMs?: number;
  /** Set only for files that could have an exact copy. */
  contentHash?: string;
};

export type OrganisePlan = {
  dateChanges: Array<{ relativePath: string; targetMs: number }>;
  moves: Array<{ from: string; to: string }>;
  preview: OrganisePreview;
  skipped: Array<ProblemFile>;
};

type PlacedFile = {
  from: string;
  to: string;
  size: number;
  dateMs: number;
};

const DATE_STEPS: ReadonlyArray<DateStep> = [
  "keep",
  "modifiedToCreated",
  "createdToModified",
  "earliest",
  "taken",
];
const ARRANGE_STEPS: ReadonlyArray<ArrangeStep> = [
  "keep",
  "yearMonth",
  "year",
  "mergeMonths",
  "flattenAll",
];
const MONTH_FOLDER_PATH = /^(\d{4})\/\d{2}\//;
const PADDED_FROM = 10;
const VIDEOS_FOLDER = "Videos";
const SCREENSHOTS_FOLDER = "Screenshots";
const DUPLICATES_FOLDER = "Duplicates";
const VIDEO_NAME = /\.(mp4|mov|m4v|avi|mkv|3gp)$/i;
/* Screen recordings are videos, so only still captures are matched here. */
const SCREENSHOT_NAME = /screen[ _-]?shot/i;

/**
 * @description Narrows an unknown value to a plain object.
 * @param value Candidate value.
 * @returns True for non-null objects.
 */
const isObject = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null;
};

/**
 * @description Checks a user supplied split number.
 * @param value Candidate value.
 * @returns True for safe integers of 1 or more.
 */
const isPositiveInteger = (value: unknown): value is number => {
  return Number.isSafeInteger(value) && (value as number) >= 1;
};

/**
 * @description Validates the split step of an untrusted request.
 * @param value Candidate value.
 * @returns The split step, or null when it is not acceptable.
 */
const parseSplit = (value: unknown): SplitStep | null => {
  if (!isObject(value)) {
    return null;
  }

  const { kind, scope, folders, filesPerFolder } = value;
  if (kind === "none") {
    return { kind };
  }
  if (scope !== "perFolder" && scope !== "together") {
    return null;
  }
  if ((kind === "bySize" || kind === "byCount") && isPositiveInteger(folders)) {
    return { kind, folders, scope };
  }
  if (kind === "maxFiles" && isPositiveInteger(filesPerFolder)) {
    return { kind, filesPerFolder, scope };
  }
  return null;
};

/**
 * @description Validates an organise request received from the renderer.
 * @param value Untrusted payload.
 * @returns A clean request, or null when anything is unknown or contradictory.
 */
export const parseOrganiseRequest = (
  value: unknown,
): OrganiseRequest | null => {
  if (!isObject(value) || !isObject(value.recipe)) {
    return null;
  }

  const { targetPath, recipe, outputPath } = value;
  if (typeof targetPath !== "string" || targetPath.trim().length === 0) {
    return null;
  }

  const dates = DATE_STEPS.find((step) => step === recipe.dates);
  const arrange = ARRANGE_STEPS.find((step) => step === recipe.arrange);
  const split = parseSplit(recipe.split);
  const {
    removeEmptyFolders,
    reviewCopy,
    renameByDate = false,
    separateTypes = false,
    moveDuplicates = false,
  } = recipe;
  if (
    !dates ||
    !arrange ||
    !split ||
    typeof removeEmptyFolders !== "boolean" ||
    typeof reviewCopy !== "boolean" ||
    typeof renameByDate !== "boolean" ||
    typeof separateTypes !== "boolean" ||
    typeof moveDuplicates !== "boolean"
  ) {
    return null;
  }

  /* Pooling everything would undo a year or month arrangement. */
  const keepsArrangement = arrange === "keep" || arrange === "flattenAll";
  if (split.kind !== "none" && split.scope === "together" && !keepsArrangement) {
    return null;
  }

  const request: OrganiseRequest = {
    targetPath,
    recipe: {
      dates,
      arrange,
      split,
      removeEmptyFolders,
      reviewCopy,
      renameByDate,
      separateTypes,
      moveDuplicates,
    },
  };
  if (outputPath === undefined) {
    return request;
  }
  /* A new folder and a review copy are alternative destinations. */
  if (
    typeof outputPath !== "string" ||
    outputPath.trim().length === 0 ||
    reviewCopy
  ) {
    return null;
  }

  return { ...request, outputPath };
};

/**
 * @description Picks the date a file should end up with.
 * @param params Inputs.
 * @param params.file Scanned file.
 * @param params.dates Chosen date step.
 * @returns The target time, or null when the step needs a date the file lacks.
 */
const getTargetDate = ({
  file,
  dates,
}: {
  file: ScannedFile;
  dates: Exclude<DateStep, "keep">;
}): number | null => {
  if (dates === "taken") {
    return file.takenMs ?? null;
  }
  if (dates === "modifiedToCreated") {
    return file.modifiedMs;
  }
  /* Some Linux file systems report the epoch as the creation date. */
  if (file.createdMs === 0) {
    return null;
  }
  if (dates === "createdToModified") {
    return file.createdMs;
  }
  return Math.min(file.modifiedMs, file.createdMs);
};

/**
 * @description Works out where the arrange step puts one file.
 * @param params Inputs.
 * @param params.file Scanned file.
 * @param params.arrange Chosen arrange step.
 * @param params.dateMs Date the file will have.
 * @returns New relative path.
 */
const getArrangedPath = ({
  file,
  arrange,
  dateMs,
}: {
  file: ScannedFile;
  arrange: ArrangeStep;
  dateMs: number;
}): string => {
  const { relativePath, isMedia } = file;
  const name = path.posix.basename(relativePath);

  if (arrange === "flattenAll") {
    return name;
  }
  if (arrange === "mergeMonths") {
    const year = MONTH_FOLDER_PATH.exec(relativePath)?.[1];
    return year ? `${year}/${name}` : relativePath;
  }
  if (arrange === "keep" || !isMedia) {
    return relativePath;
  }

  const date = new Date(dateMs);
  const year = String(date.getFullYear());
  if (arrange === "year") {
    return `${year}/${name}`;
  }
  return `${year}/${String(date.getMonth() + 1).padStart(2, "0")}/${name}`;
};

/**
 * @description Builds a file name stem from a date, in this computer's time zone.
 * @param dateMs Date of the file.
 * @returns For example "2024-03-15_14-22-05".
 */
const toDateName = (dateMs: number): string => {
  const date = new Date(dateMs);
  const pad = (value: number): string => String(value).padStart(2, "0");
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
  return `${day}_${time}`;
};

/**
 * @description Names media after their dates, numbering those that would clash.
 * @param placed Files with their arranged paths.
 * @param media Original paths of the photos and videos.
 * @param otherPaths Paths of files that are not planned but do occupy their names.
 * @returns The files with their new paths.
 */
const applyDateNames = (
  placed: Array<PlacedFile>,
  media: Set<string>,
  otherPaths: Array<string>,
): Array<PlacedFile> => {
  /* macOS and Windows ignore case in names. */
  const taken = new Set(
    [
      ...otherPaths,
      ...placed.filter((file) => !media.has(file.from)).map((file) => file.to),
    ].map((name) => name.toLowerCase()),
  );

  /* A fixed order keeps the numbers the same when a folder is organised again. */
  return placed
    .toSorted((left, right) =>
      Number(left.from > right.from) - Number(left.from < right.from),
    )
    .map((file) => {
      if (!media.has(file.from)) {
        return file;
      }
      const stem = path.posix.join(getFolder(file.to), toDateName(file.dateMs));
      const extension = path.posix.extname(file.to);
      let to = `${stem}${extension}`;
      for (let number = 2; taken.has(to.toLowerCase()); number += 1) {
        to = `${stem}_${number}${extension}`;
      }
      taken.add(to.toLowerCase());
      return { ...file, to };
    });
};

/**
 * @description Tells whether a path is under a folder, ignoring case as macOS and Windows do.
 * @param relativePath Relative file path.
 * @param folder Top-level folder name.
 * @returns True when the path is inside it.
 */
const isUnder = (relativePath: string, folder: string): boolean => {
  return relativePath.toLowerCase().startsWith(`${folder.toLowerCase()}/`);
};

/**
 * @description Names the type folder a path is in.
 * @param relativePath Relative file path.
 * @returns The folder as spelled in the path, or an empty string outside type folders.
 */
const getTypeRoot = (relativePath: string): string => {
  const isTyped =
    isUnder(relativePath, VIDEOS_FOLDER) ||
    isUnder(relativePath, SCREENSHOTS_FOLDER);
  return isTyped ? relativePath.slice(0, relativePath.indexOf("/")) : "";
};

/**
 * @description Puts a video or screenshot under its type's folder, once.
 * @param from Original path, whose name tells screenshots apart.
 * @param to Arranged path.
 * @returns The path, prefixed when the file belongs to a type folder.
 */
const getTypedPath = (from: string, to: string): string => {
  let folder: string | null = null;
  if (VIDEO_NAME.test(from)) {
    folder = VIDEOS_FOLDER;
  } else if (
    /* Renaming by date removes the telling name, so the folder counts too. */
    isUnder(from, SCREENSHOTS_FOLDER) ||
    SCREENSHOT_NAME.test(path.posix.basename(from))
  ) {
    folder = SCREENSHOTS_FOLDER;
  }
  if (!folder || isUnder(to, folder)) {
    return to;
  }
  return path.posix.join(folder, to);
};

/**
 * @description Picks the extra copies among identical files, keeping one of each.
 * @param files Files that may be moved, none of them already set aside.
 * @returns Original paths of the extra copies.
 */
const findDuplicates = (files: Array<ScannedFile>): Set<string> => {
  const groups = Map.groupBy(
    files.filter((file) => file.contentHash),
    (file) => file.contentHash,
  );
  const extras = new Set<string>();

  for (const group of groups.values()) {
    /* The least nested, shortest path is the likeliest original. */
    const [, ...rest] = group
      .map((file) => file.relativePath)
      .toSorted(
        (left, right) =>
          left.split("/").length - right.split("/").length ||
          left.length - right.length ||
          Number(left > right) - Number(left < right),
      );
    for (const extra of rest) {
      extras.add(extra);
    }
  }

  return extras;
};

/**
 * @description Returns the folder of a relative path, with the root as an empty string.
 * @param relativePath Relative file path.
 * @returns Folder path.
 */
const getFolder = (relativePath: string): string => {
  const folder = path.posix.dirname(relativePath);
  return folder === "." ? "" : folder;
};

/**
 * @description Sorts files oldest first, using the path so equal dates stay repeatable.
 * @param left First file.
 * @param right Second file.
 * @returns Sort order.
 */
const compareByAge = (left: PlacedFile, right: PlacedFile): number => {
  return (
    left.dateMs - right.dateMs ||
    left.to.localeCompare(right.to) ||
    /* Code unit order: a locale can rank two different paths as equal. */
    Number(left.from > right.from) - Number(left.from < right.from)
  );
};

type Bin = { size: number; files: Array<PlacedFile> };

/**
 * @description Orders two folders by total size, then by how many files they hold.
 * @param left First folder.
 * @param right Second folder.
 * @returns True when the first is lighter.
 */
const isLighter = (left: Bin, right: Bin): boolean => {
  return (
    left.size < right.size ||
    (left.size === right.size && left.files.length < right.files.length)
  );
};

/**
 * @description Restores heap order after the top folder has grown.
 * @param heap Min-heap of folders, changed in place.
 * @returns Nothing.
 */
const sinkTop = (heap: Array<Bin>): void => {
  let index = 0;

  for (;;) {
    const current = heap[index];
    if (!current) {
      return;
    }

    let smallest = current;
    let smallestIndex = index;
    for (const childIndex of [2 * index + 1, 2 * index + 2]) {
      const child = heap[childIndex];
      if (child && isLighter(child, smallest)) {
        smallest = child;
        smallestIndex = childIndex;
      }
    }
    if (smallestIndex === index) {
      return;
    }

    heap[index] = smallest;
    heap[smallestIndex] = current;
    index = smallestIndex;
  }
};

/**
 * @description Spreads files over a fixed number of folders, keeping total sizes close.
 * @param files Files to distribute.
 * @param parts Number of folders, at most the number of files.
 * @returns One list per folder, none of them empty.
 */
const splitBySize = (
  files: Array<PlacedFile>,
  parts: number,
): Array<Array<PlacedFile>> => {
  const bins: Array<Bin> = Array.from({ length: parts }, () => ({
    size: 0,
    files: [],
  }));
  const largestFirst = files.toSorted(
    (left, right) => right.size - left.size || compareByAge(left, right),
  );
  /* A heap keeps thousands of folders from blocking the main process. */
  const heap = [...bins];

  for (const file of largestFirst) {
    const [lightest] = heap;
    if (lightest) {
      lightest.files.push(file);
      lightest.size += file.size;
      sinkTop(heap);
    }
  }

  return bins.map((bin) => bin.files);
};

/**
 * @description Cuts an ordered list into consecutive runs of the given lengths.
 * @param files Files in order.
 * @param lengths Size of each run.
 * @returns One list per run.
 */
const cutIntoRuns = (
  files: Array<PlacedFile>,
  lengths: Array<number>,
): Array<Array<PlacedFile>> => {
  let start = 0;
  return lengths.map((length) => {
    const run = files.slice(start, start + length);
    start += length;
    return run;
  });
};

/**
 * @description Divides one group of files according to the split step.
 * @param files Files in the group.
 * @param split Chosen split, other than none.
 * @returns One list per resulting folder; a single list means no split.
 */
const divideGroup = (
  files: Array<PlacedFile>,
  split: Exclude<SplitStep, { kind: "none" }>,
): Array<Array<PlacedFile>> => {
  const count = files.length;
  const parts =
    split.kind === "maxFiles"
      ? Math.ceil(count / split.filesPerFolder)
      : Math.min(split.folders, count);

  if (parts < 2) {
    return [files];
  }
  if (split.kind === "bySize") {
    return splitBySize(files, parts);
  }

  const lengths = Array.from({ length: parts }, (_, index) => {
    if (split.kind === "maxFiles") {
      return split.filesPerFolder;
    }
    return Math.floor(count / parts) + (index < count % parts ? 1 : 0);
  });
  return cutIntoRuns(files.toSorted(compareByAge), lengths);
};

/**
 * @description Moves files into Part folders, changing their planned paths.
 * @param placed Files with their arranged paths.
 * @param split Chosen split, other than none.
 * @param untouched Paths of files that stay where they are and are not counted.
 * @param keepsTypes Whether pooling must leave videos and screenshots in their folders.
 * @returns The new paths and every corrected number.
 */
const applySplit = (
  placed: Array<PlacedFile>,
  split: Exclude<SplitStep, { kind: "none" }>,
  untouched: Array<string>,
  keepsTypes: boolean,
): { files: Array<PlacedFile>; corrections: Array<SplitCorrection> } => {
  const isTogether = split.scope === "together";
  const groups = Map.groupBy(placed, (file) => {
    if (!isTogether) {
      return getFolder(file.to);
    }
    return keepsTypes ? getTypeRoot(file.to) : "";
  });
  const corrections: Array<SplitCorrection> = [];
  const files: Array<PlacedFile> = [];
  /* Pooling moves every file, so only per folder splits can run into existing names. */
  const occupied = new Set<string>();
  if (!isTogether) {
    for (const taken of [...placed.map((file) => file.to), ...untouched]) {
      /* macOS and Windows treat "part 1" and "Part 1" as the same name. */
      let current = taken.toLowerCase();
      while (current !== "." && !occupied.has(current)) {
        occupied.add(current);
        current = path.posix.dirname(current);
      }
    }
  }

  for (const [folder, group] of groups) {
    if (split.kind !== "maxFiles" && split.folders > group.length) {
      corrections.push({
        folder,
        requested: split.folders,
        applied: group.length,
      });
    }

    const parts = divideGroup(group, split);
    if (parts.length < 2) {
      /* Spreading a very large group into push() overflows the call stack. */
      for (const file of group) {
        files.push(file);
      }
      continue;
    }

    const width = parts.length >= PADDED_FROM ? String(parts.length).length : 1;
    let number = 0;
    for (const part of parts) {
      let partFolder: string;
      do {
        number += 1;
        const partName = `Part ${String(number).padStart(width, "0")}`;
        partFolder = path.posix.join(folder, partName);
      } while (occupied.has(partFolder.toLowerCase()));

      for (const file of part) {
        const name = path.posix.basename(file.to);
        files.push({ ...file, to: path.posix.join(partFolder, name) });
      }
    }
  }

  return { files, corrections };
};

/**
 * @description Totals the files that end up in each folder.
 * @param files Planned files.
 * @returns Folders sorted by name.
 */
export const summariseFolders = (
  files: Array<Pick<PlacedFile, "to" | "size">>,
): Array<ResultFolder> => {
  return Array.from(Map.groupBy(files, (file) => getFolder(file.to)))
    .map(([folder, group]) => ({
      folder,
      fileCount: group.length,
      sizeBytes: group.reduce((total, file) => total + file.size, 0),
    }))
    .toSorted((left, right) =>
      left.folder.localeCompare(right.folder, undefined, { numeric: true }),
    );
};

/**
 * @description Turns a scan and a recipe into the exact changes a run would make.
 * @param input Planning inputs.
 * @param input.files Every scanned file, system files excluded.
 * @param input.recipe Chosen steps.
 * @param input.emptyFolderCount Folders that are empty before anything moves.
 * @param input.reviewCopyCount Unapplied review copies that were left out.
 * @returns Date changes, moves, preview figures and skipped files.
 */
export const buildOrganisePlan = ({
  files,
  recipe,
  emptyFolderCount,
  reviewCopyCount = 0,
}: {
  files: Array<ScannedFile>;
  recipe: OrganiseRecipe;
  emptyFolderCount: number;
  reviewCopyCount?: number;
}): OrganisePlan => {
  const { dates, arrange, split, renameByDate, separateTypes, moveDuplicates } =
    recipe;
  const dateChanges: OrganisePlan["dateChanges"] = [];
  const skipped: Array<ProblemFile> = [];
  /* JSON files belong to Google Takeout Manager and are never touched here. */
  const isJson = (file: ScannedFile): boolean =>
    file.relativePath.toLowerCase().endsWith(".json");
  const organisable = files.filter((file) => !isJson(file) && !file.isLink);

  /* Files already set aside stay put, so organising again does not pull them back. */
  const isSetAside = (file: ScannedFile): boolean =>
    Boolean(moveDuplicates) &&
    isUnder(file.relativePath, DUPLICATES_FOLDER);
  const candidates = organisable.filter((file) => !isSetAside(file));
  const extras = moveDuplicates
    ? findDuplicates(candidates)
    : new Set<string>();
  const kept = candidates.filter((file) => !extras.has(file.relativePath));
  const aside = organisable
    .filter((file) => isSetAside(file) || extras.has(file.relativePath))
    .map((file): PlacedFile => ({
      from: file.relativePath,
      to: isSetAside(file)
        ? file.relativePath
        : path.posix.join(DUPLICATES_FOLDER, file.relativePath),
      size: file.size,
      dateMs: file.modifiedMs,
    }));

  const arranged = kept.map((file): PlacedFile => {
    let dateMs = file.modifiedMs;
    if (dates !== "keep" && file.isMedia) {
      const targetMs = getTargetDate({ file, dates });
      if (targetMs === null) {
        const name = path.posix.basename(file.relativePath);
        skipped.push({
          filePath: file.relativePath,
          message:
            dates === "taken"
              ? `${name} has no date taken in its metadata, so its file date is used.`
              : `Skipping ${name}: filesystem does not provide a creation date on this platform.`,
        });
      } else {
        dateChanges.push({ relativePath: file.relativePath, targetMs });
        dateMs = targetMs;
      }
    }
    const to = getArrangedPath({ file, arrange, dateMs });
    return {
      from: file.relativePath,
      to:
        separateTypes && file.isMedia
          ? getTypedPath(file.relativePath, to)
          : to,
      size: file.size,
      dateMs,
    };
  });

  const untouchedPaths = files
    .filter((file) => isJson(file) || file.isLink)
    .map((file) => file.relativePath);
  /* Names that the split and rename steps must leave alone. */
  const reservedPaths = [...untouchedPaths, ...aside.map((file) => file.to)];
  const named = renameByDate
    ? applyDateNames(
        arranged,
        new Set(
          kept
            .filter((file) => file.isMedia)
            .map((file) => file.relativePath),
        ),
        reservedPaths,
      )
    : arranged;

  const result =
    split.kind === "none"
      ? { files: named, corrections: [] }
      : applySplit(named, split, reservedPaths, Boolean(separateTypes));
  const planned = [...result.files, ...aside];
  const moves = planned
    .filter((file) => file.from !== file.to)
    .map(({ from, to }) => ({ from, to }));

  return {
    dateChanges,
    moves,
    skipped,
    preview: {
      folders: summariseFolders(planned),
      jsonCount: files.filter(isJson).length,
      moveCount: moves.length,
      dateCount: dateChanges.length,
      emptyFolderCount,
      undatedCount: skipped.length,
      duplicateCount: extras.size,
      reviewCopyCount,
      corrections: result.corrections,
    },
  };
};
