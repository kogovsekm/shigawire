import { useRef, useState } from "react";
import { FolderOpen, Layers2 } from "lucide-react";

import type {
  ArrangeStep,
  DateStep,
  OrganiseRecipe,
  OrganiseRequest,
  SplitStep as Split,
} from "../../types/electronApi";
import { ChoiceList } from "./ChoiceList";
import { JsonWarning } from "./JsonWarning";
import type { Choice } from "./ChoiceList";
import { parsePositiveInteger } from "./format";
import { ReviewStep } from "./ReviewStep";
import type { PreviewState } from "./ReviewStep";
import { SplitStep } from "./SplitStep";
import type { SplitDraft } from "./SplitStep";

const STEP_NAMES = ["Folder", "Dates", "Arrange", "Split", "Review"] as const;
const SPLIT_INDEX = 3;
const REVIEW_INDEX = 4;

const DATE_CHOICES: ReadonlyArray<Choice<DateStep>> = [
  { value: "keep", label: "Leave as is" },
  { value: "modifiedToCreated", label: "Copy modified date to created date" },
  { value: "createdToModified", label: "Copy created date to modified date" },
  { value: "earliest", label: "Use the earlier of the two for both" },
];

const ARRANGE_CHOICES: ReadonlyArray<Choice<ArrangeStep>> = [
  { value: "keep", label: "Keep folders as they are" },
  { value: "yearMonth", label: "By year and month", hint: "2024/03" },
  { value: "year", label: "By year", hint: "2024" },
  { value: "mergeMonths", label: "Merge month folders into their year" },
  { value: "flattenAll", label: "Move everything into the selected folder" },
];

/**
 * @description Focuses a step's container when it appears, so keyboard users follow along.
 * @param node Mounted element, or null on unmount.
 * @returns Nothing.
 */
const focusOnMount = (node: HTMLDivElement | null): void => {
  node?.focus();
};

/**
 * @description Turns the typed split answers into a split step.
 * @param draft Current answers.
 * @returns The split step, or null while the number is missing or invalid.
 */
const toSplit = (draft: SplitDraft): Split | null => {
  const { kind, scope } = draft;
  if (kind === "none") {
    return { kind };
  }
  const amount = parsePositiveInteger(
    kind === "maxFiles" ? draft.maxText : draft.folderText,
  );
  if (amount === null) {
    return null;
  }
  return kind === "maxFiles"
    ? { kind, filesPerFolder: amount, scope }
    : { kind, folders: amount, scope };
};

/**
 * @description Writes the chosen steps in plain words.
 * @param recipe Chosen steps.
 * @returns One line per step.
 */
const describeRecipe = (recipe: OrganiseRecipe): Array<string> => {
  const { dates, arrange, split } = recipe;
  const dateLabel = DATE_CHOICES.find((item) => item.value === dates)?.label;
  const arrangeLabel = ARRANGE_CHOICES.find(
    (item) => item.value === arrange,
  )?.label;
  let splitLabel = "Don't split";
  if (split.kind !== "none") {
    const where =
      split.scope === "together" ? "everything together" : "inside each folder";
    splitLabel =
      split.kind === "maxFiles"
        ? `At most ${split.filesPerFolder} files per folder, ${where}`
        : `Into ${split.folders} folders by ${split.kind === "bySize" ? "size" : "file count"}, ${where}`;
  }
  return [`Dates: ${dateLabel}`, `Arrange: ${arrangeLabel}`, splitLabel];
};

type OrganiseWizardProps = {
  theme: "dark" | "light";
  isLocked: boolean;
  folder: string | null;
  jsonCount: number;
  onPickFolder: () => void;
  onStart: (request: OrganiseRequest) => Promise<boolean>;
};

/**
 * @description Five step organise wizard: folder, dates, arrange, split, review.
 * @param props Component props.
 * @param props.theme Active colour theme.
 * @param props.isLocked Whether choices are frozen by a running or finished run.
 * @param props.folder Selected folder, or null.
 * @param props.jsonCount Number of .json files in the folder.
 * @param props.onPickFolder Opens the folder picker.
 * @param props.onStart Starts the run and resolves to whether it finished.
 * @returns The wizard.
 */
export const OrganiseWizard = ({
  theme,
  isLocked,
  folder,
  jsonCount,
  onPickFolder,
  onStart,
}: OrganiseWizardProps) => {
  const [step, setStep] = useState(0);
  const [hasNavigated, setHasNavigated] = useState(false);
  const [dates, setDates] = useState<DateStep>("keep");
  const [arrange, setArrange] = useState<ArrangeStep>("keep");
  const [splitDraft, setSplitDraft] = useState<SplitDraft>({
    kind: "none",
    folderText: "",
    maxText: "",
    scope: "perFolder",
  });
  const [removeEmptyFolders, setRemoveEmptyFolders] = useState(true);
  const [reviewCopy, setReviewCopy] = useState(true);
  const [previewState, setPreviewState] = useState<PreviewState>({
    status: "loading",
  });
  const previewIdRef = useRef(0);

  const isLightTheme = theme === "light";
  const split = toSplit(splitDraft);
  const recipe: OrganiseRecipe | null = split
    ? { dates, arrange, split, removeEmptyFolders, reviewCopy }
    : null;
  const canPoolEverything = arrange === "keep" || arrange === "flattenAll";
  const isNextBlocked = !folder || (step === SPLIT_INDEX && !split);
  const preview =
    previewState.status === "ready" ? previewState.preview : null;
  const changesNothing =
    !preview ||
    (preview.moveCount === 0 &&
      preview.dateCount === 0 &&
      !(removeEmptyFolders && preview.emptyFolderCount > 0));

  /**
   * @description Asks the main process what the current choices would do.
   * @returns Promise that resolves once the answer is stored.
   */
  const requestPreview = async (): Promise<void> => {
    if (!folder || !recipe) {
      return;
    }

    previewIdRef.current += 1;
    const requestId = previewIdRef.current;
    setPreviewState({ status: "loading" });
    try {
      const result = await window.takeoutApi.previewOrganise({
        targetPath: folder,
        recipe,
      });
      if (requestId === previewIdRef.current) {
        setPreviewState({ status: "ready", preview: result });
      }
    } catch (error: unknown) {
      if (requestId === previewIdRef.current) {
        const message =
          error instanceof Error
            ? error.message
            : "Could not read the selected folder.";
        setPreviewState({ status: "failed", message });
      }
    }
  };

  /**
   * @description Starts the run, and re-reads the folder if it failed part way.
   * @returns Promise that resolves when the run and any refresh end.
   */
  const handleStartClick = async (): Promise<void> => {
    if (!folder || !recipe) {
      return;
    }

    const isFinished = await onStart({ targetPath: folder, recipe });
    if (!isFinished) {
      await requestPreview();
    }
  };

  /**
   * @description Moves to another step, fetching the preview on entering review.
   * @param next Step index.
   * @returns Nothing.
   */
  const goTo = (next: number): void => {
    setHasNavigated(true);
    setStep(next);
    if (next === REVIEW_INDEX) {
      void requestPreview();
    }
  };

  /**
   * @description Stores the arrange choice, dropping a pooled split it would undo.
   * @param next Arrange step.
   * @returns Nothing.
   */
  const handleArrangeChange = (next: ArrangeStep): void => {
    setArrange(next);
    if (next !== "keep" && next !== "flattenAll") {
      setSplitDraft((current) => ({ ...current, scope: "perFolder" }));
    }
  };

  const secondaryClassName = `rounded-2xl border px-5 py-3 font-display text-lg font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${isLightTheme ? "border-[#b47a52]/35 bg-[#fdfaf8]/90 text-[#4b3a2d]" : "border-[#e29259]/30 bg-[#322922]/75 text-[#e4dcd5]"}`;
  const primaryClassName = `inline-flex items-center justify-center gap-2 rounded-2xl bg-linear-to-r from-[#c49f61] via-[#e29259] to-[#f07152] px-5 py-3 font-display text-lg font-semibold text-[#251e18] disabled:cursor-not-allowed disabled:opacity-50`;

  return (
    <div className="mt-4 grid gap-4">
      <ol className="flex flex-wrap gap-2 font-body text-sm">
        {STEP_NAMES.map((name, index) => (
          <li
            key={name}
            aria-current={index === step ? "step" : undefined}
            className={`rounded-full border px-3 py-1 ${index === step ? "border-[#e29259] bg-[#e29259]/20 font-semibold" : "border-[#e29259]/25 opacity-70"}`}
          >
            {index + 1}. {name}
          </li>
        ))}
      </ol>

      <fieldset disabled={isLocked} className="min-w-0 disabled:opacity-60">
        <div
          key={step}
          ref={hasNavigated ? focusOnMount : undefined}
          tabIndex={-1}
          className="grid gap-4 focus:outline-hidden"
        >
          {step === 0 ? (
            <>
              <button
                type="button"
                onClick={onPickFolder}
                className={`w-full rounded-2xl border px-4 py-4 text-left transition disabled:cursor-not-allowed ${isLightTheme ? "border-[#b47a52]/35 bg-[#fdfaf8]/88 hover:border-[#ba610d]/58 hover:bg-[#faf3ee]" : "border-[#e29259]/25 bg-[#392f27]/70 hover:border-[#f07152]/65 hover:bg-[#43372d]/85"}`}
              >
                <span
                  className={`inline-flex items-center gap-2 font-display text-lg ${isLightTheme ? "text-[#7a5a1d]" : "text-[#e5c07b]"}`}
                >
                  <FolderOpen className="h-5 w-5" aria-hidden="true" />
                  Select Folder to Organise
                </span>
                <span className="mt-1 block truncate font-body text-sm opacity-80">
                  {folder ?? "No folder selected"}
                </span>
              </button>
              <JsonWarning count={jsonCount} isLightTheme={isLightTheme} />
            </>
          ) : null}
          {step === 1 ? (
            <ChoiceList
              legend="Dates"
              choices={DATE_CHOICES}
              value={dates}
              onChange={setDates}
              isLightTheme={isLightTheme}
            />
          ) : null}
          {step === 2 ? (
            <ChoiceList
              legend="Arrange"
              choices={ARRANGE_CHOICES}
              value={arrange}
              onChange={handleArrangeChange}
              isLightTheme={isLightTheme}
            />
          ) : null}
          {step === SPLIT_INDEX ? (
            <SplitStep
              draft={splitDraft}
              onChange={setSplitDraft}
              canPoolEverything={canPoolEverything}
              isLightTheme={isLightTheme}
            />
          ) : null}
          {step === REVIEW_INDEX && recipe ? (
            <ReviewStep
              summary={describeRecipe(recipe)}
              state={previewState}
              onRetry={() => {
                void requestPreview();
              }}
              removeEmptyFolders={removeEmptyFolders}
              reviewCopy={reviewCopy}
              onToggleRemoveEmpty={() => {
                setRemoveEmptyFolders((current) => !current);
              }}
              onToggleReviewCopy={() => {
                setReviewCopy((current) => !current);
              }}
              isLightTheme={isLightTheme}
            />
          ) : null}
        </div>

        <div className="mt-4 flex justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              goTo(step - 1);
            }}
            disabled={step === 0}
            className={secondaryClassName}
          >
            Back
          </button>
          {step < REVIEW_INDEX ? (
            <button
              type="button"
              onClick={() => {
                goTo(step + 1);
              }}
              disabled={isNextBlocked}
              className={primaryClassName}
            >
              Next
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                void handleStartClick();
              }}
              disabled={changesNothing}
              className={primaryClassName}
            >
              <Layers2 className="h-5 w-5" aria-hidden="true" />
              Start Organising
            </button>
          )}
        </div>
      </fieldset>
    </div>
  );
};
