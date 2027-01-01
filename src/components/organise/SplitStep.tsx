import type { SplitScope, SplitStep as Split } from "../../types/electronApi";
import { ChoiceList } from "./ChoiceList";
import type { Choice } from "./ChoiceList";
import { parsePositiveInteger } from "./format";

type SplitKind = Split["kind"];

export type SplitDraft = {
  kind: SplitKind;
  folderText: string;
  maxText: string;
  scope: SplitScope;
};

const KIND_CHOICES: ReadonlyArray<Choice<SplitKind>> = [
  { value: "none", label: "Don't split" },
  { value: "bySize", label: "Into a number of folders, balanced by size" },
  { value: "byCount", label: "Into a number of folders, balanced by file count" },
  { value: "maxFiles", label: "With at most this many files each" },
];

type SplitStepProps = {
  draft: SplitDraft;
  onChange: (draft: SplitDraft) => void;
  canPoolEverything: boolean;
  isLightTheme: boolean;
};

/**
 * @description Asks how to split the arranged files.
 * @param props Component props.
 * @param props.draft Current answers, numbers kept as typed.
 * @param props.onChange Called with the updated answers.
 * @param props.canPoolEverything Whether splitting everything together keeps the arrangement.
 * @param props.isLightTheme Whether the light theme is active.
 * @returns The split questions.
 */
export const SplitStep = ({
  draft,
  onChange,
  canPoolEverything,
  isLightTheme,
}: SplitStepProps) => {
  const isMaxFiles = draft.kind === "maxFiles";
  const text = isMaxFiles ? draft.maxText : draft.folderText;
  const isInvalid = text !== "" && parsePositiveInteger(text) === null;

  return (
    <div className="grid gap-4">
      <ChoiceList
        legend="Split"
        choices={KIND_CHOICES}
        value={draft.kind}
        onChange={(kind) => {
          onChange({ ...draft, kind });
        }}
        isLightTheme={isLightTheme}
      />
      {draft.kind !== "none" ? (
        <>
          <label
            className={`grid gap-1 font-body ${isLightTheme ? "text-[#4b3a2d]" : "text-[#d5d9e4]"}`}
          >
            {isMaxFiles ? "Files per folder" : "Number of folders"}
            <input
              type="text"
              inputMode="numeric"
              value={text}
              aria-invalid={isInvalid}
              onChange={(event) => {
                const next = event.target.value;
                onChange(
                  isMaxFiles
                    ? { ...draft, maxText: next }
                    : { ...draft, folderText: next },
                );
              }}
              className={`w-48 rounded-xl border px-3 py-2 text-lg ${isLightTheme ? "border-[#b47a52]/35 bg-white" : "border-brand-mid/30 bg-[#171927]"}`}
            />
            <span className="text-sm opacity-75">
              A whole number, 1 or more. A number too large for your files is
              reduced to fit.
            </span>
          </label>
          <ChoiceList
            legend="Where it applies"
            choices={[
              { value: "perFolder", label: "Inside each folder" },
              {
                value: "together",
                label: "To everything together",
                isDisabled: !canPoolEverything,
                ...(canPoolEverything
                  ? {}
                  : { hint: "Not available while arranging by date." }),
              },
            ]}
            value={draft.scope}
            onChange={(scope) => {
              onChange({ ...draft, scope });
            }}
            isLightTheme={isLightTheme}
          />
        </>
      ) : null}
    </div>
  );
};
