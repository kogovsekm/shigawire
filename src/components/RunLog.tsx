import type { Ref } from "react";
import { CircleAlert, Info, TriangleAlert } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export type LogEntry = {
  id: string;
  text: string;
  level: "info" | "warn" | "error";
};

type LogVisual = {
  label: string;
  Icon: LucideIcon;
  cardClassName: string;
  chipClassName: string;
  iconClassName: string;
  textClassName: string;
};

const darkLogVisualByLevel: Record<LogEntry["level"], LogVisual> = {
  info: {
    label: "Information",
    Icon: Info,
    cardClassName: "border-brand-start/30 bg-brand-start/8",
    chipClassName: "border-brand-start/45 bg-brand-start/20 text-brand-highlight",
    iconClassName: "text-brand-start",
    textClassName: "text-[#98c379]",
  },
  warn: {
    label: "Warning",
    Icon: TriangleAlert,
    cardClassName: "border-brand-highlight/35 bg-brand-highlight/8",
    chipClassName: "border-brand-highlight/45 bg-brand-highlight/18 text-brand-highlight",
    iconClassName: "text-brand-highlight",
    textClassName: "text-brand-highlight",
  },
  error: {
    label: "Problem",
    Icon: CircleAlert,
    cardClassName: "border-rose-300/35 bg-rose-400/8",
    chipClassName: "border-rose-300/50 bg-rose-400/16 text-rose-100",
    iconClassName: "text-rose-300",
    textClassName: "text-rose-200",
  },
};

const lightLogVisualByLevel: Record<LogEntry["level"], LogVisual> = {
  info: {
    label: "Information",
    Icon: Info,
    cardClassName: "border-[#c58e68]/35 bg-[#faf0e9]",
    chipClassName: "border-[#c2865d]/45 bg-[#f6e6d9] text-[#83502c]",
    iconClassName: "text-[#a36437]",
    textClassName: "text-[#3f6f3b]",
  },
  warn: {
    label: "Warning",
    Icon: TriangleAlert,
    cardClassName: "border-[#d3a95f]/38 bg-[#fff2dc]",
    chipClassName: "border-[#c89c4f]/45 bg-[#ffe8bf] text-[#7f5b1f]",
    iconClassName: "text-[#b27a2a]",
    textClassName: "text-[#8c641f]",
  },
  error: {
    label: "Problem",
    Icon: CircleAlert,
    cardClassName: "border-[#d98e9c]/38 bg-[#ffe7eb]",
    chipClassName: "border-[#cd7b8b]/48 bg-[#ffd7df] text-[#7d3341]",
    iconClassName: "text-[#b74e61]",
    textClassName: "text-[#8c2f40]",
  },
};

type RunLogProps = {
  percent: number;
  warningText: string | null;
  logs: Array<LogEntry>;
  logRef: Ref<HTMLDivElement>;
  isLightTheme: boolean;
};

/**
 * @description Shows a run's progress bar, current warning and activity log.
 * @param props Component props.
 * @param props.percent Completed share, from 0 to 100.
 * @param props.warningText Warning to show, or null for none.
 * @param props.logs Log entries, oldest first.
 * @param props.logRef Ref of the scrolling log box.
 * @param props.isLightTheme Whether the light theme is active.
 * @returns Progress, warning and log blocks.
 */
export const RunLog = ({
  percent,
  warningText,
  logs,
  logRef,
  isLightTheme,
}: RunLogProps) => {
  const logVisualByLevel = isLightTheme
    ? lightLogVisualByLevel
    : darkLogVisualByLevel;

  return (
    <>
      <div className="mt-4">
        <div
          className={`relative h-4 overflow-hidden rounded-full border shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_0_18px_color-mix(in_srgb,var(--color-brand-mid)_14%,transparent)] ${isLightTheme ? "border-[#b47a52]/35 bg-[#f9f1eb]" : "border-brand-mid/35 bg-[#1f2235]/95"}`}
        >
          <div className="pointer-events-none absolute inset-0 bg-linear-to-r from-transparent via-[#ffffff]/5 to-transparent" />
          <div
            className="h-full rounded-full bg-linear-to-r from-brand-start via-brand-mid to-brand-end shadow-[0_0_16px_color-mix(in_srgb,var(--color-brand-mid)_42%,transparent)] transition-all duration-500 ease-out"
            style={{ width: `${percent}%` }}
          />
        </div>
        <p
          className={`mt-2 text-center font-body text-base ${isLightTheme ? "text-[#665243]" : "text-[#a0a8c2]/90"}`}
        >
          {percent}%
        </p>
      </div>

      <div className="mt-3 min-h-6">
        {warningText ? (
          <p
            className={`rounded-xl border px-3 py-2 font-body text-sm ${isLightTheme ? "border-rose-300/38 bg-rose-100/70 text-rose-700" : "border-rose-300/30 bg-rose-500/10 text-rose-200"}`}
          >
            {warningText}
          </p>
        ) : (
          <p
            className={`font-body text-sm ${isLightTheme ? "text-[#776659]" : "text-[#a0a8c2]/75"}`}
          >
            No warnings.
          </p>
        )}
      </div>

      <div
        ref={logRef}
        className={`mt-3 h-56 overflow-auto rounded-2xl border p-3 font-mono text-sm ${isLightTheme ? "border-[#b47a52]/30 bg-[#fcf8f5]/92" : "border-brand-mid/25 bg-[#171927]/80"}`}
      >
        {logs.length === 0 ? (
          <div className="flex h-full items-center justify-center text-center">
            <p
              className={`max-w-md font-body text-sm ${isLightTheme ? "text-[#7e6a5b]" : "text-[#8b96b5]"}`}
            >
              Activity logs will appear here.
            </p>
          </div>
        ) : (
          logs.map((entry) => {
            const visuals = logVisualByLevel[entry.level];
            const message = entry.text.replace(/^\[(INFO|WARN|ERROR)\]\s*/i, "");

            return (
              <article
                key={entry.id}
                className={`${visuals.cardClassName} mb-2 rounded-xl border p-2.5 last:mb-0`}
              >
                <div className="flex items-start gap-2.5">
                  <div
                    className={`mt-0.5 rounded-md border p-1.5 ${isLightTheme ? "border-[#765e4b]/15 bg-[#f9f1eb]" : "border-white/10 bg-[#1a1c2c]/80"}`}
                  >
                    <visuals.Icon
                      className={`${visuals.iconClassName} h-4 w-4`}
                      aria-hidden="true"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <span
                      className={`${visuals.chipClassName} inline-flex rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-[0.2em]`}
                    >
                      {visuals.label}
                    </span>
                    <p
                      className={`${visuals.textClassName} mt-1 wrap-break-word`}
                    >
                      {message}
                    </p>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>
    </>
  );
};
