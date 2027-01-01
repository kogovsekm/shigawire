import { Trash2 } from "lucide-react";

import type { Preset } from "./presets";

type PresetListProps = {
  presets: Array<Preset>;
  canRun: boolean;
  onApply: (preset: Preset) => void;
  onDelete: (name: string) => void;
  isLightTheme: boolean;
};

/**
 * @description The saved presets, each with a button to use or delete it.
 * @param props Component props.
 * @param props.presets Saved presets.
 * @param props.canRun Whether a folder is selected, so a preset can go to review.
 * @param props.onApply Called with the picked preset.
 * @param props.onDelete Called with the name of the preset to remove.
 * @param props.isLightTheme Whether the light theme is active.
 * @returns The list, or nothing when there are no presets.
 */
export const PresetList = ({
  presets,
  canRun,
  onApply,
  onDelete,
  isLightTheme,
}: PresetListProps) => {
  if (presets.length === 0) {
    return null;
  }

  const textClassName = `font-body ${isLightTheme ? "text-[#4b3a2d]" : "text-[#d5d9e4]"}`;

  return (
    <div className="grid gap-2">
      <h2
        className={`font-display text-lg ${isLightTheme ? "text-[#7a5a1d]" : "text-brand-highlight"}`}
      >
        Saved presets
      </h2>
      <p className={`text-sm opacity-75 ${textClassName}`}>
        {canRun
          ? "Pick one to go straight to review."
          : "Pick one to fill in the steps, then select a folder."}
      </p>
      <ul className="grid gap-2">
        {presets.map((preset) => (
          <li key={preset.name} className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                onApply(preset);
              }}
              className={`option-row min-w-0 flex-1 cursor-pointer text-left break-all ${textClassName}`}
            >
              {preset.name}
            </button>
            <button
              type="button"
              onClick={() => {
                onDelete(preset.name);
              }}
              aria-label={`Delete preset ${preset.name}`}
              className={`option-row cursor-pointer ${textClassName}`}
            >
              <Trash2 className="h-5 w-5" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};
