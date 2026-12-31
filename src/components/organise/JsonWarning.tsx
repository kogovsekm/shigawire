type JsonWarningProps = {
  count: number;
  isLightTheme: boolean;
};

/**
 * @description Warns that organising would separate photos from their Takeout .json files.
 * @param props Component props.
 * @param props.count Number of .json files in the folder.
 * @param props.isLightTheme Whether the light theme is active.
 * @returns The warning, or nothing when there are no such files.
 */
export const JsonWarning = ({ count, isLightTheme }: JsonWarningProps) => {
  if (count === 0) {
    return null;
  }

  return (
    <p
      className={`rounded-xl px-3 py-2 font-body text-sm ${isLightTheme ? "bg-amber-50 text-amber-700" : "bg-amber-500/10 text-amber-300/90"}`}
    >
      This folder holds {count} .json {count === 1 ? "file" : "files"}. If it is
      a Google Takeout export, run Google Takeout Manager first: organising now
      would move photos away from their .json files.
    </p>
  );
};
