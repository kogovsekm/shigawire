import { app, shell } from "electron";
import electronUpdater from "electron-updater";

import type { AvailableUpdate } from "./types.js";

const RELEASES_PAGE_URL =
  "https://github.com/kogovsekm/shigawire/releases/latest";
const VERSION_PATTERN = /^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]{1,40})?$/;

/** macOS builds are unsigned, so Squirrel.Mac cannot install them in place. */
const canInstallInApp = process.platform !== "darwin";

let pendingCheck: Promise<AvailableUpdate | null> | null = null;

/**
 * @description Asks GitHub whether a newer release exists.
 * @returns The newer release, or null when up to date, unpackaged or unreachable.
 */
const runCheck = async (): Promise<AvailableUpdate | null> => {
  if (!app.isPackaged) {
    return null;
  }

  const { autoUpdater } = electronUpdater;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;

  try {
    const result = await autoUpdater.checkForUpdates();
    if (!result?.isUpdateAvailable) {
      return null;
    }

    const version: unknown = result.updateInfo.version;
    if (typeof version !== "string" || !VERSION_PATTERN.test(version)) {
      return null;
    }

    return { version, action: canInstallInApp ? "install" : "download" };
  } catch (error: unknown) {
    console.warn("Update check failed:", error);
    return null;
  }
};

/**
 * @description Checks for a newer release once per app launch.
 * @returns The same result for every caller during this launch.
 */
export const checkForUpdate = (): Promise<AvailableUpdate | null> => {
  pendingCheck ??= runCheck();
  return pendingCheck;
};

/**
 * @description Downloads and installs the pending release, or opens the releases page where in-app installing is unsupported.
 * @param params Install inputs.
 * @param params.onProgress Receives the download percentage from 0 to 100.
 * @returns Promise that resolves once the releases page is opened. After a successful install the app quits instead.
 * @throws When there is no pending update, or the download or installer launch fails.
 */
export const installUpdate = async ({
  onProgress,
}: {
  onProgress: (percent: number) => void;
}): Promise<void> => {
  const update = await checkForUpdate();
  if (!update) {
    throw new Error("No update is available.");
  }

  if (!canInstallInApp) {
    await shell.openExternal(RELEASES_PAGE_URL);
    return;
  }

  const { autoUpdater } = electronUpdater;
  /**
   * @description Forwards a download progress event as a bounded percentage.
   * @param progress Progress event from the updater.
   * @param progress.percent Downloaded share, from 0 to 100.
   * @returns Nothing.
   */
  const handleProgress = ({ percent }: { percent: number }): void => {
    onProgress(Math.min(100, Math.max(0, Math.round(percent) || 0)));
  };

  autoUpdater.on("download-progress", handleProgress);
  try {
    await autoUpdater.downloadUpdate();
    /** Installer launch failures only surface as events; success quits the app. */
    await new Promise<never>((_resolve, reject) => {
      autoUpdater.once("error", reject);
      autoUpdater.quitAndInstall(true, true);
    });
  } finally {
    autoUpdater.off("download-progress", handleProgress);
  }
};
