/**
 * Copies: makes a verified copy of a folder to organise, and applies a review copy.
 * Replaced originals go to the system Trash; nothing is deleted here.
 */
import fs from "node:fs/promises";
import path from "node:path";

import {
  ignoredOutputMetadataEntries,
  isCompanionFile,
  isReviewFolder,
  isTaken,
  normalizeError,
  resolveCollisionPath,
} from "./fileUtils.js";
import type { FinalizeTempOrganiseResult } from "./types.js";

/** Relative file path to size and modified time. */
type Snapshot = Map<string, string>;

/**
 * State of each folder when its review copy was made, keyed by the copy's real path.
 * Held in memory only: the button that applies a copy does not outlive the app either.
 */
const reviewSnapshots = new Map<string, Snapshot>();

/**
 * @description Lists a folder's entries, leaving out system folders, which stay where they are.
 * @param dirPath Folder to list.
 * @param excludedName Entry to leave out.
 * @returns Entry names.
 */
const listMovableEntries = async (
  dirPath: string,
  excludedName?: string,
): Promise<Array<string>> => {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  return entries
    .filter(
      (entry) =>
        entry.name !== excludedName &&
        !isCompanionFile(entry.name) &&
        !(entry.isDirectory() && isReviewFolder(entry.name)) &&
        !(entry.isDirectory() && ignoredOutputMetadataEntries.has(entry.name)),
    )
    .map((entry) => entry.name);
};

/**
 * @description Records every file that applying would replace. System files are left
 * out because the file manager rewrites them, and so are top-level system folders,
 * which are never replaced.
 * @param rootPath Folder to record.
 * @param excludedName Top-level entry to leave out.
 * @returns Size and modified time of each file.
 */
const snapshotFolder = async (
  rootPath: string,
  excludedName: string,
): Promise<Snapshot> => {
  const snapshot: Snapshot = new Map();

  /**
   * @description Records one directory and everything below it.
   * @param relativeDir Directory relative to the root.
   * @returns Promise that resolves once recorded.
   */
  const walk = async (relativeDir: string): Promise<void> => {
    const entries = await fs.readdir(path.join(rootPath, relativeDir), {
      withFileTypes: true,
    });

    for (const entry of entries) {
      const relativePath = path.join(relativeDir, entry.name);
      const isSystemEntry = ignoredOutputMetadataEntries.has(entry.name);
      const isKeptInPlace = !entry.isDirectory() || relativeDir === "";
      if (
        (isSystemEntry && isKeptInPlace) ||
        isCompanionFile(entry.name) ||
        (entry.isDirectory() && relativeDir === "" && isReviewFolder(entry.name)) ||
        relativePath === excludedName
      ) {
        continue;
      }

      if (entry.isDirectory()) {
        await walk(relativePath);
        continue;
      }

      const stats = await fs.lstat(path.join(rootPath, relativePath));
      snapshot.set(relativePath, `${stats.size}:${stats.mtimeMs}`);
    }
  };

  await walk("");
  return snapshot;
};

/**
 * @description Copies a folder's contents and checks that every file arrived whole.
 * @param params Inputs.
 * @param params.sourcePath Folder to copy.
 * @param params.destinationPath Existing folder to copy into.
 * @param params.excludedName Top-level source entry to leave out.
 * @returns What the source held just before copying.
 * @throws When a file cannot be copied or arrives with a different size.
 */
export const copyContents = async ({
  sourcePath,
  destinationPath,
  excludedName = "",
}: {
  sourcePath: string;
  destinationPath: string;
  excludedName?: string;
}): Promise<Snapshot> => {
  /* Taken first, so a change made during the copy is noticed too. */
  const snapshot = await snapshotFolder(sourcePath, excludedName);

  for (const name of await listMovableEntries(sourcePath, excludedName)) {
    const source = path.join(sourcePath, name);
    const destination = path.join(destinationPath, name);
    const stats = await fs.lstat(source);

    if (stats.isDirectory() || stats.isSymbolicLink()) {
      /* A relative link would otherwise be rewritten to point at the original. */
      await fs.cp(source, destination, {
        recursive: true,
        preserveTimestamps: true,
        verbatimSymlinks: true,
        filter: (entryPath) => !isCompanionFile(path.basename(entryPath)),
      });
      continue;
    }

    await fs.copyFile(source, destination);
    await fs.utimes(destination, stats.atime, stats.mtime);
  }

  /* Some drives spell accented names differently from how they were written. */
  const copied = new Map(
    [...(await snapshotFolder(destinationPath, ""))].map(
      ([filePath, signature]) => [filePath.normalize("NFC"), signature],
    ),
  );
  /* Signatures are "size:modified"; only the size proves the content arrived. */
  const incomplete = [...snapshot].find(
    ([filePath, signature]) =>
      copied.get(filePath.normalize("NFC"))?.split(":")[0] !==
      signature.split(":")[0],
  );
  if (incomplete) {
    throw new Error(`"${incomplete[0]}" was not copied completely.`);
  }

  return snapshot;
};

/**
 * @description Copies a folder's contents into a review folder inside it, and remembers
 * what the folder held so that later changes are not overwritten.
 * @param targetPath Folder to copy.
 * @param tempPath Review folder, already created.
 * @returns Promise that resolves once everything is copied.
 */
export const copyForReview = async (
  targetPath: string,
  tempPath: string,
): Promise<void> => {
  const snapshot = await copyContents({
    sourcePath: targetPath,
    destinationPath: tempPath,
    excludedName: path.basename(tempPath),
  });

  reviewSnapshots.set(await fs.realpath(tempPath), snapshot);
};

/**
 * @description Moves one entry between folders without replacing anything but a system file.
 * @param name Entry name.
 * @param fromDir Folder it is in.
 * @param toDir Folder to move it to.
 * @returns Promise that resolves once moved.
 * @throws When the destination is taken or the move fails.
 */
const moveEntry = async (
  name: string,
  fromDir: string,
  toDir: string,
): Promise<void> => {
  const destination = path.join(toDir, name);
  if (!ignoredOutputMetadataEntries.has(name) && (await isTaken(destination))) {
    throw new Error(`"${name}" already exists in ${toDir}.`);
  }

  await fs.rename(path.join(fromDir, name), destination);
};

/**
 * @description Moves entries back where they came from, carrying on past failures.
 * @param names Entries to return.
 * @param fromDir Folder they are in now.
 * @param toDir Folder they came from.
 * @returns True when every entry was returned.
 */
const moveBack = async (
  names: Array<string>,
  fromDir: string,
  toDir: string,
): Promise<boolean> => {
  let isComplete = true;

  for (const name of names) {
    await moveEntry(name, fromDir, toDir).catch(() => {
      isComplete = false;
    });
  }

  return isComplete;
};

/**
 * @description Replaces the folder's contents with its reviewed copy. The originals are
 * set aside by renaming, and sent to the Trash once every reviewed file is in place.
 * @param params Inputs.
 * @param params.targetPath Folder that was organised.
 * @param params.tempFolderPath Reviewed copy inside that folder.
 * @param params.trashItem Moves a folder to the system Trash.
 * @returns Confirmation, with the originals' location when the Trash refused them.
 * @throws When the copy is unknown, the folder has changed since, or a move fails.
 */
export const finalizeTempOrganise = async ({
  targetPath,
  tempFolderPath,
  trashItem,
}: {
  targetPath: string;
  tempFolderPath: string;
  trashItem: (folderPath: string) => Promise<void>;
}): Promise<FinalizeTempOrganiseResult> => {
  const realTargetPath = await fs.realpath(targetPath).catch(() => null);
  const realTempPath = await fs.realpath(tempFolderPath).catch(() => null);

  if (!realTargetPath) {
    throw new Error("Target folder no longer exists.");
  }

  if (!realTempPath) {
    throw new Error("Temporary review folder no longer exists.");
  }

  if (path.dirname(realTempPath) !== realTargetPath) {
    throw new Error(
      "Temporary review folder is invalid. It must be inside the selected folder.",
    );
  }

  const tempName = path.basename(realTempPath);
  const snapshot = reviewSnapshots.get(realTempPath);
  if (!snapshot) {
    throw new Error(
      `This review copy can no longer be applied safely. Nothing was changed; delete "${tempName}" and run Organise again.`,
    );
  }

  const current = await snapshotFolder(realTargetPath, tempName);
  const changed = [...current].filter(
    ([filePath, signature]) => snapshot.get(filePath) !== signature,
  );
  const [firstChanged] = changed;
  if (firstChanged) {
    throw new Error(
      `${changed.length} file(s) were added or changed after the review copy was made, such as "${firstChanged[0]}". Nothing was applied; delete "${tempName}" and run Organise again.`,
    );
  }

  const backupPath = await resolveCollisionPath(
    path.join(realTargetPath, `${path.basename(realTargetPath)} originals`),
  );
  const backupName = path.basename(backupPath);
  const movedOut: Array<string> = [];
  const movedIn: Array<string> = [];

  try {
    const originals = await listMovableEntries(realTargetPath, tempName);
    await fs.mkdir(backupPath);

    for (const name of originals) {
      await moveEntry(name, realTargetPath, backupPath);
      movedOut.push(name);
    }

    for (const name of await listMovableEntries(realTempPath)) {
      await moveEntry(name, realTempPath, realTargetPath);
      movedIn.push(name);
    }
  } catch (error: unknown) {
    const isCopyRestored = await moveBack(movedIn, realTargetPath, realTempPath);
    const areOriginalsRestored = await moveBack(
      movedOut,
      backupPath,
      realTargetPath,
    );
    /* Only succeeds when empty, so anything left behind is kept. */
    await fs.rmdir(backupPath).catch(() => {
      return;
    });

    let advice = "Your folder is as it was.";
    if (!isCopyRestored || !areOriginalsRestored) {
      /* A half-restored copy must never be applied: it no longer holds every file. */
      reviewSnapshots.delete(realTempPath);
      advice = `Not everything could be moved back. Nothing was deleted: check "${backupName}" and "${tempName}" inside the folder.`;
    }

    throw new Error(
      `Failed to apply reviewed organisation result: ${normalizeError(error)} ${advice}`,
      { cause: error },
    );
  }

  reviewSnapshots.delete(realTempPath);
  await fs.rmdir(realTempPath).catch(() => {
    return;
  });
  /* The result is already in place, so a refusing Trash leaves the originals here. */
  const isTrashed = await trashItem(backupPath).then(
    () => true,
    () => false,
  );

  return {
    applied: true,
    targetPath: realTargetPath,
    ...(isTrashed ? {} : { originalsFolderPath: backupPath }),
  };
};
