import { FolderOpen, LoaderCircle } from "lucide-react";

import type { OrganisePreview } from "../../types/electronApi";
import { ChoiceList } from "./ChoiceList";
import type { Choice } from "./ChoiceList";
import { JsonWarning } from "./JsonWarning";
import { ResultFolders } from "./ResultFolders";

export type PreviewState =
  | { status: "loading" }
  | { status: "failed"; message: string }
  | { status: "ready"; preview: OrganisePreview };

export type Destination = "review" | "newFolder" | "inPlace";

const DESTINATION_CHOICES: ReadonlyArray<Choice<Destination>> = [
  {
    value: "review",
    label: "Check a copy first",
    hint: "Then apply it here. Originals go to the Trash.",
  },
  {
    value: "inPlace",
    label: "Change this folder directly",
    hint: "Fastest, needs no extra space. There is no undo.",
  },
  {
    value: "newFolder",
    label: "Save to a new folder",
    hint: "Originals stay exactly as they are.",
  },
];

type ReviewStepProps = {
  summary: Array<string>;
  state: PreviewState;
  onRetry: () => void;
  removeEmptyFolders: boolean;
  destination: Destination;
  outputFolder: string | null;
  onToggleRemoveEmpty: () => void;
  onDestinationChange: (destination: Destination) => void;
  onPickOutputFolder: () => void;
  isLightTheme: boolean;
};

/**
 * @description Shows what a run would do and asks where the result should go.
 * @param props Component props.
 * @param props.summary One line per chosen step.
 * @param props.state Preview request state.
 * @param props.onRetry Requests the preview again.
 * @param props.removeEmptyFolders Whether empty folders will be removed.
 * @param props.destination Where the result will go.
 * @param props.outputFolder Chosen new folder, or null.
 * @param props.onToggleRemoveEmpty Flips the removal option.
 * @param props.onDestinationChange Stores the chosen destination.
 * @param props.onPickOutputFolder Opens the picker for the new folder.
 * @param props.isLightTheme Whether the light theme is active.
 * @returns The review step.
 */
export const ReviewStep = ({
  summary,
  state,
  onRetry,
  removeEmptyFolders,
  destination,
  outputFolder,
  onToggleRemoveEmpty,
  onDestinationChange,
  onPickOutputFolder,
  isLightTheme,
}: ReviewStepProps) => {
  const textClassName = `font-body ${isLightTheme ? "text-[#4b3a2d]" : "text-[#d5d9e4]"}`;

  return (
    <div className="grid gap-4">
      <h2
        className={`font-display text-lg ${isLightTheme ? "text-[#7a5a1d]" : "text-brand-highlight"}`}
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
            {state.preview.reviewCopyCount > 0 ? (
              <p>
                Unapplied review copies here (-temp folders):{" "}
                {state.preview.reviewCopyCount}. They are left out; delete them
                once you no longer need them.
              </p>
            ) : null}
            <p>
              Files to move or rename: {state.preview.moveCount}. Files whose dates will
              be set: {state.preview.dateCount}. Empty folders now:{" "}
              {state.preview.emptyFolderCount}.
            </p>
            {state.preview.duplicateCount > 0 ? (
              <p>
                Identical extra copies: {state.preview.duplicateCount}. They
                move to Duplicates; nothing is deleted.
              </p>
            ) : null}
            {state.preview.undatedCount > 0 ? (
              <p>
                Files without the needed date: {state.preview.undatedCount}.
                Their current file date is used.
              </p>
            ) : null}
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
          className="h-5 w-5 shrink-0 accent-brand-mid"
          checked={removeEmptyFolders}
          onChange={onToggleRemoveEmpty}
        />
        <span className={textClassName}>Remove empty folders</span>
      </label>
      <ChoiceList
        legend="Where should the result go?"
        choices={DESTINATION_CHOICES}
        value={destination}
        onChange={onDestinationChange}
        isLightTheme={isLightTheme}
      >
        {destination === "newFolder" ? (
          <button
            type="button"
            onClick={onPickOutputFolder}
            className="option-row w-full cursor-pointer text-left"
          >
            <FolderOpen className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span className={`min-w-0 break-all ${textClassName}`}>
              {outputFolder ?? "Choose an empty folder…"}
            </span>
          </button>
        ) : null}
      </ChoiceList>
    </div>
  );
};
