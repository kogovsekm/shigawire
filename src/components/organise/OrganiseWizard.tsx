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
import { OptionCheckbox } from "./OptionCheckbox";
import { parsePositiveInteger } from "./format";
import { PresetList } from "./PresetList";
import { loadPresets, storePresets } from "./presets";
import type { Preset, PresetSettings } from "./presets";
import { ReviewStep } from "./ReviewStep";
import { SavePreset } from "./SavePreset";
import type { Destination, PreviewState } from "./ReviewStep";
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
  {
    value: "taken",
    label: "Use the date taken",
    hint: "From the photo or video's own information",
  },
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
 * @description Builds the recipe that a set of choices describes.
 * @param settings Choices made in the steps.
 * @param reviewCopy Whether to work on a temporary copy.
 * @returns The recipe, or null while the split number is missing or invalid.
 */
const toRecipe = (
  settings: PresetSettings,
  reviewCopy: boolean,
): OrganiseRecipe | null => {
  const split = toSplit(settings.split);
  return split ? { ...settings, split, reviewCopy } : null;
};

/**
 * @description Writes the chosen steps in plain words.
 * @param recipe Chosen steps.
 * @returns One line per step.
 */
const describeRecipe = (recipe: OrganiseRecipe): Array<string> => {
  const { dates, arrange, split, renameByDate, separateTypes, moveDuplicates } =
    recipe;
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
  return [
    `Dates: ${dateLabel}`,
    `Arrange: ${arrangeLabel}`,
    ...(renameByDate ? ["Rename photos and videos by date"] : []),
    ...(separateTypes ? ["Separate videos and screenshots"] : []),
    ...(moveDuplicates ? ["Set identical copies aside"] : []),
    splitLabel,
  ];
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
  const [renameByDate, setRenameByDate] = useState(false);
  const [separateTypes, setSeparateTypes] = useState(false);
  const [moveDuplicates, setMoveDuplicates] = useState(false);
  const [removeEmptyFolders, setRemoveEmptyFolders] = useState(true);
  const [destination, setDestination] = useState<Destination>("review");
  const [outputChoice, setOutputChoice] = useState<{
    source: string | null;
    path: string;
  } | null>(null);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [previewState, setPreviewState] = useState<PreviewState>({
    status: "loading",
  });
  const previewIdRef = useRef(0);
  const [presets, setPresets] = useState(loadPresets);
  const [presetError, setPresetError] = useState<string | null>(null);

  const isLightTheme = theme === "light";
  /* A destination picked for one folder is not carried over to another. */
  const outputFolder =
    outputChoice?.source === folder ? outputChoice.path : null;
  const split = toSplit(splitDraft);
  const reviewCopy = destination === "review";
  const isNewFolder = destination === "newFolder";
  const settings: PresetSettings = {
    dates,
    arrange,
    split: splitDraft,
    renameByDate,
    separateTypes,
    moveDuplicates,
    removeEmptyFolders,
  };
  const recipe = toRecipe(settings, reviewCopy);
  const canPoolEverything = arrange === "keep" || arrange === "flattenAll";
  const isNextBlocked = !folder || (step === SPLIT_INDEX && !split);
  const preview =
    previewState.status === "ready" ? previewState.preview : null;
  const changesNothing =
    !preview ||
    (preview.moveCount === 0 &&
      preview.dateCount === 0 &&
      !(removeEmptyFolders && preview.emptyFolderCount > 0));
  /* A copy in a new folder is worth making even when nothing in it changes. */
  const isStartBlocked = isNewFolder
    ? !preview || !outputFolder
    : changesNothing;

  /**
   * @description Asks the main process what the current choices would do.
   * @param nextRecipe Steps to preview, when they are not the ones rendered yet.
   * @returns Promise that resolves once the answer is stored.
   */
  const requestPreview = async (
    nextRecipe: OrganiseRecipe | null = recipe,
  ): Promise<void> => {
    if (!folder || !nextRecipe) {
      return;
    }

    previewIdRef.current += 1;
    const requestId = previewIdRef.current;
    setPreviewState({ status: "loading" });
    try {
      const result = await window.takeoutApi.previewOrganise({
        targetPath: folder,
        recipe: nextRecipe,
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
   * @description Opens the folder picker for the new folder.
   * @returns Promise that resolves after the choice is stored.
   */
  const pickOutputFolder = async (): Promise<void> => {
    setPickerError(null);
    try {
      const picked = await window.takeoutApi.selectFolder(
        "Select an Empty Folder for the Result",
        outputFolder ?? undefined,
      );
      if (picked) {
        setOutputChoice({ source: folder, path: picked });
      }
    } catch {
      setPickerError("Could not open the folder picker.");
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

    const isFinished = await onStart({
      targetPath: folder,
      recipe,
      ...(isNewFolder && outputFolder ? { outputPath: outputFolder } : {}),
    });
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
    setPickerError(null);
    setStep(next);
    if (next === REVIEW_INDEX) {
      void requestPreview();
    }
  };

  /**
   * @description Fills in every step from a preset, and reviews it if a folder is chosen.
   * @param preset Picked preset.
   * @returns Nothing.
   */
  const applyPreset = (preset: Preset): void => {
    const next = preset.settings;
    setDates(next.dates);
    handleArrangeChange(next.arrange);
    setSplitDraft(next.split);
    setRenameByDate(next.renameByDate);
    setSeparateTypes(next.separateTypes);
    setMoveDuplicates(next.moveDuplicates);
    setRemoveEmptyFolders(next.removeEmptyFolders);
    if (folder) {
      setHasNavigated(true);
      setStep(REVIEW_INDEX);
      void requestPreview(toRecipe(next, reviewCopy));
    }
  };

  /**
   * @description Saves the current choices, replacing a preset of the same name.
   * @param name Preset name.
   * @returns Whether storage accepted it.
   */
  const savePreset = (name: string): boolean => {
    const next = [
      ...presets.filter((preset) => preset.name !== name),
      { name, settings },
    ];
    const isStored = storePresets(next);
    if (isStored) {
      setPresets(next);
    }
    return isStored;
  };

  /**
   * @description Removes a preset.
   * @param name Preset name.
   * @returns Nothing.
   */
  const deletePreset = (name: string): void => {
    const next = presets.filter((preset) => preset.name !== name);
    if (!storePresets(next)) {
      setPresetError("Could not delete the preset.");
      return;
    }
    setPresetError(null);
    setPresets(next);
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

  const secondaryClassName = `rounded-2xl border px-5 py-3 font-display text-lg font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${isLightTheme ? "border-[#b47a52]/35 bg-[#fdfaf8]/90 text-[#4b3a2d]" : "border-brand-mid/30 bg-[#1f2235]/75 text-[#d5d9e4]"}`;
  const primaryClassName = `inline-flex items-center justify-center gap-2 rounded-2xl bg-linear-to-r from-brand-start via-brand-mid to-brand-end px-5 py-3 font-display text-lg font-semibold text-brand-ink disabled:cursor-not-allowed disabled:opacity-50`;

  return (
    <div className="mt-4 grid gap-4">
      <ol className="flex flex-wrap gap-2 font-body text-sm">
        {STEP_NAMES.map((name, index) => (
          <li
            key={name}
            aria-current={index === step ? "step" : undefined}
            className={`rounded-full border px-3 py-1 ${index === step ? "border-brand-mid bg-brand-mid/20 font-semibold" : "border-brand-mid/25 opacity-70"}`}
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
                className={`w-full rounded-2xl border px-4 py-4 text-left transition disabled:cursor-not-allowed ${isLightTheme ? "border-[#b47a52]/35 bg-[#fdfaf8]/88 hover:border-[#ba610d]/58 hover:bg-[#faf3ee]" : "border-brand-mid/25 bg-[#24273c]/70 hover:border-brand-end/65 hover:bg-[#292d47]/85"}`}
              >
                <span
                  className={`inline-flex items-center gap-2 font-display text-lg ${isLightTheme ? "text-[#7a5a1d]" : "text-brand-highlight"}`}
                >
                  <FolderOpen className="h-5 w-5" aria-hidden="true" />
                  Select Folder to Organise
                </span>
                <span className="mt-1 block truncate font-body text-sm opacity-80">
                  {folder ?? "No folder selected"}
                </span>
              </button>
              <JsonWarning count={jsonCount} isLightTheme={isLightTheme} />
              <PresetList
                presets={presets}
                canRun={Boolean(folder)}
                onApply={applyPreset}
                onDelete={deletePreset}
                isLightTheme={isLightTheme}
              />
              {presetError ? (
                <p role="alert" className="font-body text-sm">
                  {presetError}
                </p>
              ) : null}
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
            >
              <div className="mt-3 grid gap-3">
                <OptionCheckbox
                  label="Rename photos and videos by date"
                  hint="2024-03-15_14-22-05.jpg"
                  isChecked={renameByDate}
                  onToggle={() => {
                    setRenameByDate((current) => !current);
                  }}
                  isLightTheme={isLightTheme}
                />
                <OptionCheckbox
                  label="Separate videos and screenshots"
                  hint="Into Videos and Screenshots folders. Screenshots are recognised by file name."
                  isChecked={separateTypes}
                  onToggle={() => {
                    setSeparateTypes((current) => !current);
                  }}
                  isLightTheme={isLightTheme}
                />
                <OptionCheckbox
                  label="Set identical copies aside"
                  hint="Keeps one and moves the rest to Duplicates. Nothing is deleted."
                  isChecked={moveDuplicates}
                  onToggle={() => {
                    setMoveDuplicates((current) => !current);
                  }}
                  isLightTheme={isLightTheme}
                />
              </div>
            </ChoiceList>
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
              destination={destination}
              outputFolder={outputFolder}
              onToggleRemoveEmpty={() => {
                setRemoveEmptyFolders((current) => !current);
              }}
              onDestinationChange={setDestination}
              onPickOutputFolder={() => {
                void pickOutputFolder();
              }}
              isLightTheme={isLightTheme}
            />
          ) : null}
          {step === REVIEW_INDEX ? (
            <SavePreset
              existingNames={presets.map((preset) => preset.name)}
              onSave={savePreset}
              isLightTheme={isLightTheme}
            />
          ) : null}
        </div>

        {pickerError ? (
          <p role="alert" className="mt-3 font-body text-sm">
            {pickerError}
          </p>
        ) : null}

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
              disabled={isStartBlocked}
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
