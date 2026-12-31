import { LoaderCircle } from "lucide-react";

import type { OrganisePreview } from "../../types/electronApi";
import { JsonWarning } from "./JsonWarning";
import { ResultFolders } from "./ResultFolders";

export type PreviewState =
  | { status: "loading" }
  | { status: "failed"; message: string }
  | { status: "ready"; preview: OrganisePreview };

type ReviewStepProps = {
  summary: Array<string>;
  state: PreviewState;
  onRetry: () => void;
  removeEmptyFolders: boolean;
  reviewCopy: boolean;
  onToggleRemoveEmpty: () => void;
  onToggleReviewCopy: () => void;
  isLightTheme: boolean;
};

/**
 * @description Shows what a run would do and offers the two safety options.
 * @param props Component props.
 * @param props.summary One line per chosen step.
 * @param props.state Preview request state.
 * @param props.onRetry Requests the preview again.
 * @param props.removeEmptyFolders Whether empty folders will be removed.
 * @param props.reviewCopy Whether the run works on a temporary copy.
 * @param props.onToggleRemoveEmpty Flips the removal option.
 * @param props.onToggleReviewCopy Flips the review option.
 * @param props.isLightTheme Whether the light theme is active.
 * @returns The review step.
 */
export const ReviewStep = ({
  summary,
  state,
  onRetry,
  removeEmptyFolders,
  reviewCopy,
  onToggleRemoveEmpty,
  onToggleReviewCopy,
  isLightTheme,
}: ReviewStepProps) => {
  const textClassName = `font-body ${isLightTheme ? "text-[#4b3a2d]" : "text-[#e4dcd5]"}`;

  return (
    <div className="grid gap-4">
      <h2
        className={`font-display text-lg ${isLightTheme ? "text-[#7a5a1d]" : "text-[#e5c07b]"}`}
      >
        Review and run
      </h2>
      <ul className={`list-disc pl-5 ${textClassName}`}>
        {summary.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>

      <div aria-live="polite" className={textClassName}>
        {state.status === "loading" ? (
          <p className="inline-flex items-center gap-2">
            <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden="true" />
            Working out what will happen…
          </p>
        ) : null}
        {state.status === "failed" ? (
          <p>
            {state.message}{" "}
            <button type="button" onClick={onRetry} className="underline">
              Retry
            </button>
          </p>
        ) : null}
        {state.status === "ready" ? (
          <div className="grid gap-3">
            <JsonWarning
              count={state.preview.jsonCount}
              isLightTheme={isLightTheme}
            />
            <p>
              Files to move: {state.preview.moveCount}. Files whose dates will
              be set: {state.preview.dateCount}. Empty folders now:{" "}
              {state.preview.emptyFolderCount}.
            </p>
            {state.preview.corrections.map((item) => (
              <p key={item.folder}>
                {item.folder || "Selected folder"}:{" "}
                {item.applied === 1
                  ? "1 file, so it is not split"
                  : `${item.applied} files, so ${item.applied} folders`}{" "}
                (you asked for {item.requested}).
              </p>
            ))}
            <ResultFolders
              folders={state.preview.folders}
              isLightTheme={isLightTheme}
            />
          </div>
        ) : null}
      </div>

      <label className="option-row cursor-pointer">
        <input
          type="checkbox"
          className="h-5 w-5 shrink-0 accent-[#e29259]"
          checked={removeEmptyFolders}
          onChange={onToggleRemoveEmpty}
        />
        <span className={textClassName}>Remove empty folders</span>
      </label>
      <label className="option-row cursor-pointer">
        <input
          type="checkbox"
          className="h-5 w-5 shrink-0 accent-[#e29259]"
          checked={reviewCopy}
          onChange={onToggleReviewCopy}
        />
        <span className={textClassName}>Review a temporary copy first</span>
      </label>
      {!reviewCopy ? (
        <p
          className={`rounded-xl px-3 py-2 font-body text-sm ${isLightTheme ? "bg-amber-50 text-amber-700" : "bg-amber-500/10 text-amber-300/90"}`}
        >
          There is no undo.
        </p>
      ) : null}
    </div>
  );
};
