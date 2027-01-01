type OptionCheckboxProps = {
  label: string;
  hint: string;
  isChecked: boolean;
  onToggle: () => void;
  isLightTheme: boolean;
};

/**
 * @description One optional extra, shown as a native checkbox row.
 * @param props Component props.
 * @param props.label What the option does.
 * @param props.hint Example or detail shown below.
 * @param props.isChecked Whether the option is on.
 * @param props.onToggle Flips the option.
 * @param props.isLightTheme Whether the light theme is active.
 * @returns The checkbox row.
 */
export const OptionCheckbox = ({
  label,
  hint,
  isChecked,
  onToggle,
  isLightTheme,
}: OptionCheckboxProps) => {
  return (
    <label className="option-row cursor-pointer">
      <input
        type="checkbox"
        className="h-5 w-5 shrink-0 accent-brand-mid"
        checked={isChecked}
        onChange={onToggle}
      />
      <span
        className={`font-body ${isLightTheme ? "text-[#4b3a2d]" : "text-[#d5d9e4]"}`}
      >
        <span className="block text-lg">{label}</span>
        <span className="block text-sm opacity-75">{hint}</span>
      </span>
    </label>
  );
};
