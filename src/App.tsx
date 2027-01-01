import { useEffect, useRef, useState } from "react";

declare const __APP_VERSION__: string;
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  CircleAlert,
  FileText,
  FolderOpen,
  Info,
  Layers2,
  LoaderCircle,
  Moon,
  Rocket,
  RotateCcw,
  Sun,
  TriangleAlert,
  Wrench,
} from "lucide-react";

import { OrganiseTab } from "./components/organise/OrganiseTab";
import ProcessReportDialog from "./components/ProcessReportDialog";
import { RunLog } from "./components/RunLog";
import type { LogEntry } from "./components/RunLog";
import { Accordion, AccordionItem } from "./components/ui/Accordion";
import { UpdateCenter } from "./components/UpdateCenter";
import type {
  ProcessOptions,
  ProcessSummary,
  ProgressUpdate,
} from "./types/electronApi";


type ThemeMode = "dark" | "light";
type TabId = "repair" | "organise";
type Toast = { id: string; message: string };

type ConfirmationDialogState = {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
};

const THEME_STORAGE_KEY = "shigawire-theme";
const PROCESS_ABORTED_MESSAGE = "Processing aborted by user.";
const IDLE_PROGRESS: ProgressUpdate = {
  processed: 0,
  total: 0,
  currentFile: null,
  level: "info",
  message: "",
};



/**
 * @description Main desktop interface for selecting a Google Takeout folder, toggling processing options, and tracking progress.
 * @returns Rendered app shell with controls, warnings, progress bar, and live logs.
 */
const App = () => {
  const desktopApi =
    typeof window !== "undefined" ? window.takeoutApi : undefined;
  const hasDesktopApi =
    typeof desktopApi?.validatePaths === "function" &&
    typeof desktopApi?.onProgress === "function" &&
    typeof desktopApi.selectFolder === "function" &&
    typeof desktopApi.processFolder === "function" &&
    typeof desktopApi.finalizeTempOrganise === "function" &&
    typeof desktopApi.abortProcess === "function" &&
    typeof desktopApi.openFolder === "function" &&
    typeof desktopApi.saveReport === "function";
  const [selectedInputFolder, setSelectedInputFolder] = useState<string | null>(
    null,
  );
  const [selectedOutputFolder, setSelectedOutputFolder] = useState<
    string | null
  >(null);
  const [lastInputFolder, setLastInputFolder] = useState<string | null>(null);
  const [lastOutputFolder, setLastOutputFolder] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isAbortRequested, setIsAbortRequested] = useState(false);
  const [isReportOpen, setIsReportOpen] = useState(false);
  const [completedSummary, setCompletedSummary] =
    useState<ProcessSummary | null>(null);
  const [statusText, setStatusText] = useState("Ready to start");
  const [warningText, setWarningText] = useState<string | null>(
    hasDesktopApi
      ? null
      : "Electron bridge is unavailable. Start the desktop app with npm run dev.",
  );
  const [logs, setLogs] = useState<Array<LogEntry>>([]);
  const [progress, setProgress] = useState<ProgressUpdate>(IDLE_PROGRESS);

  const [options, setOptions] = useState<ProcessOptions>({
    ignoreZeroCoordinates: true,
    matchVariantSidecars: true,
  });
  const [pathWarnings, setPathWarnings] = useState<
    Array<{ type: string; message: string }>
  >([]);
  const logsContainerRef = useRef<HTMLDivElement | null>(null);

  // ── Tab + cross-tab locking ────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<TabId>("organise");
  const [activeJob, setActiveJob] = useState<TabId | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [confirmationDialog, setConfirmationDialog] =
    useState<ConfirmationDialogState | null>(null);
  const confirmationResolverRef = useRef<((confirmed: boolean) => void) | null>(
    null,
  );

  const [hasPendingReview, setHasPendingReview] = useState(false);
  const [isInfoOpen, setIsInfoOpen] = useState(false);
  const infoButtonRef = useRef<HTMLButtonElement | null>(null);
  const [isThemePinned, setIsThemePinned] = useState<boolean>(() => {
    if (typeof window === "undefined") {
      return false;
    }

    const storedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    return storedTheme === "dark" || storedTheme === "light";
  });
  const [theme, setTheme] = useState<ThemeMode>(() => {
    if (typeof window === "undefined") {
      return "dark";
    }

    const storedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (storedTheme === "dark" || storedTheme === "light") {
      return storedTheme;
    }

    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  });

  const isLightTheme = theme === "light";

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-theme", theme);
    root.style.colorScheme = theme;
  }, [theme]);

  useEffect(() => {
    if (isThemePinned || typeof window === "undefined") {
      return () => {
        return;
      };
    }

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const onSystemThemeChange = (event: MediaQueryListEvent): void => {
      setTheme(event.matches ? "dark" : "light");
    };

    mediaQuery.addEventListener("change", onSystemThemeChange);
    return () => {
      mediaQuery.removeEventListener("change", onSystemThemeChange);
    };
  }, [isThemePinned]);

  useEffect(() => {
    if (!hasDesktopApi) {
      return () => {
        return;
      };
    }

    const unsubscribe = desktopApi.onProgress((update) => {
      setProgress(update);
      setLogs((current) => {
        const next = [
          ...current,
          {
            id: crypto.randomUUID(),
            text: `[${update.level.toUpperCase()}] ${update.message}`,
            level: update.level,
          },
        ];

        return next.slice(-250);
      });

      const hasFile =
        typeof update.currentFile === "string" && update.currentFile.length > 0;
      const current = hasFile ? update.currentFile : "processing";
      setStatusText(
        `Processing ${update.processed}/${update.total}: ${current}`,
      );
    });

    return () => {
      unsubscribe();
    };
  }, [desktopApi, hasDesktopApi]);

  useEffect(() => {
    if (isProcessing || completedSummary) {
      return;
    }

    if (!selectedInputFolder && !selectedOutputFolder) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStatusText("Missing input and destination folders to proceed");
      return;
    }

    if (!selectedInputFolder) {
      setStatusText("Waiting on input folder");
      return;
    }

    if (!selectedOutputFolder) {
      setStatusText("Waiting on target destination folder");
      return;
    }

    setStatusText("Ready to start processing");
  }, [
    completedSummary,
    isProcessing,
    selectedInputFolder,
    selectedOutputFolder,
  ]);

  useEffect(() => {
    if (!logsContainerRef.current) {
      return;
    }

    logsContainerRef.current.scrollTop = logsContainerRef.current.scrollHeight;
  }, [logs]);

  // Validate repair tab paths for safety warnings.
  useEffect(() => {
    if (!hasDesktopApi || !selectedInputFolder || !selectedOutputFolder) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPathWarnings([]);
      return;
    }

    const validatePaths = async (): Promise<void> => {
      try {
        const result = await desktopApi.validatePaths(
          selectedInputFolder,
          selectedOutputFolder,
        );
        setPathWarnings(result.errors);
      } catch {
        // Silently ignore validation errors
        setPathWarnings([]);
      }
    };

    void validatePaths();
  }, [desktopApi, hasDesktopApi, selectedInputFolder, selectedOutputFolder]);

  /**
   * @description Shows a temporary dismissing toast notification.
   * @param message Message to display.
   * @returns Nothing.
   */
  const showToast = (message: string): void => {
    const id = crypto.randomUUID();
    setToast({ id, message });
    setTimeout(() => {
      setToast((current) => (current?.id === id ? null : current));
    }, 4000);
  };

  const requestConfirmation = async (
    params: Omit<ConfirmationDialogState, "open">,
  ): Promise<boolean> => {
    return await new Promise<boolean>((resolve) => {
      confirmationResolverRef.current = resolve;
      setConfirmationDialog({
        open: true,
        title: params.title,
        message: params.message,
        confirmLabel: params.confirmLabel,
        cancelLabel: params.cancelLabel,
      });
    });
  };

  const resolveConfirmation = (confirmed: boolean): void => {
    const resolver = confirmationResolverRef.current;
    confirmationResolverRef.current = null;
    setConfirmationDialog(null);
    if (resolver) {
      resolver(confirmed);
    }
  };

  const getCriticalPathWarnings = (
    warnings: Array<{ type: string; message: string }>,
  ): Array<{ type: string; message: string }> => {
    return warnings.filter((warning) => warning.type !== "nonEmpty");
  };

  const validateRepairPaths = async (
    inputPath: string,
    outputPath: string,
  ): Promise<Array<{ type: string; message: string }>> => {
    if (!hasDesktopApi) {
      return [];
    }

    const result = await desktopApi.validatePaths(inputPath, outputPath);
    return result.errors;
  };

  const refreshRepairPathWarnings = async (
    inputPath: string,
    outputPath: string,
  ): Promise<Array<{ type: string; message: string }>> => {
    const errors = await validateRepairPaths(inputPath, outputPath);
    setPathWarnings(errors);
    return errors;
  };

  /**
   * @description Switches to the given tab, or shows a toast if a job is running on another tab.
   * @param tab Target tab identifier.
   * @returns Nothing.
   */
  const handleTabClick = (tab: TabId): void => {
    if (activeJob !== null && tab !== activeTab) {
      const jobLabel =
        activeJob === "repair" ? "Google Takeout Manager" : "Organise";
      showToast(
        `${jobLabel} is currently running. Please wait until it finishes before switching tabs.`,
      );
      return;
    }

    setActiveTab(tab);
  };

  /**
   * @description Opens the native folder picker and stores selected source folder path.
   * @returns Promise that resolves after selection handling completes.
   */
  const handleInputFolderSelect = async (): Promise<void> => {
    setWarningText(null);
    if (!hasDesktopApi) {
      setWarningText("Desktop API is unavailable.");
      return;
    }

    const picked = await desktopApi.selectFolder(
      "Select Source Takeout Folder",
      lastInputFolder ?? selectedInputFolder ?? undefined,
    );
    if (picked) {
      let nextOutputFolder = selectedOutputFolder;

      if (selectedOutputFolder) {
        const validationErrors = await validateRepairPaths(
          picked,
          selectedOutputFolder,
        );
        const criticalWarnings = getCriticalPathWarnings(validationErrors);

        if (criticalWarnings.length > 0) {
          nextOutputFolder = null;
          setSelectedOutputFolder(null);
          setPathWarnings([]);
          setWarningText(
            `${criticalWarnings.map((warning) => warning.message).join(" ")} The output folder selection was cleared.`,
          );
          setLogs((current) => {
            return [
              ...current,
              {
                id: crypto.randomUUID(),
                text: `[WARN] Cleared output folder because it conflicts with the selected input folder: ${picked}`,
                level: "warn",
              },
            ];
          });
        } else {
          setPathWarnings(validationErrors);
        }
      }

      setCompletedSummary(null);
      setIsReportOpen(false);
      setProgress(IDLE_PROGRESS);
      setSelectedInputFolder(picked);
      setLastInputFolder(picked);
      setLogs((current) => {
        return [
          ...current,
          {
            id: crypto.randomUUID(),
            text: `[INFO] Selected input folder: ${picked}`,
            level: "info",
          },
          ...(nextOutputFolder === null && selectedOutputFolder
            ? [
                {
                  id: crypto.randomUUID(),
                  text: `[WARN] Output folder deselected after selecting conflicting input folder.`,
                  level: "warn" as const,
                },
              ]
            : []),
        ];
      });
    }
  };

  /**
   * @description Opens the native folder picker and stores selected destination folder path.
   * @returns Promise that resolves after selection handling completes.
   */
  const handleOutputFolderSelect = async (): Promise<void> => {
    setWarningText(null);
    if (!hasDesktopApi) {
      setWarningText("Desktop API is unavailable.");
      return;
    }

    const picked = await desktopApi.selectFolder(
      "Select Repaired Output Folder",
      lastOutputFolder ?? selectedOutputFolder ?? undefined,
    );
    if (picked) {
      if (selectedInputFolder) {
        const validationErrors = await validateRepairPaths(
          selectedInputFolder,
          picked,
        );
        const criticalWarnings = getCriticalPathWarnings(validationErrors);

        if (criticalWarnings.length > 0) {
          setSelectedOutputFolder(null);
          setPathWarnings([]);
          setWarningText(
            criticalWarnings.map((warning) => warning.message).join(" "),
          );
          setLogs((current) => {
            return [
              ...current,
              {
                id: crypto.randomUUID(),
                text: `[WARN] Rejected output folder because it conflicts with the selected input folder: ${picked}`,
                level: "warn",
              },
            ];
          });
          return;
        }

        setPathWarnings(validationErrors);
      }

      setCompletedSummary(null);
      setIsReportOpen(false);
      setProgress(IDLE_PROGRESS);
      setSelectedOutputFolder(picked);
      setLastOutputFolder(picked);
      setLogs((current) => {
        return [
          ...current,
          {
            id: crypto.randomUUID(),
            text: `[INFO] Selected destination folder: ${picked}`,
            level: "info",
          },
        ];
      });
    }
  };

  /**
   * @description Toggles one processing option checkbox.
   * @param key Option key to toggle.
   * @returns Nothing.
   */
  const handleOptionToggle = async (
    key: keyof ProcessOptions,
  ): Promise<void> => {
    if (key === "ignoreZeroCoordinates" && options.ignoreZeroCoordinates) {
      const confirmed = await requestConfirmation({
        title: "Disable 0,0 Filtering?",
        message:
          "By default, 0,0 coordinates are ignored. Turning this off will write 0,0 as valid coordinates into your files.",
        confirmLabel: "Disable filter",
        cancelLabel: "Keep enabled",
      });
      if (!confirmed) {
        return;
      }
    }

    setOptions((current) => {
      if (key === "ignoreZeroCoordinates") {
        return {
          ...current,
          ignoreZeroCoordinates: !current.ignoreZeroCoordinates,
        };
      }

      return {
        ...current,
        [key]: !current[key],
      };
    });
  };

  /**
   * @description Validates state and starts folder processing through the Electron bridge.
   * @returns Promise that resolves when processing call completes.
   */
  const handleStartProcessing = async (): Promise<void> => {
    setWarningText(null);

    if (!selectedInputFolder) {
      setWarningText(
        "No input folder selected. Please choose a Google Takeout folder.",
      );
      return;
    }

    if (!selectedOutputFolder) {
      setWarningText(
        "No destination folder selected. Please choose an output folder.",
      );
      return;
    }

    const currentPathWarnings = await refreshRepairPathWarnings(
      selectedInputFolder,
      selectedOutputFolder,
    );

    // Check for critical path validation errors
    const criticalPathErrors = getCriticalPathWarnings(currentPathWarnings);
    if (criticalPathErrors.length > 0) {
      setWarningText(
        `Cannot proceed: ${criticalPathErrors.map((e) => e.message).join(" ")}`,
      );
      return;
    }

    // Show confirmation if non-empty output folder
    const nonEmptyWarning = currentPathWarnings.find(
      (warning) => warning.type === "nonEmpty",
    );
    if (nonEmptyWarning) {
      const confirmed = await requestConfirmation({
        title: "Output Folder Not Empty",
        message: `${nonEmptyWarning.message} Continue anyway?`,
        confirmLabel: "Continue",
        cancelLabel: "Cancel",
      });
      if (!confirmed) {
        return;
      }
    }

    if (!hasDesktopApi) {
      setWarningText("Desktop API is unavailable.");
      return;
    }

    setIsProcessing(true);
    setIsAbortRequested(false);
    setActiveJob("repair");
    setIsReportOpen(false);
    setCompletedSummary(null);
    setStatusText("Starting processing...");
    setProgress(IDLE_PROGRESS);
    setLogs([
      {
        id: crypto.randomUUID(),
        text: "[INFO] Processing started",
        level: "info",
      },
    ]);

    try {
      const summary = await desktopApi.processFolder({
        inputPath: selectedInputFolder,
        outputPath: selectedOutputFolder,
        options,
      });

      const roundedSeconds = (summary.durationMs / 1000).toFixed(1);
      setCompletedSummary(summary);
      setIsReportOpen(true);
      const postRunWarnings = await refreshRepairPathWarnings(
        selectedInputFolder,
        selectedOutputFolder,
      );
      const postRunNonEmptyWarning = postRunWarnings.find(
        (warning) => warning.type === "nonEmpty",
      );
      if (postRunNonEmptyWarning) {
        setWarningText(postRunNonEmptyWarning.message);
      }
      setProgress({
        processed: summary.processed,
        total: summary.total,
        currentFile: null,
        level: "info",
        message: "Processing complete",
      });
      setStatusText(
        `Done. ${summary.processed}/${summary.total} files processed in ${roundedSeconds}s.`,
      );
      setLogs((current) => {
        const next: Array<LogEntry> = [
          ...current,
          {
            id: crypto.randomUUID(),
            text: `[INFO] Removed ${summary.jsonRemoved} JSON sidecar files.`,
            level: "info",
          },
        ];

        for (const warning of summary.warnings) {
          next.push({
            id: crypto.randomUUID(),
            text: `[WARN] ${warning}`,
            level: "warn",
          });
        }

        return next.slice(-250);
      });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Unexpected processing error";
      const wasAborted = message === PROCESS_ABORTED_MESSAGE;
      setWarningText(wasAborted ? null : message);
      setStatusText(wasAborted ? "Processing aborted." : "Processing failed.");
      setLogs((current) => {
        const next: Array<LogEntry> = [
          ...current,
          {
            id: crypto.randomUUID(),
            text: wasAborted
              ? `[WARN] ${PROCESS_ABORTED_MESSAGE}`
              : `[ERROR] ${message}`,
            level: wasAborted ? "warn" : "error",
          },
        ];

        return next;
      });
    } finally {
      setIsProcessing(false);
      setIsAbortRequested(false);
      setActiveJob(null);
    }
  };

  /**
   * @description Requests cancellation for the active repair run.
   * @returns Promise that resolves after the abort request is sent.
   */
  const handleAbortProcessing = async (): Promise<void> => {
    if (!hasDesktopApi || !isProcessing) {
      return;
    }

    setWarningText(null);
    setIsAbortRequested(true);
    setStatusText("Abort requested. Finishing current step...");

    try {
      const aborted = await desktopApi.abortProcess();
      if (!aborted) {
        setIsAbortRequested(false);
        setStatusText("No active repair run to abort.");
        setLogs((current) => {
          const next: Array<LogEntry> = [
            ...current,
            {
              id: crypto.randomUUID(),
              text: "[WARN] No active repair run was found for abort.",
              level: "warn",
            },
          ];

          return next.slice(-250);
        });
        return;
      }

      setLogs((current) => {
        const next: Array<LogEntry> = [
          ...current,
          {
            id: crypto.randomUUID(),
            text: "[WARN] Abort requested by user.",
            level: "warn",
          },
        ];

        return next.slice(-250);
      });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Failed to request abort.";
      setIsAbortRequested(false);
      setWarningText(message);
      setStatusText("Unable to send abort request.");
    }
  };

  /**
   * @description Clears the completed run state so a new queue can be started.
   * @returns Nothing.
   */
  const handleResetQueue = (): void => {
    setLastInputFolder((current) => {
      return selectedInputFolder ?? current;
    });
    setLastOutputFolder((current) => {
      return selectedOutputFolder ?? current;
    });
    setSelectedInputFolder(null);
    setSelectedOutputFolder(null);
    setCompletedSummary(null);
    setIsReportOpen(false);
    setWarningText(null);
    setProgress(IDLE_PROGRESS);
    setLogs([]);
  };

  const percent =
    progress.total > 0
      ? Math.round((progress.processed / progress.total) * 100)
      : 0;
  const isReadyToStartStatus = statusText === "Ready to start processing";
  const canStartNewQueue =
    !isProcessing && completedSummary !== null && percent >= 100;

  /**
   * @description Explains why an update must not start yet.
   * @returns A user-facing reason, or null when nothing is in progress.
   */
  const getUpdateBlockedReason = (): string | null => {
    if (activeJob === "repair") {
      return "A repair run is in progress.";
    }
    if (activeJob === "organise") {
      return "An organise run is in progress.";
    }
    if (hasPendingReview) {
      return "A reviewed organise result is waiting to be applied.";
    }
    return null;
  };

  const handleThemeToggle = (): void => {
    setTheme((current) => {
      const next = current === "dark" ? "light" : "dark";
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
      return next;
    });
    setIsThemePinned(true);
  };

  return (
    <main className="relative min-h-screen overflow-clip bg-(--app-bg) text-(--app-text)">
      <div className="app-backdrop pointer-events-none absolute inset-0" />
      <div className="space-aurora pointer-events-none absolute inset-0" />
      <div className="space-aurora-secondary pointer-events-none absolute inset-0" />
      <div className="space-stars pointer-events-none absolute inset-0" />
      <div className="relative mx-auto flex min-h-screen w-full max-w-6xl items-start px-4 py-6 sm:px-8">
        <section className="glass-panel w-full animate-rise rounded-3xl border p-4 sm:p-6">
          <header
            className={`mb-5 flex flex-col gap-3 border-b pb-5 sm:flex-row sm:items-end sm:justify-between ${isLightTheme ? "border-[#a4704d]/28" : "border-brand-mid/20"}`}
          >
            <div>
              <p
                className={`font-body text-xs uppercase tracking-[0.25em] ${isLightTheme ? "text-[#9a5929]" : "text-brand-mid/80"}`}
              >
                Photo manager
                <span className="ml-2 normal-case tracking-normal opacity-50">
                  v{__APP_VERSION__}
                </span>
              </p>
              <div className="flex items-center gap-2">
                <h1
                  className={`font-display text-3xl font-semibold sm:text-4xl ${isLightTheme ? "text-[#7a5a1d]" : "text-brand-highlight"}`}
                >
                  Shigawire
                </h1>
                <div className="relative">
                  <button
                    ref={infoButtonRef}
                    type="button"
                    aria-label="How to use this app"
                    onClick={() => {
                      setIsInfoOpen((v) => !v);
                    }}
                    className={`mt-1 rounded-full p-1 transition focus:outline-hidden focus-visible:ring-2 ${isLightTheme ? "text-[#916f2b]/80 hover:bg-[#8b6a2b]/14 hover:text-[#7a5a1d] focus-visible:ring-[#a77f2e]/40" : "text-brand-highlight/70 hover:bg-brand-highlight/10 hover:text-brand-highlight focus-visible:ring-brand-highlight/50"}`}
                  >
                    <Info size={18} strokeWidth={2} />
                  </button>
                  {isInfoOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-40"
                        onClick={() => {
                          setIsInfoOpen(false);
                        }}
                      />
                      <div
                        className={`absolute left-0 top-full z-50 mt-2 w-80 rounded-2xl border p-4 shadow-xl backdrop-blur-md sm:w-96 ${isLightTheme ? "[--help-box:#f7ede3] [--help-text:#5a4a3d] [--help-strong:#33291f] [--help-orange:#9a5929] [--help-coral:#a83f26] [--help-sand:#7f5b1f] [--help-gold:#7a5a1d] [--help-green:#3f6f3b] border-[#9b7b37]/25 bg-[#fdfaf8]/96" : "[--help-box:#1f2235b3] [--help-text:#c4cadad9] [--help-strong:#d5d9e4] [--help-orange:var(--color-brand-mid)] [--help-coral:var(--color-brand-end)] [--help-sand:var(--color-brand-start)] [--help-gold:var(--color-brand-highlight)] [--help-green:#98c379] border-brand-highlight/25 bg-[#171928]/95"}`}
                      >
                        <p
                          className={`mb-3 font-display text-sm font-semibold uppercase tracking-widest ${isLightTheme ? "text-[#8f6d28]" : "text-brand-highlight/80"}`}
                        >
                          Getting started
                        </p>

                        <div className="mb-3 rounded-xl border border-brand-mid/20 bg-(--help-box) p-3">
                          <p className="mb-1.5 font-body text-xs font-semibold uppercase tracking-wider text-(--help-orange)">
                            1 — Prepare your Takeout data
                          </p>
                          <ul className="space-y-1.5 font-body text-xs leading-relaxed text-(--help-text)">
                            <li>
                              • Go to{" "}
                              <span className="text-(--help-sand)">
                                takeout.google.com
                              </span>{" "}
                              and request a download of{" "}
                              <span className="text-(--help-strong)">
                                Google Photos
                              </span>
                              .
                            </li>
                            <li>
                              • Download the archive(s) and{" "}
                              <span className="text-(--help-gold) font-medium">
                                extract them
                              </span>{" "}
                              — do not point the app at a .zip or .tgz file.
                            </li>
                            <li>
                              • The extracted folder typically contains a{" "}
                              <span className="text-(--help-strong)">
                                Google Photos
                              </span>{" "}
                              subfolder with year-based sub‑folders inside.
                            </li>
                            <li>
                              •{" "}
                              <span className="text-(--help-green) font-medium">
                                All child folders are scanned automatically
                              </span>{" "}
                              — you only need to select the top‑level folder.
                            </li>
                          </ul>
                        </div>

                        <div className="rounded-xl border border-brand-end/20 bg-(--help-box) p-3">
                          <p className="mb-1.5 font-body text-xs font-semibold uppercase tracking-wider text-(--help-coral)">
                            2 — Using the app
                          </p>
                          <ol className="space-y-1.5 font-body text-xs leading-relaxed text-(--help-text)">
                            <li>
                              <span className="text-(--help-strong) font-medium">
                                ①
                              </span>{" "}
                              {"In "}
                              <span className="text-(--help-strong)">
                                Google Takeout Manager
                              </span>
                              {", pick your extracted Takeout folder as the source and a second folder as the output."}
                            </li>
                            <li>
                              <span className="text-(--help-strong) font-medium">
                                ②
                              </span>{" "}
                              {"Click "}
                              <span className="text-(--help-strong)">
                                Start Repair Run
                              </span>
                              {". Photos and videos are copied with the information from their .json files."}
                            </li>
                            <li>
                              <span className="text-(--help-strong) font-medium">
                                ③
                              </span>{" "}
                              {"Open "}
                              <span className="text-(--help-strong)">
                                Organise
                              </span>
                              {" and pick the output folder."}
                            </li>
                            <li>
                              <span className="text-(--help-strong) font-medium">
                                ④
                              </span>{" "}
                              {"Step through dates, arranging and splitting. Skip whatever you do not need."}
                            </li>
                            <li>
                              <span className="text-(--help-strong) font-medium">
                                ⑤
                              </span>{" "}
                              {"Check the preview, then click "}
                              <span className="text-(--help-strong)">
                                Start Organising
                              </span>
                              {"."}
                            </li>
                          </ol>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setIsInfoOpen(false);
                          }}
                          className={`mt-3 w-full rounded-xl border py-1.5 font-body text-xs transition ${isLightTheme ? "border-[#b27244]/35 text-[#955d35] hover:border-[#955d35]/55 hover:text-[#7f4f2c]" : "border-brand-start/20 text-brand-start/70 hover:border-brand-start/40 hover:text-brand-start"}`}
                        >
                          Close
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
            <div className="flex items-start gap-3 sm:items-end">
              <p
                className={`max-w-sm font-body text-sm ${isLightTheme ? "text-[#6b5849]" : "text-[#c4cada]/80"}`}
              >
                Repair and organise your photo library, entirely on your own
                computer.
              </p>
              <UpdateCenter
                theme={theme}
                blockedReason={getUpdateBlockedReason()}
              />
              <button
                type="button"
                onClick={handleThemeToggle}
                aria-label={
                  theme === "dark"
                    ? "Switch to light theme"
                    : "Switch to dark theme"
                }
                title={
                  theme === "dark"
                    ? "Switch to light theme"
                    : "Switch to dark theme"
                }
                className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition focus:outline-hidden focus-visible:ring-2 ${isLightTheme ? "border-[#a87049]/35 bg-[#fcf7f3]/90 text-[#905f3e] hover:border-[#8a5733] hover:bg-[#faf2ec] focus-visible:ring-[#9b6641]/45" : "border-brand-mid/35 bg-[#1e2133]/88 text-[#cdd1df] hover:border-brand-start/70 hover:bg-[#252940] focus-visible:ring-brand-start/45"}`}
              >
                {theme === "dark" ? (
                  <Sun className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Moon className="h-5 w-5" aria-hidden="true" />
                )}
              </button>
            </div>
          </header>

          {/* ── Tab bar ──────────────────────────────────────────────────── */}
          <div
            className={`mt-4 flex rounded-2xl border p-1 ${isLightTheme ? "border-[#b47a52]/30 bg-[#faf3ee]" : "border-brand-mid/20 bg-[#1b1d2d]/70"}`}
          >
            <button
              type="button"
              onClick={() => {
                handleTabClick("organise");
              }}
              className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 font-display text-base font-semibold transition focus:outline-hidden focus-visible:ring-2 ${
                activeTab === "organise"
                  ? isLightTheme
                    ? "border border-[#b47a52]/25 bg-white text-[#4b3a2d] shadow-xs"
                    : "border border-brand-mid/25 bg-[#24273c] text-white shadow-xs"
                  : isLightTheme
                    ? "text-[#6e5a4a] hover:text-[#4b3a2d]"
                    : "text-[#a0a8c2]/75 hover:text-[#d5d9e4]"
              } focus-visible:ring-brand-start/45`}
            >
              <Layers2 className="h-4 w-4" aria-hidden="true" />
              Organise
            </button>
            <button
              type="button"
              onClick={() => {
                handleTabClick("repair");
              }}
              className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 font-display text-base font-semibold transition focus:outline-hidden focus-visible:ring-2 ${
                activeTab === "repair"
                  ? isLightTheme
                    ? "border border-[#b47a52]/25 bg-white text-[#4b3a2d] shadow-xs"
                    : "border border-brand-mid/25 bg-[#24273c] text-white shadow-xs"
                  : isLightTheme
                    ? "text-[#6e5a4a] hover:text-[#4b3a2d]"
                    : "text-[#a0a8c2]/75 hover:text-[#d5d9e4]"
              } focus-visible:ring-brand-start/45`}
            >
              <Wrench className="h-4 w-4" aria-hidden="true" />
              Google Takeout Manager
            </button>
          </div>

          {/* ── Repair tab ───────────────────────────────────────────────── */}
          {activeTab === "repair" && (
            <>
              <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[1.1fr_0.9fr]">
                <div className="space-y-4">
                  <button
                    type="button"
                    onClick={() => {
                      void handleInputFolderSelect();
                    }}
                    disabled={isProcessing}
                    className={`group w-full rounded-2xl border px-4 py-4 text-left transition disabled:cursor-not-allowed disabled:opacity-60 ${isLightTheme ? "border-[#b47a52]/35 bg-[#fdfaf8]/88 hover:border-[#ba610d]/58 hover:bg-[#faf3ee]" : "border-brand-mid/25 bg-[#24273c]/70 hover:border-brand-end/65 hover:bg-[#292d47]/85"}`}
                  >
                    <p
                      className={`inline-flex items-center gap-2 font-display text-lg ${isLightTheme ? "text-[#7a5a1d]" : "text-brand-highlight"}`}
                    >
                      <FolderOpen className="h-5 w-5" aria-hidden="true" />
                      Select Source Folder
                    </p>
                    <p
                      className={`mt-1 truncate font-body text-sm ${isLightTheme ? "text-[#6e5a4a]" : "text-[#a0a8c2]/85"}`}
                    >
                      {selectedInputFolder
                        ? selectedInputFolder
                        : "No source folder selected"}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      void handleOutputFolderSelect();
                    }}
                    disabled={isProcessing}
                    className={`group w-full rounded-2xl border px-4 py-4 text-left transition disabled:cursor-not-allowed disabled:opacity-60 ${isLightTheme ? "border-[#b47a52]/35 bg-[#fdfaf8]/88 hover:border-[#ba610d]/58 hover:bg-[#faf3ee]" : "border-brand-mid/25 bg-[#24273c]/70 hover:border-brand-end/65 hover:bg-[#292d47]/85"}`}
                  >
                    <p
                      className={`inline-flex items-center gap-2 font-display text-lg ${isLightTheme ? "text-[#7a5a1d]" : "text-brand-highlight"}`}
                    >
                      <FolderOpen className="h-5 w-5" aria-hidden="true" />
                      Select Output Folder
                    </p>
                    <p
                      className={`mt-1 truncate font-body text-sm ${isLightTheme ? "text-[#6e5a4a]" : "text-[#a0a8c2]/85"}`}
                    >
                      {selectedOutputFolder
                        ? selectedOutputFolder
                        : "No output folder selected"}
                    </p>
                  </button>
                </div>

                <aside
                  className={`rounded-2xl border p-3 ${isLightTheme ? "border-[#c16c28]/35 bg-[#fcf8f5]/92" : "border-brand-end/35 bg-[#1f2235]/70"}`}
                >
                  <p
                    className={`mb-2 px-1 font-body text-xs uppercase tracking-[0.2em] ${isLightTheme ? "text-[#ac5c17]" : "text-brand-end/90"}`}
                  >
                    Repair actions
                  </p>
                  <Accordion theme={theme}>
                    <AccordionItem
                      value="processing-options"
                      title="Repair options"
                      theme={theme}
                    >
                      <div className="grid grid-cols-1 gap-3">
                        <label
                          className={`option-row ${isProcessing ? "cursor-not-allowed opacity-70" : "cursor-pointer"}`}
                        >
                          <input
                            type="checkbox"
                            className="peer sr-only"
                            checked={options.ignoreZeroCoordinates}
                            onChange={() => {
                              void handleOptionToggle("ignoreZeroCoordinates");
                            }}
                            disabled={isProcessing}
                          />
                          <span
                            className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border text-transparent shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-brand-start)_22%,transparent)] transition peer-checked:border-brand-start/90 peer-checked:bg-linear-to-br peer-checked:from-brand-start peer-checked:via-brand-mid peer-checked:to-brand-end peer-checked:text-brand-ink peer-focus-visible:ring-2 ${isLightTheme ? "border-[#ae754d]/45 bg-[#fcf6f3] peer-focus-visible:ring-[#c9722e]/45" : "border-brand-mid/45 bg-[#1a1c2c]/85 peer-focus-visible:ring-brand-end/60"}`}
                          >
                            <svg
                              className="h-4 w-4"
                              viewBox="0 0 24 24"
                              fill="none"
                              aria-hidden="true"
                            >
                              <path
                                d="M5 12.5L9.5 17L19 7.5"
                                stroke="currentColor"
                                strokeWidth="2.4"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          </span>
                          <div className="relative ml-0.5 inline-flex items-center gap-2">
                            <span
                              className={`font-body text-lg ${isLightTheme ? "text-[#4b3a2d]" : "text-[#d5d9e4]"}`}
                            >
                              Ignore 0,0 geolocation values
                            </span>
                            <span className="group/geo-zero-help relative inline-flex h-5 w-5 items-center justify-center">
                              <Info
                                className={`h-4 w-4 ${isLightTheme ? "text-[#9e6f4f]" : "text-[#e0aa86]"}`}
                                aria-hidden="true"
                              />
                              <span
                                className={`pointer-events-none absolute left-full top-1/2 z-30 ml-2 w-72 -translate-y-1/2 rounded-xl border p-3 text-left font-body text-xs leading-relaxed opacity-0 shadow-lg transition group-hover/geo-zero-help:opacity-100 ${isLightTheme ? "border-[#b47a52]/35 bg-[#fdfaf8] text-[#614a38]" : "border-brand-mid/30 bg-[#1b1e2e]/95 text-[#c8cddc]"}`}
                              >
                                Google Takeout often stores missing locations as
                                0,0. When this option is on, these placeholder
                                coordinates are ignored so destination files do
                                not receive false GPS positions.
                              </span>
                            </span>
                          </div>
                        </label>

                        <label
                          className={`option-row ${isProcessing ? "cursor-not-allowed opacity-70" : "cursor-pointer"}`}
                        >
                          <input
                            type="checkbox"
                            className="peer sr-only"
                            checked={options.matchVariantSidecars}
                            onChange={() => {
                              void handleOptionToggle("matchVariantSidecars");
                            }}
                            disabled={isProcessing}
                          />
                          <span
                            className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border text-transparent shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-brand-start)_22%,transparent)] transition peer-checked:border-brand-start/90 peer-checked:bg-linear-to-br peer-checked:from-brand-start peer-checked:via-brand-mid peer-checked:to-brand-end peer-checked:text-brand-ink peer-focus-visible:ring-2 ${isLightTheme ? "border-[#ae754d]/45 bg-[#fcf6f3] peer-focus-visible:ring-[#c9722e]/45" : "border-brand-mid/45 bg-[#1a1c2c]/85 peer-focus-visible:ring-brand-end/60"}`}
                          >
                            <svg
                              className="h-4 w-4"
                              viewBox="0 0 24 24"
                              fill="none"
                              aria-hidden="true"
                            >
                              <path
                                d="M5 12.5L9.5 17L19 7.5"
                                stroke="currentColor"
                                strokeWidth="2.4"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          </span>
                          <div className="relative ml-0.5 inline-flex items-center gap-2">
                            <span
                              className={`font-body text-lg ${isLightTheme ? "text-[#4b3a2d]" : "text-[#d5d9e4]"}`}
                            >
                              Match .json to edited and copied files
                            </span>
                            <span className="group/variant-help relative inline-flex h-5 w-5 items-center justify-center">
                              <Info
                                className={`h-4 w-4 ${isLightTheme ? "text-[#9e6f4f]" : "text-[#e0aa86]"}`}
                                aria-hidden="true"
                              />
                              <span
                                className={`pointer-events-none absolute left-full top-1/2 z-30 ml-2 w-72 -translate-y-1/2 rounded-xl border p-3 text-left font-body text-xs leading-relaxed opacity-0 shadow-lg transition group-hover/variant-help:opacity-100 ${isLightTheme ? "border-[#b47a52]/35 bg-[#fdfaf8] text-[#614a38]" : "border-brand-mid/30 bg-[#1b1e2e]/95 text-[#c8cddc]"}`}
                              >
                                When enabled, if a sidecar JSON (JSON file
                                provided by Google Takeout) is matched for an
                                original file (e.g. 123.jpg → 123.json), the
                                same JSON is also applied to edited and
                                duplicate variants of that file — such as
                                123-edited.jpg and 123(1).jpg. This ensures
                                edited and copied versions receive the correct
                                capture date and metadata even when no dedicated
                                sidecar exists for them.
                              </span>
                            </span>
                          </div>
                        </label>

                      </div>
                    </AccordionItem>
                  </Accordion>
                </aside>
              </div>

              {/* ── Path safety warnings ──────────────────────────────── */}
              {pathWarnings.length > 0 && (
                <div className="mt-4 space-y-2">
                  {pathWarnings.map((warning) => {
                    const isCritical = warning.type !== "nonEmpty";
                    return (
                      <div
                        key={`${warning.type}-${warning.message}`}
                        className={`rounded-xl border px-3 py-2 font-body text-sm ${isCritical ? (isLightTheme ? "border-rose-300/38 bg-rose-100/70 text-rose-700" : "border-rose-300/30 bg-rose-500/10 text-rose-200") : isLightTheme ? "border-amber-300/38 bg-amber-100/60 text-amber-700" : "border-amber-400/30 bg-amber-500/12 text-amber-200"}`}
                      >
                        {isCritical ? (
                          <strong>Error:</strong>
                        ) : (
                          <strong>Warning:</strong>
                        )}{" "}
                        {warning.message}
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex h-full flex-col gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      void handleStartProcessing();
                    }}
                    disabled={
                      isProcessing ||
                      !selectedInputFolder ||
                      !selectedOutputFolder
                    }
                    className={`inline-flex h-full items-center justify-center gap-2 rounded-2xl bg-linear-to-r from-brand-start via-brand-mid to-brand-end px-4 py-3 font-display text-xl font-semibold text-brand-ink transition hover:from-brand-start-hover hover:via-brand-mid-hover hover:to-brand-end-hover disabled:cursor-not-allowed disabled:text-[#9f958d] ${isLightTheme ? "disabled:from-[#d3cbc5] disabled:via-[#d3cbc5] disabled:to-[#d3cbc5]" : "disabled:from-[#6a6058] disabled:via-[#6a6058] disabled:to-[#6a6058] disabled:text-[#c0c5d6]"} ${isReadyToStartStatus && !isProcessing ? "ready-start-glow" : ""}`}
                  >
                    {isProcessing ? (
                      <LoaderCircle
                        className="h-5 w-5 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Rocket className="h-5 w-5" aria-hidden="true" />
                    )}
                    {isProcessing ? "Repairing..." : "Start Repair Run"}
                  </button>

                  {isProcessing ? (
                    <button
                      type="button"
                      onClick={() => {
                        void handleAbortProcessing();
                      }}
                      disabled={isAbortRequested}
                      className={`inline-flex items-center justify-center gap-2 rounded-2xl border px-4 py-3 font-display text-lg font-semibold transition disabled:cursor-not-allowed ${isLightTheme ? "border-rose-400/45 bg-rose-100/75 text-rose-700 hover:border-rose-500/75 hover:bg-rose-100 disabled:opacity-65" : "border-rose-300/45 bg-rose-500/14 text-rose-200 hover:border-rose-300/70 hover:bg-rose-500/22 disabled:opacity-65"}`}
                    >
                      {isAbortRequested ? (
                        <LoaderCircle
                          className="h-5 w-5 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <CircleAlert className="h-5 w-5" aria-hidden="true" />
                      )}
                      {isAbortRequested ? "Aborting..." : "Abort process"}
                    </button>
                  ) : null}
                </div>

                <div
                  className={`rounded-2xl border px-4 py-3 ${isLightTheme ? "border-[#b47a52]/35 bg-[#fdfaf8]/90" : "border-brand-mid/30 bg-[#1f2235]/75"}`}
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

                {canStartNewQueue ? (
                  <button
                    type="button"
                    onClick={handleResetQueue}
                    className={`inline-flex items-center justify-center gap-2 rounded-2xl border px-4 py-3 font-display text-lg font-semibold transition ${isLightTheme ? "border-[#bf6e2e]/35 bg-[#f8ede5] text-[#8b4500] hover:border-[#ad5c17]/65 hover:bg-[#f4e4d8]" : "border-brand-end/35 bg-brand-end/10 text-brand-highlight hover:border-brand-end/70 hover:bg-brand-end/20"}`}
                  >
                    <RotateCcw className="h-5 w-5" aria-hidden="true" />
                    Start new process queue
                  </button>
                ) : null}

                {completedSummary ? (
                  <button
                    type="button"
                    onClick={() => {
                      setIsReportOpen(true);
                    }}
                    className={`inline-flex items-center justify-center gap-2 rounded-2xl border px-4 py-3 font-display text-lg font-semibold transition ${isLightTheme ? "border-[#b47a52]/35 bg-[#fdfaf8]/90 text-[#4b3a2d] hover:border-[#ba610d]/58 hover:bg-[#f9f1eb]" : "border-brand-mid/30 bg-[#1f2235]/75 text-[#d5d9e4] hover:border-brand-end/60 hover:bg-[#292d45]/85"}`}
                  >
                    <FileText className="h-5 w-5" aria-hidden="true" />
                    View report
                  </button>
                ) : null}
              </div>

              <RunLog
                percent={percent}
                warningText={warningText}
                logs={logs}
                logRef={logsContainerRef}
                isLightTheme={isLightTheme}
              />
            </>
          )}

          {/* ── Organise tab ─────────────────────────────────────────────── */}
          {/* Stays mounted so its choices and results survive a tab switch. */}
          <div hidden={activeTab !== "organise"}>
            <OrganiseTab
              theme={theme}
              onBusyChange={(isBusy) => {
                setActiveJob(isBusy ? "organise" : null);
              }}
              onPendingReviewChange={setHasPendingReview}
              requestConfirmation={requestConfirmation}
            />
          </div>

          {/* ── Toast overlay ────────────────────────────────────────────── */}
          {toast ? (
            <div
              role="alert"
              aria-live="assertive"
              className={`mt-4 flex items-start gap-3 rounded-2xl border px-4 py-3 font-body text-sm transition ${isLightTheme ? "border-amber-300/45 bg-amber-50/90 text-amber-800" : "border-amber-300/30 bg-amber-500/10 text-amber-200"}`}
            >
              <TriangleAlert
                className={`mt-0.5 h-4 w-4 shrink-0 ${isLightTheme ? "text-amber-600" : "text-amber-400"}`}
                aria-hidden="true"
              />
              {toast.message}
            </div>
          ) : null}
        </section>
      </div>
      {completedSummary ? (
        <ProcessReportDialog
          open={isReportOpen}
          onOpenChange={setIsReportOpen}
          summary={completedSummary}
          theme={theme}
        />
      ) : null}
      {confirmationDialog?.open ? (
        <DialogPrimitive.Root
          open={confirmationDialog.open}
          onOpenChange={() => {
            return;
          }}
        >
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay
              className={`fixed inset-0 z-60 backdrop-blur-xs ${isLightTheme ? "bg-[#eaded4]/55" : "bg-stone-950/75"}`}
            />
            <DialogPrimitive.Content
              onEscapeKeyDown={(event) => {
                event.preventDefault();
              }}
              onPointerDownOutside={(event) => {
                event.preventDefault();
              }}
              onInteractOutside={(event) => {
                event.preventDefault();
              }}
              className={`fixed left-1/2 top-1/2 z-70 w-[min(560px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-3xl border shadow-[0_24px_100px_-24px_var(--dialog-glow)] ${isLightTheme ? "border-[#b47a52]/30 bg-[#fdfaf8]" : "border-orange-300/20 bg-stone-950"}`}
            >
              <div
                className={`border-b px-6 py-5 ${isLightTheme ? "border-[#b47a52]/20" : "border-orange-100/10"}`}
              >
                <DialogPrimitive.Title
                  className={`font-display text-2xl font-semibold ${isLightTheme ? "text-[#4b3a2d]" : "text-white"}`}
                >
                  {confirmationDialog.title}
                </DialogPrimitive.Title>
                <DialogPrimitive.Description
                  className={`mt-1 text-sm ${isLightTheme ? "text-[#735d4c]" : "text-orange-100/70"}`}
                >
                  {confirmationDialog.message}
                </DialogPrimitive.Description>
              </div>
              <div className="flex justify-end gap-3 px-6 py-5">
                <button
                  type="button"
                  onClick={() => {
                    resolveConfirmation(false);
                  }}
                  className={`rounded-2xl border px-4 py-2 font-display text-base font-semibold transition ${isLightTheme ? "border-[#b47a52]/35 bg-[#fdfaf8]/90 text-[#4b3a2d] hover:border-[#ba610d]/58 hover:bg-[#f9f1eb]" : "border-brand-mid/30 bg-[#1f2235]/75 text-[#d5d9e4] hover:border-brand-end/60 hover:bg-[#292d45]/85"}`}
                >
                  {confirmationDialog.cancelLabel}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    resolveConfirmation(true);
                  }}
                  className="rounded-2xl bg-linear-to-r from-brand-start via-brand-mid to-brand-end px-4 py-2 font-display text-base font-semibold text-brand-ink transition hover:from-brand-start-hover hover:via-brand-mid-hover hover:to-brand-end-hover"
                >
                  {confirmationDialog.confirmLabel}
                </button>
              </div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      ) : null}
    </main>
  );
};

export default App;
