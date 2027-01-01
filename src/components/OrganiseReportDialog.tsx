import type {
  PostProcessSummary,
  TimestampSyncReport,
} from "../types/electronApi";
import { ResultFolders } from "./organise/ResultFolders";
import { Dialog, DialogContent } from "./ui/Dialog";

type OrganiseReportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  summary: PostProcessSummary;
  onApplyTempReview?: () => Promise<void>;
  isApplyingTempReview?: boolean;
  theme?: "dark" | "light";
};

type StatCardProps = {
  label: string;
  value: number;
  theme: "dark" | "light";
};

type TimestampSyncCardProps = {
  timestampSyncReport: TimestampSyncReport;
  theme: "dark" | "light";
};

const TimestampSyncCard = ({ timestampSyncReport, theme }: TimestampSyncCardProps) => {
  const isLightTheme = theme === "light";

  return (
    <div
      className={`rounded-2xl border px-4 py-4 ${isLightTheme ? "border-[#b47a52]/25 bg-[#faf3ee]" : "border-orange-100/10 bg-stone-900/70"}`}
    >
      <p
        className={`mb-3 text-xs uppercase tracking-[0.22em] ${isLightTheme ? "text-[#9b6641]/75" : "text-orange-200/60"}`}
      >
        Timestamp sync
      </p>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-4">
          <span
            className={`text-sm ${isLightTheme ? "text-[#614a38]" : "text-orange-100/80"}`}
          >
            Files scanned
          </span>
          <span
            className={`font-mono text-sm font-semibold ${isLightTheme ? "text-[#4b3a2d]" : "text-white"}`}
          >
            {timestampSyncReport.processedCount}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span
            className={`text-sm ${isLightTheme ? "text-[#614a38]" : "text-orange-100/80"}`}
          >
            Successful updates
          </span>
          <span
            className={`font-mono text-sm font-semibold ${isLightTheme ? "text-[#4b3a2d]" : "text-white"}`}
          >
            {timestampSyncReport.successCount}
          </span>
        </div>
      </div>
    </div>
  );
};

const StatCard = ({ label, value, theme }: StatCardProps) => {
  const isLightTheme = theme === "light";

  return (
    <div
      className={`rounded-2xl border px-4 py-4 ${isLightTheme ? "border-[#b47a52]/25 bg-[#faf3ee]" : "border-orange-100/10 bg-stone-900/70"}`}
    >
      <p
        className={`text-xs uppercase tracking-[0.22em] ${isLightTheme ? "text-[#9b6641]/75" : "text-orange-200/60"}`}
      >
        {label}
      </p>
      <p
        className={`mt-2 font-display text-3xl font-semibold ${isLightTheme ? "text-[#4b3a2d]" : "text-white"}`}
      >
        {value}
      </p>
    </div>
  );
};

/**
 * @description Lightweight report dialog shown after a folder organisation run.
 * @param open Current dialog state.
 * @param onOpenChange Change handler for dialog visibility.
 * @param summary Completed post-process summary.
 * @param theme Active app theme.
 * @returns Styled organisation report dialog.
 */
const OrganiseReportDialog = ({
  open,
  onOpenChange,
  summary,
  onApplyTempReview,
  isApplyingTempReview = false,
  theme = "dark",
}: OrganiseReportDialogProps) => {
  const isLightTheme = theme === "light";
  const report = summary.report;
  const hasTempReview = typeof report.tempFolderPath === "string";

  const handleOpenFolder = async (): Promise<void> => {
    const folderToOpen = hasTempReview
      ? report.tempFolderPath
      : (report.outputPath ?? report.targetPath);
    if (!folderToOpen) {
      return;
    }

    await window.takeoutApi.openFolder(folderToOpen);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Organisation report"
        description="Summary of what this organisation run changed."
        theme={theme}
      >
        <div className="mb-5">
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => {
                void handleOpenFolder();
              }}
              className={`rounded-2xl border px-4 py-3 font-display text-base font-semibold transition ${isLightTheme ? "border-[#b47a52]/25 bg-[#fbf4f0] text-[#6e4324] hover:border-[#9e6741]/55 hover:bg-[#f8ede6]" : "border-orange-300/20 bg-stone-900/70 text-orange-50 hover:border-orange-300/70 hover:bg-stone-800/80"}`}
            >
              {hasTempReview ? "Open review folder" : "Open organised folder"}
            </button>

            {hasTempReview && onApplyTempReview ? (
              <button
                type="button"
                onClick={() => {
                  void onApplyTempReview();
                }}
                disabled={isApplyingTempReview}
                className={`rounded-2xl border px-4 py-3 font-display text-base font-semibold transition disabled:cursor-not-allowed disabled:opacity-65 ${isLightTheme ? "border-[#bf6e2e]/35 bg-[#f8ede5] text-[#8b4500] hover:border-[#ad5c17]/65 hover:bg-[#f4e4d8]" : "border-brand-end/35 bg-brand-end/10 text-brand-highlight hover:border-brand-end/70 hover:bg-brand-end/20"}`}
              >
                {isApplyingTempReview
                  ? "Applying reviewed result…"
                  : "Apply reviewed result"}
              </button>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard
            label="Files moved"
            value={report.movedFilesCount}
            theme={theme}
          />
          <StatCard
            label="Folders removed"
            value={report.removedFoldersCount}
            theme={theme}
          />
          <StatCard
            label="Warnings"
            value={summary.warnings.length}
            theme={theme}
          />
          <StatCard
            label="Problems"
            value={report.problemFiles.length}
            theme={theme}
          />
        </div>

        {report.timestampSyncReport ? (
          <div className="mt-3">
            <TimestampSyncCard
              timestampSyncReport={report.timestampSyncReport}
              theme={theme}
            />
          </div>
        ) : null}

        {report.resultFolders ? (
          <div className="mt-3">
            <ResultFolders
              folders={report.resultFolders}
              isLightTheme={isLightTheme}
            />
          </div>
        ) : null}

        {summary.warnings.length > 0 && (
          <div className="mt-5">
            <p
              className={`mb-2 text-xs uppercase tracking-[0.2em] ${isLightTheme ? "text-[#ac5c17]" : "text-brand-end/90"}`}
            >
              Warnings
            </p>
            <div
              className={`max-h-56 overflow-auto rounded-2xl border p-3 ${isLightTheme ? "border-amber-300/25 bg-amber-50/55" : "border-amber-300/15 bg-stone-950/70"}`}
            >
              {summary.warnings.map((warning) => {
                return (
                  <p
                    key={warning}
                    className={`mb-2 text-sm last:mb-0 ${isLightTheme ? "text-amber-700" : "text-amber-200"}`}
                  >
                    {warning}
                  </p>
                );
              })}
            </div>
          </div>
        )}

        {report.problemFiles.length > 0 && (
          <div className="mt-5">
            <p
              className={`mb-2 text-xs uppercase tracking-[0.2em] ${isLightTheme ? "text-rose-600" : "text-rose-400/90"}`}
            >
              Problem files
            </p>
            <div
              className={`max-h-56 space-y-3 overflow-auto rounded-2xl border p-3 ${isLightTheme ? "border-rose-300/25 bg-rose-50/55" : "border-rose-300/15 bg-stone-950/70"}`}
            >
              {report.problemFiles.map((item) => {
                return (
                  <div
                    key={`${item.filePath}:${item.message}`}
                    className={`rounded-xl border p-3 ${isLightTheme ? "border-rose-300/30 bg-rose-100/45" : "border-rose-300/10 bg-rose-500/5"}`}
                  >
                    <p
                      className={`text-sm font-semibold ${isLightTheme ? "text-rose-700" : "text-rose-200"}`}
                    >
                      {item.message}
                    </p>
                    <p
                      className={`mt-2 break-all font-mono text-xs ${isLightTheme ? "text-rose-700/80" : "text-rose-100/80"}`}
                    >
                      {item.filePath}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default OrganiseReportDialog;
