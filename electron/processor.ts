import fs from "node:fs/promises";
import path from "node:path";
import { ExifTool } from "exiftool-vendored";

import type {
  FileOutcome,
  FileOutcomeTag,
  FolderTreeNode,
  PathValidationError,
  PathValidationResult,
  ProblemFile,
  ProcessRequest,
  ProcessReport,
  ProcessSummary,
  ProgressUpdate,
  SidecarMatchSummary,
  SidecarMatchStrategy,
  SidecarMetadata,
} from "./types.js";
import {
  ignoredOutputMetadataEntries,
  isMediaFile,
  collectFilesRecursively,
  fileExists,
  resolveCollisionPath,
  toExifDate,
  toIsoDate,
  EXIFTOOL_METADATA_TIMEOUT_MS,
  normalizeError,
} from "./fileUtils.js";

type MetadataApplyResult = {
  mirroredMetadata: boolean;
};

type SidecarDirectoryEntry = {
  filePath: string;
  fileNameLower: string;
  stemLower: string;
};

type SidecarLookup = {
  byPath: Map<string, string>;
  byDirectory: Map<string, Array<SidecarDirectoryEntry>>;
  titleCache: Map<string, string | null>;
};

type SidecarMatchResult = {
  sidecarPath: string | null;
  strategy: SidecarMatchStrategy;
};

const EXIFTOOL_MOV_RESTORE_TIMEOUT_MS = 20000;
const MIN_FUZZY_SIDECAR_SCORE = 300;
const MIN_TITLE_SIDECAR_SCORE = 360;
const PROCESS_ABORTED_MESSAGE = "Processing aborted by user.";

type ExifToolClient = InstanceType<typeof ExifTool>;

type ProcessorRuntimeOptions = {
  metadataTimeoutMs: number;
  movRestoreTimeoutMs: number;
};

/**
 * @description Type guard for plain object-like values.
 * @param value Candidate value.
 * @returns True when value is a non-null object.
 */
const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null;
};

const isIgnorableOutputEntry = (entryName: string): boolean => {
  if (ignoredOutputMetadataEntries.has(entryName)) {
    return true;
  }

  return (
    entryName.startsWith("._") ||
    entryName.startsWith(".nfs") ||
    entryName.startsWith(".DS_Store")
  );
};

/**
 * @description Validates that input and output paths do not overlap or nest within each other.
 * @param inputPath Repair input path.
 * @param outputPath Repair output path.
 * @param checkNonEmpty Whether to check if output folder is non-empty.
 * @returns Validation result with errors if paths are unsafe.
 */
const validateProcessPaths = async (
  inputPath: string,
  outputPath: string,
  checkNonEmpty: boolean = true,
): Promise<PathValidationResult> => {
  const errors: Array<PathValidationError> = [];

  try {
    // Try to resolve to real paths, but if input doesn't exist, skip path comparison checks
    // (the actual directory existence check happens in processTakeoutFolder)
    const inputExists = await fileExists(inputPath);
    const outputExists = await fileExists(outputPath);

    if (!inputExists) {
      // Input doesn't exist - skip overlap checks, let processTakeoutFolder handle this error
      return { valid: true, errors: [] };
    }

    const realInputPath = await fs.realpath(inputPath);
    const realOutputPath = outputExists
      ? await fs.realpath(outputPath)
      : outputPath;

    // Check if paths are identical
    if (realInputPath === realOutputPath) {
      errors.push({
        type: "overlap",
        message: "Input and output folders cannot be the same directory.",
        inputPath: realInputPath,
        outputPath: realOutputPath,
      });
    }

    // Check if output is nested under input
    if (
      realOutputPath.startsWith(realInputPath + path.sep) ||
      realOutputPath === realInputPath
    ) {
      errors.push({
        type: "nested",
        message:
          "Output folder cannot be located inside the input folder. This would cause duplicates and re-processing.",
        inputPath: realInputPath,
        outputPath: realOutputPath,
        overlappingPath: realInputPath,
      });
    }

    // Check if input is nested under output
    if (realInputPath.startsWith(realOutputPath + path.sep)) {
      errors.push({
        type: "nested",
        message:
          "Input folder cannot be located inside the output folder. Please choose separate directory hierarchies.",
        inputPath: realInputPath,
        outputPath: realOutputPath,
        overlappingPath: realOutputPath,
      });
    }

    // Check if output folder exists and is non-empty
    if (checkNonEmpty && outputExists) {
      const entries = await fs.readdir(realOutputPath);
      const meaningfulEntries = entries.filter((entry: string) => {
        return !isIgnorableOutputEntry(entry);
      });
      if (meaningfulEntries.length > 0) {
        errors.push({
          type: "nonEmpty",
          message:
            "Output folder is not empty. Files will receive a unique collision suffix to avoid overwriting existing content.",
          outputPath: realOutputPath,
        });
      }
    }
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Unknown validation error";
    errors.push({
      type: "invalid",
      message: `Path validation failed: ${message}`,
    });
  }

  return {
    valid: errors.length === 0,
    errors,
  };
};

/**
 * @description Reads and parses a JSON file if present and valid.
 * @param jsonPath JSON file path.
 * @returns Parsed record or null if missing or invalid.
 */
const readJsonIfExists = async (
  jsonPath: string,
): Promise<Record<string, unknown> | null> => {
  try {
    const raw = await fs.readFile(jsonPath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (isRecord(parsed)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
};

const stripJsonExtension = (fileName: string): string => {
  return fileName.replace(/\.json$/i, "");
};

const stripDuplicateSuffix = (value: string): string => {
  return value.replace(/\(\d+\)$/i, "").trim();
};

const normalizeSidecarStem = (fileName: string): string => {
  return stripDuplicateSuffix(stripJsonExtension(fileName).toLowerCase());
};

const deriveCandidateMediaName = (sidecarStem: string): string => {
  const supplementalMarkerIndex = sidecarStem.indexOf(".supp");
  if (supplementalMarkerIndex > 0) {
    return sidecarStem.slice(0, supplementalMarkerIndex);
  }

  return sidecarStem;
};

const scoreSidecarCandidate = (
  mediaNameLower: string,
  mediaBaseLower: string,
  sidecarEntry: SidecarDirectoryEntry,
): number => {
  const candidateMediaName = deriveCandidateMediaName(sidecarEntry.stemLower);

  if (candidateMediaName === mediaNameLower) {
    return 500;
  }

  if (candidateMediaName === mediaBaseLower) {
    return 450;
  }

  if (sidecarEntry.stemLower === mediaNameLower) {
    return 420;
  }

  if (sidecarEntry.stemLower === mediaBaseLower) {
    return 380;
  }

  if (sidecarEntry.stemLower.includes(mediaNameLower)) {
    return 320;
  }

  if (sidecarEntry.stemLower.includes(mediaBaseLower)) {
    return 260;
  }

  if (mediaNameLower.startsWith(candidateMediaName)) {
    return 230;
  }

  if (mediaBaseLower.startsWith(candidateMediaName)) {
    return 200;
  }

  return 0;
};

const scoreTitleCandidate = (
  mediaNameLower: string,
  mediaBaseLower: string,
  titleLower: string,
): number => {
  if (titleLower === mediaNameLower) {
    return 520;
  }

  if (titleLower === mediaBaseLower) {
    return 470;
  }

  if (titleLower.includes(mediaNameLower)) {
    return 390;
  }

  if (titleLower.includes(mediaBaseLower)) {
    return 360;
  }

  return 0;
};

const readSidecarTitle = async (
  sidecarPath: string,
  titleCache: Map<string, string | null>,
): Promise<string | null> => {
  const cached = titleCache.get(sidecarPath);
  if (cached !== undefined) {
    return cached;
  }

  const data = await readJsonIfExists(sidecarPath);
  if (!data) {
    titleCache.set(sidecarPath, null);
    return null;
  }

  const title =
    typeof data.title === "string" ? data.title.toLowerCase() : null;
  titleCache.set(sidecarPath, title);
  return title;
};

/**
 * @description Attempts to locate a Google Takeout sidecar JSON for a media file.
 * @param mediaPath Media file path.
 * @param sidecarLookup Indexed JSON files and matching caches.
 * @returns Matching sidecar path or null.
 */
const findSidecarPath = async (
  mediaPath: string,
  sidecarLookup: SidecarLookup,
): Promise<SidecarMatchResult> => {
  const dirPath = path.dirname(mediaPath);
  const fileName = path.basename(mediaPath);
  const extension = path.extname(fileName);
  const baseName = path.basename(fileName, extension);
  const fileNameLower = fileName.toLowerCase();
  const baseNameLower = baseName.toLowerCase();

  const candidates = [
    `${fileName}.json`,
    `${fileName}.supplemental-metadata.json`,
    `${baseName}.json`,
    `${baseName}.supplemental-metadata.json`,
  ];

  for (const candidate of candidates) {
    const absoluteCandidate = path.join(dirPath, candidate).toLowerCase();
    const resolved = sidecarLookup.byPath.get(absoluteCandidate);
    if (resolved) {
      return {
        sidecarPath: resolved,
        strategy: "exact",
      };
    }
  }

  const jsonFilesInDirectory = sidecarLookup.byDirectory.get(
    dirPath.toLowerCase(),
  );
  if (!jsonFilesInDirectory || jsonFilesInDirectory.length === 0) {
    return {
      sidecarPath: null,
      strategy: "none",
    };
  }

  let bestScore = 0;
  let bestMatch: string | null = null;

  for (const sidecarEntry of jsonFilesInDirectory) {
    const score = scoreSidecarCandidate(
      fileNameLower,
      baseNameLower,
      sidecarEntry,
    );

    if (score > bestScore) {
      bestScore = score;
      bestMatch = sidecarEntry.filePath;
    }
  }

  if (bestMatch && bestScore >= MIN_FUZZY_SIDECAR_SCORE) {
    return {
      sidecarPath: bestMatch,
      strategy: "fuzzy",
    };
  }

  let bestTitleScore = 0;
  let bestTitleMatch: string | null = null;

  for (const sidecarEntry of jsonFilesInDirectory) {
    const title = await readSidecarTitle(
      sidecarEntry.filePath,
      sidecarLookup.titleCache,
    );
    if (!title) {
      continue;
    }

    const score = scoreTitleCandidate(fileNameLower, baseNameLower, title);
    if (score > bestTitleScore) {
      bestTitleScore = score;
      bestTitleMatch = sidecarEntry.filePath;
    }
  }

  if (bestTitleMatch && bestTitleScore >= MIN_TITLE_SIDECAR_SCORE) {
    return {
      sidecarPath: bestTitleMatch,
      strategy: "title",
    };
  }

  return {
    sidecarPath: null,
    strategy: "none",
  };
};

/**
 * @description Finds the sidecar for the base file of an edited or duplicate variant.
 * @param mediaPath Path to the variant media file.
 * @param sidecarLookup Indexed JSON files and matching caches.
 * @returns Sidecar match result using the base file's sidecar, or a "none" result.
 */
const findVariantBaseSidecar = async (
  mediaPath: string,
  sidecarLookup: SidecarLookup,
): Promise<SidecarMatchResult> => {
  const dirPath = path.dirname(mediaPath);
  const fileName = path.basename(mediaPath);
  const extension = path.extname(fileName);
  const baseName = path.basename(fileName, extension);

  const editedMatch = baseName.match(/^(.+)-edited(\(\d+\))?$/i);
  const duplicateMatch = baseName.match(/^(.+?)\(\d+\)$/);

  const baseBaseName = editedMatch
    ? (editedMatch[1] as string)
    : duplicateMatch
      ? (duplicateMatch[1] as string).trimEnd()
      : null;

  if (!baseBaseName) {
    return { sidecarPath: null, strategy: "none" };
  }

  const baseFilePath = path.join(dirPath, `${baseBaseName}${extension}`);
  const baseResult = await findSidecarPath(baseFilePath, sidecarLookup);

  if (baseResult.sidecarPath) {
    return { sidecarPath: baseResult.sidecarPath, strategy: "variant" };
  }

  return { sidecarPath: null, strategy: "none" };
};

/**
 * @description Extracts a Unix timestamp from known Google Takeout JSON shapes.
 * @param data Sidecar JSON data.
 * @returns Parsed Date or null when unavailable.
 */
const parseTimestamp = (data: Record<string, unknown>): Date | null => {
  const timestampPaths: Array<Array<string>> = [
    ["photoTakenTime", "timestamp"],
    ["creationTime", "timestamp"],
    ["metadata", "photoTakenTime", "timestamp"],
  ];

  for (const pathParts of timestampPaths) {
    let cursor: unknown = data;
    for (const part of pathParts) {
      if (isRecord(cursor)) {
        cursor = cursor[part];
      } else {
        cursor = null;
      }
    }

    if (typeof cursor === "string") {
      const asInt = Number.parseInt(cursor, 10);
      if (!Number.isNaN(asInt) && asInt > 0) {
        return new Date(asInt * 1000);
      }
    }
  }

  return null;
};

/**
 * @description Extracts a geographic numeric value from sidecar metadata.
 * @param root Sidecar JSON data.
 * @param key Geo key to read.
 * @returns Numeric value or null.
 */
const parseGeoValue = (
  root: Record<string, unknown>,
  key: string,
): number | null => {
  const geoData = root["geoData"];
  if (isRecord(geoData) && typeof geoData[key] === "number") {
    return geoData[key] as number;
  }

  const geoDataExif = root["geoDataExif"];
  if (isRecord(geoDataExif) && typeof geoDataExif[key] === "number") {
    return geoDataExif[key] as number;
  }

  return null;
};

/**
 * @description Parses relevant sidecar metadata values used by the processor.
 * @param sidecarPath Sidecar JSON path.
 * @returns Normalized sidecar metadata or null.
 */
const parseSidecarMetadata = async (
  sidecarPath: string,
  ignoreZeroCoordinates: boolean,
): Promise<SidecarMetadata | null> => {
  const data = await readJsonIfExists(sidecarPath);
  if (!data) {
    return null;
  }

  const title = typeof data.title === "string" ? data.title : null;
  const description =
    typeof data.description === "string" ? data.description : null;
  let latitude = parseGeoValue(data, "latitude");
  let longitude = parseGeoValue(data, "longitude");
  let altitude = parseGeoValue(data, "altitude");

  if (ignoreZeroCoordinates && latitude === 0 && longitude === 0) {
    latitude = null;
    longitude = null;
    altitude = null;
  }

  return {
    title,
    description,
    takenAt: parseTimestamp(data),
    latitude,
    longitude,
    altitude,
  };
};

/**
 * @description Writes available sidecar metadata into a media file using ExifTool.
 * @param mediaPath Media file path.
 * @param sidecarMetadata Parsed sidecar metadata.
 * @returns Promise that resolves when metadata write completes.
 */
const applyMetadata = async (
  mediaPath: string,
  sidecarMetadata: SidecarMetadata,
  exiftoolClient: ExifToolClient,
): Promise<MetadataApplyResult> => {
  const tags: Record<string, string | number> = {};
  let mirroredMetadata = false;

  if (sidecarMetadata.takenAt) {
    const dateValue = toExifDate(sidecarMetadata.takenAt);
    const isoDateValue = toIsoDate(sidecarMetadata.takenAt);
    tags.DateTimeOriginal = dateValue;
    tags.CreateDate = dateValue;
    tags.ModifyDate = dateValue;
    tags.MediaCreateDate = dateValue;
    tags.TrackCreateDate = dateValue;
    tags.TrackModifyDate = dateValue;
    tags["XMP:DateTimeOriginal"] = isoDateValue;
    tags["XMP:CreateDate"] = isoDateValue;
    tags["XMP:ModifyDate"] = isoDateValue;
    mirroredMetadata = true;
  }

  if (sidecarMetadata.title) {
    tags.Title = sidecarMetadata.title;
    tags["XMP:Title"] = sidecarMetadata.title;
    tags["IPTC:ObjectName"] = sidecarMetadata.title;
    mirroredMetadata = true;
  }

  if (sidecarMetadata.description) {
    tags.ImageDescription = sidecarMetadata.description;
    tags["XMP:Description"] = sidecarMetadata.description;
    tags["IPTC:Caption-Abstract"] = sidecarMetadata.description;
    mirroredMetadata = true;
  }

  if (sidecarMetadata.latitude !== null && sidecarMetadata.longitude !== null) {
    tags.GPSLatitude = Math.abs(sidecarMetadata.latitude);
    tags.GPSLongitude = Math.abs(sidecarMetadata.longitude);
    tags.GPSLatitudeRef = sidecarMetadata.latitude >= 0 ? "N" : "S";
    tags.GPSLongitudeRef = sidecarMetadata.longitude >= 0 ? "E" : "W";
    if (sidecarMetadata.altitude !== null) {
      tags.GPSAltitude = Math.abs(sidecarMetadata.altitude);
      tags.GPSAltitudeRef = sidecarMetadata.altitude >= 0 ? 0 : 1;
    }
  }

  if (Object.keys(tags).length > 0) {
    await exiftoolClient.write(mediaPath, tags, ["-overwrite_original"]);
  }

  return {
    mirroredMetadata,
  };
};

/**
 * @description Synchronizes filesystem timestamps from the trusted Takeout capture time.
 * @param mediaPath Media file path.
 * @param takenAt Sidecar capture timestamp.
 * @returns Promise that resolves when filesystem times are updated.
 */
const syncFilesystemTime = async (
  mediaPath: string,
  takenAt: Date,
): Promise<void> => {
  await fs.utimes(mediaPath, takenAt, takenAt);
};

/**
 * @description Renames a file to .MOV if metadata indicates QuickTime branding.
 * @param mediaPath Media file path.
 * @returns Updated media path, possibly unchanged.
 */
const maybeRestoreMovExtension = async (
  mediaPath: string,
  exiftoolClient: ExifToolClient,
): Promise<string> => {
  const currentExtension = path.extname(mediaPath).toLowerCase();
  if (currentExtension === ".mov") {
    return mediaPath;
  }

  const exifTags = await exiftoolClient.read(mediaPath);
  const majorBrandRaw = (exifTags as Record<string, unknown>).MajorBrand;
  const majorBrand =
    typeof majorBrandRaw === "string" ? majorBrandRaw.toLowerCase() : "";

  const shouldRestoreMov =
    majorBrand.includes("quicktime") || majorBrand === "qt  ";
  if (!shouldRestoreMov) {
    return mediaPath;
  }

  const parsed = path.parse(mediaPath);
  const targetPath = await resolveCollisionPath(
    path.join(parsed.dir, `${parsed.name}.MOV`),
  );
  await fs.rename(mediaPath, targetPath);
  return targetPath;
};

/**
 * @description Builds sidecar lookup structures for exact path, directory-level matching, and cached title checks.
 * @param allFiles All discovered files.
 * @returns Lookup data for sidecar resolution.
 */
const buildSidecarLookup = (allFiles: Array<string>): SidecarLookup => {
  const byPath = new Map<string, string>();
  const byDirectory = new Map<string, Array<SidecarDirectoryEntry>>();
  const titleCache = new Map<string, string | null>();

  for (const currentFile of allFiles) {
    if (path.extname(currentFile).toLowerCase() === ".json") {
      const lowerPath = currentFile.toLowerCase();
      byPath.set(lowerPath, currentFile);

      const directoryLower = path.dirname(currentFile).toLowerCase();
      const currentDirEntries = byDirectory.get(directoryLower) ?? [];
      currentDirEntries.push({
        filePath: currentFile,
        fileNameLower: path.basename(currentFile).toLowerCase(),
        stemLower: normalizeSidecarStem(path.basename(currentFile)),
      });
      byDirectory.set(directoryLower, currentDirEntries);
    }
  }

  return {
    byPath,
    byDirectory,
    titleCache,
  };
};

/**
 * @description Applies a timeout boundary to an async operation so processing can continue if a subprocess stalls.
 * @param operationName Human-readable operation label for error messages.
 * @param timeoutMs Timeout duration in milliseconds.
 * @param task Async task to execute.
 * @returns Task result when completed before timeout.
 */
const withTimeout = async <T>(
  operationName: string,
  timeoutMs: number,
  task: () => Promise<T>,
  onTimeout?: () => Promise<void>,
): Promise<T> => {
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  try {
    return await new Promise<T>((resolve, reject) => {
      timeoutId = setTimeout(() => {
        void (async () => {
          if (onTimeout) {
            await onTimeout();
          }
        })()
          .catch(() => {
            return;
          })
          .finally(() => {
            reject(
              new Error(`${operationName} timed out after ${timeoutMs}ms`),
            );
          });
      }, timeoutMs);

      void task().then(resolve).catch(reject);
    });
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
};

const throwIfAborted = (abortSignal?: AbortSignal): void => {
  if (abortSignal?.aborted) {
    throw new Error(PROCESS_ABORTED_MESSAGE);
  }
};

/**
 * @description Determines whether parsed sidecar metadata contains useful fields to merge.
 * @param sidecarMetadata Parsed sidecar metadata.
 * @returns True when at least one meaningful metadata field exists.
 */
const hasUsefulMetadata = (
  sidecarMetadata: SidecarMetadata | null,
): boolean => {
  if (!sidecarMetadata) {
    return false;
  }

  return Boolean(
    sidecarMetadata.takenAt ||
    sidecarMetadata.title ||
    sidecarMetadata.description ||
    sidecarMetadata.latitude !== null ||
    sidecarMetadata.longitude !== null ||
    sidecarMetadata.altitude !== null,
  );
};

/**
 * @description Builds a recursive folder tree preview for the output directory.
 * @param rootPath Output directory path.
 * @returns Folder tree nodes for display in the report dialog.
 */
const buildFolderTree = async (
  rootPath: string,
): Promise<Array<FolderTreeNode>> => {
  const entries = await fs.readdir(rootPath, { withFileTypes: true });
  const sortedEntries = [...entries].sort((left, right) => {
    if (left.isDirectory() && !right.isDirectory()) {
      return -1;
    }

    if (!left.isDirectory() && right.isDirectory()) {
      return 1;
    }

    return left.name.localeCompare(right.name);
  });

  const tree = await Promise.all(
    sortedEntries.map(async (entry) => {
      const fullPath = path.join(rootPath, entry.name);
      const children = entry.isDirectory()
        ? await buildFolderTree(fullPath)
        : [];

      return {
        name: entry.name,
        path: fullPath,
        kind: entry.isDirectory() ? "directory" : "file",
        children,
      } satisfies FolderTreeNode;
    }),
  );

  return tree;
};

/**
 * @description Creates the structured process report returned to the renderer.
 * @param processedCount Number of processed files.
 * @param metadataMergedFiles Files that received metadata writes.
 * @param skippedMetadataFiles Files skipped due to missing or unusable metadata.
 * @param problemFiles Files that raised processing errors.
 * @param outputPath Output directory used for the run.
 * @returns Completed process report.
 */
const createProcessReport = async (
  processedCount: number,
  outputPath: string,
  metadataMergedFiles: Array<string>,
  metadataMirroredFiles: Array<string>,
  syncedFileTimeFiles: Array<string>,
  restoredMovFiles: Array<string>,
  skippedMetadataFiles: Array<string>,
  problemFiles: Array<ProblemFile>,
  fileOutcomes: Array<FileOutcome>,
  sidecarMatchSummary: SidecarMatchSummary,
): Promise<ProcessReport> => {
  const folderTree = await buildFolderTree(outputPath);

  return {
    processedCount,
    outputPath,
    metadataMergedFiles,
    metadataMirroredFiles,
    syncedFileTimeFiles,
    restoredMovFiles,
    skippedMetadataFiles,
    problemFiles,
    fileOutcomes,
    sidecarMatchSummary,
    folderTree,
  };
};

/**
 * @description Processes an entire Google Takeout folder using the enabled options.
 * @param request Processing request payload.
 * @param onProgress Progress callback for UI updates.
 * @returns Processing summary with counts, warnings, and duration.
 */
export const processTakeoutFolder = async (
  request: ProcessRequest,
  onProgress: (update: ProgressUpdate) => void,
  abortSignal?: AbortSignal,
  runtimeOptions?: Partial<ProcessorRuntimeOptions>,
): Promise<ProcessSummary> => {
  const startedAt = Date.now();
  const inputPath = request.inputPath;
  const outputPath = request.outputPath;
  const metadataTimeoutMs =
    runtimeOptions?.metadataTimeoutMs ?? EXIFTOOL_METADATA_TIMEOUT_MS;
  const movRestoreTimeoutMs =
    runtimeOptions?.movRestoreTimeoutMs ?? EXIFTOOL_MOV_RESTORE_TIMEOUT_MS;
  let exiftoolClient = new ExifTool({
    taskTimeoutMillis: metadataTimeoutMs,
  });

  const restartExifToolClient = async (): Promise<void> => {
    try {
      await exiftoolClient.end(false);
    } catch {
      // Ignore cleanup failures and continue with a fresh worker.
    }

    exiftoolClient = new ExifTool({
      taskTimeoutMillis: metadataTimeoutMs,
    });
  };

  throwIfAborted(abortSignal);

  // Validate path safety before proceeding
  const pathValidation = await validateProcessPaths(inputPath, outputPath);
  if (!pathValidation.valid) {
    const criticalErrors = pathValidation.errors.filter(
      (e) => e.type !== "nonEmpty",
    );
    if (criticalErrors.length > 0) {
      throw new Error(criticalErrors.map((e) => e.message).join(" "));
    }
    // Non-empty warning is logged but doesn't fail
    for (const error of pathValidation.errors) {
      if (error.type === "nonEmpty") {
        // This will be shown as warning in renderer
      }
    }
  }

  const inputStats = await fs.stat(inputPath).catch(() => null);

  if (!inputStats || !inputStats.isDirectory()) {
    throw new Error(
      "Incorrect input folder selected. Please choose a valid source directory.",
    );
  }

  const outputStats = await fs.stat(outputPath).catch(() => null);
  if (outputStats && !outputStats.isDirectory()) {
    throw new Error(
      "Incorrect output folder selected. Please choose a valid destination directory.",
    );
  }

  if (!outputStats) {
    await fs.mkdir(outputPath, { recursive: true });
  }

  const allFiles = await collectFilesRecursively(inputPath);
  const mediaFiles = allFiles.filter((currentFile) => isMediaFile(currentFile));

  if (mediaFiles.length === 0) {
    throw new Error(
      "Incorrect input folder selected. No media files were found.",
    );
  }

  const sidecarLookup = buildSidecarLookup(allFiles);
  const warnings: Array<string> = [];
  const metadataMergedFiles: Array<string> = [];
  const metadataMirroredFiles: Array<string> = [];
  const syncedFileTimeFiles: Array<string> = [];
  const restoredMovFiles: Array<string> = [];
  const skippedMetadataFiles: Array<string> = [];
  const problemFiles: Array<ProblemFile> = [];
  const fileOutcomes: Array<FileOutcome> = [];
  const sidecarMatchSummary: SidecarMatchSummary = {
    exact: 0,
    fuzzy: 0,
    title: 0,
    variant: 0,
    none: 0,
  };

  let processed = 0;

  try {
    for (const mediaFile of mediaFiles) {
      throwIfAborted(abortSignal);
      let sidecarMatchResult = await findSidecarPath(mediaFile, sidecarLookup);

      if (
        sidecarMatchResult.strategy === "none" &&
        request.options.matchVariantSidecars
      ) {
        const variantResult = await findVariantBaseSidecar(
          mediaFile,
          sidecarLookup,
        );
        if (variantResult.sidecarPath) {
          sidecarMatchResult = variantResult;
        }
      }

      const sidecarPath = sidecarMatchResult.sidecarPath;
      sidecarMatchSummary[sidecarMatchResult.strategy] += 1;
      let sidecarMetadata: SidecarMetadata | null = null;

      if (sidecarPath) {
        sidecarMetadata = await parseSidecarMetadata(
          sidecarPath,
          request.options.ignoreZeroCoordinates,
        );
      }

      const relativePath = path.relative(inputPath, mediaFile);
      const relativeDir = path.dirname(relativePath);

      const baseOutputDir = path.join(
        outputPath,
        relativeDir === "." ? "" : relativeDir,
      );

      await fs.mkdir(baseOutputDir, { recursive: true });

      const initialOutputPath = path.join(
        baseOutputDir,
        path.basename(mediaFile),
      );
      let currentMediaPath = await resolveCollisionPath(initialOutputPath);
      const outcomeTags: Array<FileOutcomeTag> = [];
      let outcomeMessage: string | null = null;
      let metadataMerged = false;
      let metadataMirrored = false;
      let syncedFileTime = false;
      let restoredMov = false;

      try {
        throwIfAborted(abortSignal);
        await fs.copyFile(mediaFile, currentMediaPath);

        if (sidecarMetadata && hasUsefulMetadata(sidecarMetadata)) {
          try {
            const metadataResult = await withTimeout(
              "Metadata merge",
              metadataTimeoutMs,
              async () => {
                return applyMetadata(
                  currentMediaPath,
                  sidecarMetadata,
                  exiftoolClient,
                );
              },
              restartExifToolClient,
            );
            metadataMerged = true;
            metadataMirrored = metadataResult.mirroredMetadata;
          } catch (metadataError: unknown) {
            const metadataMessage = `Metadata merge failed for ${path.basename(currentMediaPath)}: ${normalizeError(metadataError)}. File was copied without metadata changes.`;
            warnings.push(metadataMessage);
            outcomeTags.push("warning");
            outcomeMessage = metadataMessage;
            problemFiles.push({
              filePath: currentMediaPath,
              message: metadataMessage,
            });
          }

          if (sidecarMetadata.takenAt) {
            try {
              await syncFilesystemTime(
                currentMediaPath,
                sidecarMetadata.takenAt,
              );
              syncedFileTime = true;
            } catch (filesystemTimeError: unknown) {
              const filesystemTimeMessage = `Filesystem time sync failed for ${path.basename(currentMediaPath)}: ${normalizeError(filesystemTimeError)}. Original filesystem times were preserved.`;
              warnings.push(filesystemTimeMessage);
              outcomeTags.push("warning");
              outcomeMessage = outcomeMessage ?? filesystemTimeMessage;
              problemFiles.push({
                filePath: currentMediaPath,
                message: filesystemTimeMessage,
              });
            }
          }
        } else {
          const message = `No useful metadata found for ${path.basename(currentMediaPath)}`;
          warnings.push(message);
          skippedMetadataFiles.push(currentMediaPath);
          outcomeTags.push("metadata skipped");
          outcomeMessage = message;
        }

        try {
          const updatedMediaPath = await withTimeout(
            "MOV extension restore",
            movRestoreTimeoutMs,
            async () => {
              return maybeRestoreMovExtension(
                currentMediaPath,
                exiftoolClient,
              );
            },
            restartExifToolClient,
          );
          if (updatedMediaPath !== currentMediaPath) {
            restoredMov = true;
          }
          currentMediaPath = updatedMediaPath;
        } catch (restoreError: unknown) {
          const restoreMessage = `MOV extension restore failed for ${path.basename(currentMediaPath)}: ${normalizeError(restoreError)}. File was copied with original extension.`;
          warnings.push(restoreMessage);
          outcomeTags.push("warning");
          outcomeMessage = outcomeMessage ?? restoreMessage;
          problemFiles.push({
            filePath: currentMediaPath,
            message: restoreMessage,
          });
        }

        throwIfAborted(abortSignal);

        if (metadataMerged) {
          metadataMergedFiles.push(currentMediaPath);
          outcomeTags.push("metadata merged");
        }

        if (metadataMirrored) {
          metadataMirroredFiles.push(currentMediaPath);
          outcomeTags.push("mirrored metadata");
        }

        if (syncedFileTime) {
          syncedFileTimeFiles.push(currentMediaPath);
          outcomeTags.push("synced file time");
        }

        if (restoredMov) {
          restoredMovFiles.push(currentMediaPath);
          outcomeTags.push("restored MOV");
        }

        if (outcomeTags.length === 0) {
          outcomeTags.push("copied only");
        }

        fileOutcomes.push({
          filePath: currentMediaPath,
          tags: outcomeTags,
          message: outcomeMessage,
          sidecarMatchStrategy: sidecarMatchResult.strategy,
        });

        processed += 1;
        onProgress({
          processed,
          total: mediaFiles.length,
          currentFile: currentMediaPath,
          level: "info",
          message: `Processed ${path.basename(currentMediaPath)}`,
        });
      } catch (error: unknown) {
        if (
          error instanceof Error &&
          error.message === PROCESS_ABORTED_MESSAGE
        ) {
          throw error;
        }

        const message = `Failed processing ${path.basename(currentMediaPath)}: ${normalizeError(error)}`;
        warnings.push(message);
        outcomeTags.push("warning");
        outcomeMessage = message;
        fileOutcomes.push({
          filePath: currentMediaPath,
          tags: outcomeTags.length > 0 ? outcomeTags : ["warning"],
          message: outcomeMessage,
          sidecarMatchStrategy: sidecarMatchResult.strategy,
        });
        problemFiles.push({
          filePath: currentMediaPath,
          message,
        });
        processed += 1;
        onProgress({
          processed,
          total: mediaFiles.length,
          currentFile: currentMediaPath,
          level: "warn",
          message,
        });
      }
    }

    throwIfAborted(abortSignal);

    const jsonFiles = Array.from(sidecarLookup.byPath.values());
    const jsonRemoved = jsonFiles.length;
    const report = await createProcessReport(
      processed,
      outputPath,
      metadataMergedFiles,
      metadataMirroredFiles,
      syncedFileTimeFiles,
      restoredMovFiles,
      skippedMetadataFiles,
      problemFiles,
      fileOutcomes,
      sidecarMatchSummary,
    );

    return {
      processed,
      total: mediaFiles.length,
      jsonRemoved,
      warnings,
      durationMs: Date.now() - startedAt,
      report,
    };
  } finally {
    await exiftoolClient.end(false).catch(() => {
      return;
    });
  }
};

export { PROCESS_ABORTED_MESSAGE, validateProcessPaths };
