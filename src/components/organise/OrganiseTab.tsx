import { useEffect, useRef, useState } from "react";
import { FileText, RotateCcw } from "lucide-react";

import type {
  OrganiseRequest,
  PostProcessSummary,
  ProgressUpdate,
} from "../../types/electronApi";
import OrganiseReportDialog from "../OrganiseReportDialog";
import { RunLog } from "../RunLog";
import type { LogEntry } from "../RunLog";
import { OrganiseWizard } from "./OrganiseWizard";

const MAX_LOG_ENTRIES = 250;
const IDLE_STATUS = "Select a folder to organise";

/**
 * @description Builds a log entry.
 * @param level Severity.
 * @param message Text to show.
 * @returns The entry.
 */
const createLog = (level: LogEntry["level"], message: string): LogEntry => {
  return {
    id: crypto.randomUUID(),
    text: `[${level.toUpperCase()}] ${message}`,
    level,
  };
};

/**
 * @description Returns a readable message for anything thrown.
 * @param error Thrown value.
 * @param fallback Message for non-errors.
 * @returns Message.
 */
const toMessage = (error: unknown, fallback: string): string => {
  return error instanceof Error ? error.message : fallback;
};

type OrganiseTabProps = {
  theme: "dark" | "light";
  onBusyChange: (isBusy: boolean) => void;
  onPendingReviewChange: (isPending: boolean) => void;
  requestConfirmation: (params: {
    title: string;
    message: string;
    confirmLabel: string;
    cancelLabel: string;
  }) => Promise<boolean>;
};

/**
 * @description The Organise tab: the wizard plus the progress, log and report of its runs.
 * @param props Component props.
 * @param props.theme Active colour theme.
 * @param props.onBusyChange Reports when files are being changed.
 * @param props.onPendingReviewChange Reports whether a review copy awaits applying.
 * @param props.requestConfirmation Asks the user to confirm.
 * @returns The tab content.
 */
export const OrganiseTab = ({
  theme,
  onBusyChange,
  onPendingReviewChange,
  requestConfirmation,
}: OrganiseTabProps) => {
  const [folder, setFolder] = useState<string | null>(null);
  const [lastFolder, setLastFolder] = useState<string | null>(null);
  const [jsonCount, setJsonCount] = useState(0);
  const [wizardKey, setWizardKey] = useState(0);
  const [isRunning, setIsRunning] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [summary, setSummary] = useState<PostProcessSummary | null>(null);
  const [isReportOpen, setIsReportOpen] = useState(false);
  const [statusText, setStatusText] = useState(IDLE_STATUS);
  const [warningText, setWarningText] = useState<string | null>(null);
  const [logs, setLogs] = useState<Array<LogEntry>>([]);
  const [progress, setProgress] = useState<ProgressUpdate | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  const pickedFolderRef = useRef<string | null>(null);

  const isLightTheme = theme === "light";
  const percent =
    progress && progress.total > 0
      ? Math.round((progress.processed / progress.total) * 100)
      : 0;

  /**
   * @description Appends log entries, keeping the newest.
   * @param entries Entries to add.
   * @returns Nothing.
   */
  const addLogs = (...entries: Array<LogEntry>): void => {
    setLogs((current) => [...current, ...entries].slice(-MAX_LOG_ENTRIES));
  };

  /** Synchronises with progress events sent by the main process. */
  useEffect(() => {
    return window.takeoutApi?.onOrganiseProgress?.((update) => {
      setProgress(update);
      setLogs((current) =>
        [...current, createLog(update.level, update.message)].slice(
          -MAX_LOG_ENTRIES,
        ),
      );
      setStatusText(
        `Organising ${update.processed}/${update.total}: ${update.currentFile || "organising"}`,
      );
    });
  }, []);

  /* Keeps the newest log line in view. */
  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [logs]);

  /**
   * @description Opens the folder picker and checks the folder for Takeout .json files.
   * @returns Promise that resolves after selection handling completes.
   */
  const handlePickFolder = async (): Promise<void> => {
    setWarningText(null);
    const api = window.takeoutApi;
    if (!api) {
      setWarningText("Desktop API is unavailable.");
      return;
    }

    try {
      const picked = await api.selectFolder(
        "Select Folder to Organise",
        lastFolder ?? undefined,
      );
      if (!picked) {
        return;
      }

      pickedFolderRef.current = picked;
      setFolder(picked);
      setLastFolder(picked);
      setJsonCount(0);
      /* The last run's outcome belongs to the folder it ran on. */
      setProgress(null);
      setStatusText("Ready to organise");
      addLogs(createLog("info", `Selected folder to organise: ${picked}`));

      const preview = await api.previewOrganise({
        targetPath: picked,
        recipe: {
          dates: "keep",
          arrange: "keep",
          split: { kind: "none" },
          removeEmptyFolders: false,
          reviewCopy: false,
        },
      });
      if (pickedFolderRef.current === picked) {
        setJsonCount(preview.jsonCount);
      }
    } catch (error: unknown) {
      setWarningText(toMessage(error, "Could not read the selected folder."));
    }
  };

  /**
   * @description Runs the chosen recipe and reports the outcome.
   * @param request Folder and recipe.
   * @returns Whether the run finished.
   */
  const handleStart = async (request: OrganiseRequest): Promise<boolean> => {
    setWarningText(null);
    setSummary(null);
    setIsRunning(true);
    onBusyChange(true);
    setStatusText("Starting organisation…");
    setProgress(null);

    try {
      const result = await window.takeoutApi.postProcessFolder(request);
      const { report } = result;
      const seconds = (result.durationMs / 1000).toFixed(1);
      const dated = report.timestampSyncReport?.successCount ?? 0;
      setSummary(result);
      setIsReportOpen(true);
      onPendingReviewChange(Boolean(report.tempFolderPath));
      setStatusText(
        `Done. ${report.movedFilesCount} files moved, ${dated} dated in ${seconds}s.`,
      );
      setProgress({
        processed: 1,
        total: 1,
        currentFile: null,
        level: "info",
        message: "Organisation complete",
      });
      addLogs(
        createLog(
          "info",
          `Moved ${report.movedFilesCount} files, removed ${report.removedFoldersCount} empty folders.`,
        ),
        ...result.warnings
          .slice(-MAX_LOG_ENTRIES)
          .map((warning) => createLog("warn", warning)),
      );
      return true;
    } catch (error: unknown) {
      const message = toMessage(error, "Unexpected organisation error");
      setWarningText(message);
      setStatusText("Organisation failed.");
      addLogs(createLog("error", message));
      return false;
    } finally {
      setIsRunning(false);
      onBusyChange(false);
    }
  };

  /**
   * @description Replaces the folder's contents with the reviewed copy after confirmation.
   * @returns Promise that resolves when applying ends.
   */
  const handleApplyReview = async (): Promise<void> => {
    const tempFolderPath = summary?.report.tempFolderPath;
    if (!summary || !tempFolderPath) {
      return;
    }

    const confirmed = await requestConfirmation({
      title: "Apply Reviewed Result?",
      message:
        "Apply the reviewed temporary organisation result to the selected folder? This replaces the folder contents and moves the original files to the Trash.",
      confirmLabel: "Apply",
      cancelLabel: "Cancel",
    });
    if (!confirmed) {
      return;
    }

    setWarningText(null);
    setIsApplying(true);
    onBusyChange(true);
    try {
      const result = await window.takeoutApi.finalizeTempOrganise({
        targetPath: summary.report.targetPath,
        tempFolderPath,
      });
      if (result.applied) {
        const report = { ...summary.report, targetPath: result.targetPath };
        delete report.tempFolderPath;
        setSummary({ ...summary, report });
        onPendingReviewChange(false);
        setStatusText("Reviewed organisation result applied.");
        addLogs(
          createLog(
            "info",
            `Reviewed organisation result applied to ${result.targetPath}`,
          ),
        );
        if (result.originalsFolderPath) {
          const message = `The originals could not be moved to the Trash. They are in "${result.originalsFolderPath}"; move or delete that folder before organising again.`;
          setWarningText(message);
          addLogs(createLog("warn", message));
        }
      }
    } catch (error: unknown) {
      const message = toMessage(
        error,
        "Failed to apply reviewed organisation result.",
      );
      setWarningText(message);
      addLogs(createLog("error", message));
    } finally {
      setIsApplying(false);
      onBusyChange(false);
    }
  };

  /**
   * @description Clears the finished run so another folder can be organised.
   * @returns Nothing.
   */
  const handleReset = (): void => {
    pickedFolderRef.current = null;
    setFolder(null);
    setJsonCount(0);
    setSummary(null);
    setIsReportOpen(false);
    setWarningText(null);
    setProgress(null);
    setLogs([]);
    setStatusText(IDLE_STATUS);
    setWizardKey((current) => current + 1);
    onPendingReviewChange(false);
  };

  const buttonClassName = `inline-flex items-center justify-center gap-2 rounded-2xl border px-4 py-3 font-display text-lg font-semibold transition ${isLightTheme ? "border-[#b47a52]/35 bg-[#fdfaf8]/90 text-[#4b3a2d] hover:border-[#ba610d]/58" : "border-brand-mid/30 bg-[#1f2235]/75 text-[#d5d9e4] hover:border-brand-end/60"}`;

  return (
    <>
      <OrganiseWizard
        key={wizardKey}
        theme={theme}
        isLocked={isRunning || isApplying || summary !== null}
        folder={folder}
        jsonCount={jsonCount}
        onPickFolder={() => {
          void handlePickFolder();
        }}
        onStart={handleStart}
      />

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div
          className={`rounded-2xl border px-4 py-3 sm:col-span-2 ${isLightTheme ? "border-[#b47a52]/35 bg-[#fdfaf8]/90" : "border-brand-mid/30 bg-[#1f2235]/75"}`}
        >
          <p
            className={`font-body text-sm ${isLightTheme ? "text-[#9a5927]" : "text-brand-mid/85"}`}
          >
            Status
          </p>
          <p
            className={`truncate font-body text-base ${isLightTheme ? "text-[#4b3a2d]" : "text-[#d5d9e4]"}`}
          >
            {statusText}
          </p>
        </div>
        {summary && !isApplying ? (
          <>
            <button type="button" onClick={handleReset} className={buttonClassName}>
              <RotateCcw className="h-5 w-5" aria-hidden="true" />
              Organise another folder
            </button>
            <button
              type="button"
              onClick={() => {
                setIsReportOpen(true);
              }}
              className={buttonClassName}
            >
              <FileText className="h-5 w-5" aria-hidden="true" />
              View organise report
            </button>
          </>
        ) : null}
      </div>

      <RunLog
        percent={percent}
        warningText={warningText}
        logs={logs}
        logRef={logRef}
        isLightTheme={isLightTheme}
      />

      {summary ? (
        <OrganiseReportDialog
          open={isReportOpen}
          onOpenChange={setIsReportOpen}
          summary={summary}
          onApplyTempReview={handleApplyReview}
          isApplyingTempReview={isApplying}
          theme={theme}
        />
      ) : null}
    </>
  );
};
