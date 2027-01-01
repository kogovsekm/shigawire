import { useId } from "react";
import type { ReactNode } from "react";

export type Choice<T extends string> = {
  value: T;
  label: string;
  hint?: string;
  isDisabled?: boolean;
};

type ChoiceListProps<T extends string> = {
  legend: string;
  choices: ReadonlyArray<Choice<T>>;
  value: T;
  onChange: (value: T) => void;
  isLightTheme: boolean;
  children?: ReactNode;
};

/**
 * @description One question with a single answer, shown as native radio buttons.
 * @param props Component props.
 * @param props.legend Question shown above the choices.
 * @param props.choices Available answers.
 * @param props.value Selected answer.
 * @param props.onChange Called with the newly picked answer.
 * @param props.isLightTheme Whether the light theme is active.
 * @param props.children Extra controls belonging to the question.
 * @returns A fieldset of radio rows.
 */
export const ChoiceList = <T extends string>({
  legend,
  choices,
  value,
  onChange,
  isLightTheme,
  children,
}: ChoiceListProps<T>) => {
  const name = useId();

  return (
    <fieldset className="grid gap-3">
      <legend
        className={`mb-3 font-display text-lg ${isLightTheme ? "text-[#7a5a1d]" : "text-brand-highlight"}`}
      >
        {legend}
      </legend>
      {choices.map((choice) => (
        <label
          key={choice.value}
          className={`option-row ${choice.isDisabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}
        >
          <input
            type="radio"
            name={name}
            className="h-5 w-5 shrink-0 accent-brand-mid"
            checked={choice.value === value}
            disabled={choice.isDisabled}
            onChange={() => {
              onChange(choice.value);
            }}
          />
          <span
            className={`font-body ${isLightTheme ? "text-[#4b3a2d]" : "text-[#d5d9e4]"}`}
          >
            <span className="block text-lg">{choice.label}</span>
            {choice.hint ? (
              <span className="block text-sm opacity-75">{choice.hint}</span>
            ) : null}
          </span>
        </label>
      ))}
      {children}
    </fieldset>
  );
};
