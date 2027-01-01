import { useId, useState } from "react";

const MAX_NAME_LENGTH = 40;

type SavePresetProps = {
  existingNames: Array<string>;
  onSave: (name: string) => boolean;
  isLightTheme: boolean;
};

/**
 * @description A name field that saves the current choices as a preset.
 * @param props Component props.
 * @param props.existingNames Names already in use.
 * @param props.onSave Stores the preset and reports whether that worked.
 * @param props.isLightTheme Whether the light theme is active.
 * @returns The form.
 */
export const SavePreset = ({
  existingNames,
  onSave,
  isLightTheme,
}: SavePresetProps) => {
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const inputId = useId();
  const trimmedName = name.trim();
  const textClassName = `font-body ${isLightTheme ? "text-[#4b3a2d]" : "text-[#d5d9e4]"}`;

  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const isSaved = onSave(trimmedName);
        setMessage(
          isSaved ? `Saved "${trimmedName}".` : "Could not save the preset.",
        );
        if (isSaved) {
          setName("");
        }
      }}
    >
      <label htmlFor={inputId} className={textClassName}>
        Save these choices as a preset
      </label>
      <div className="flex gap-2">
        <input
          id={inputId}
          type="text"
          value={name}
          maxLength={MAX_NAME_LENGTH}
          placeholder="Preset name"
          onChange={(event) => {
            setName(event.target.value);
            setMessage("");
          }}
          className={`option-row min-w-0 flex-1 ${textClassName}`}
        />
        <button
          type="submit"
          disabled={!trimmedName}
          className={`option-row cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${textClassName}`}
        >
          {existingNames.includes(trimmedName) ? "Replace" : "Save"}
        </button>
      </div>
      <p aria-live="polite" className={`text-sm ${textClassName}`}>
        {message}
      </p>
    </form>
  );
};
