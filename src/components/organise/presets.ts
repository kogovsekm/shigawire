/**
 * Saved organise choices, kept in this app's local storage. The folder and the
 * destination are never saved, so a preset cannot change where results go.
 */
import type { ArrangeStep, DateStep } from "../../types/electronApi";
import type { SplitDraft } from "./SplitStep";

export type PresetSettings = {
  dates: DateStep;
  arrange: ArrangeStep;
  split: SplitDraft;
  renameByDate: boolean;
  separateTypes: boolean;
  moveDuplicates: boolean;
  removeEmptyFolders: boolean;
};

export type Preset = {
  name: string;
  settings: PresetSettings;
};

const STORAGE_KEY = "shigawire-organise-presets";

const DATE_STEPS: ReadonlyArray<DateStep> = [
  "keep",
  "modifiedToCreated",
  "createdToModified",
  "earliest",
  "taken",
];
const ARRANGE_STEPS: ReadonlyArray<ArrangeStep> = [
  "keep",
  "yearMonth",
  "year",
  "mergeMonths",
  "flattenAll",
];
const SPLIT_KINDS: ReadonlyArray<SplitDraft["kind"]> = [
  "none",
  "bySize",
  "byCount",
  "maxFiles",
];
const SPLIT_SCOPES: ReadonlyArray<SplitDraft["scope"]> = [
  "perFolder",
  "together",
];

/**
 * @description Narrows an unknown value to a plain object.
 * @param value Candidate value.
 * @returns True for non-null objects.
 */
const isObject = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null;
};

/**
 * @description Checks one stored preset before it is trusted.
 * @param value Stored entry.
 * @returns The preset, or null when any part is missing or unknown.
 */
const parsePreset = (value: unknown): Preset | null => {
  if (!isObject(value) || !isObject(value.settings)) {
    return null;
  }

  const { name, settings } = value;
  const { split, renameByDate, separateTypes, moveDuplicates } = settings;
  const { removeEmptyFolders } = settings;
  if (typeof name !== "string" || !name.trim() || !isObject(split)) {
    return null;
  }

  const dates = DATE_STEPS.find((step) => step === settings.dates);
  const arrange = ARRANGE_STEPS.find((step) => step === settings.arrange);
  const kind = SPLIT_KINDS.find((item) => item === split.kind);
  const scope = SPLIT_SCOPES.find((item) => item === split.scope);
  const { folderText, maxText } = split;
  if (
    !dates ||
    !arrange ||
    !kind ||
    !scope ||
    typeof folderText !== "string" ||
    typeof maxText !== "string" ||
    typeof renameByDate !== "boolean" ||
    typeof separateTypes !== "boolean" ||
    typeof moveDuplicates !== "boolean" ||
    typeof removeEmptyFolders !== "boolean"
  ) {
    return null;
  }

  return {
    name,
    settings: {
      dates,
      arrange,
      split: { kind, scope, folderText, maxText },
      renameByDate,
      separateTypes,
      moveDuplicates,
      removeEmptyFolders,
    },
  };
};

/**
 * @description Reads the saved presets, leaving out anything unreadable.
 * @returns Presets in the order they were saved.
 */
export const loadPresets = (): Array<Preset> => {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "[]",
    );
    if (!Array.isArray(stored)) {
      return [];
    }
    return stored
      .map(parsePreset)
      .filter((preset): preset is Preset => preset !== null);
  } catch {
    return [];
  }
};

/**
 * @description Stores the whole list of presets.
 * @param presets Presets to keep.
 * @returns False when storage refused them.
 */
export const storePresets = (presets: Array<Preset>): boolean => {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(presets));
    return true;
  } catch {
    return false;
  }
};
