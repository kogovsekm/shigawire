import type { ResultFolder } from "../../types/electronApi";
import { formatBytes } from "./format";

const MAX_LISTED_FOLDERS = 20;

type ResultFoldersProps = {
  folders: Array<ResultFolder>;
  isLightTheme: boolean;
};

/**
 * @description Lists folders with their file counts and sizes, shortened when there are many.
 * @param props Component props.
 * @param props.folders Folders to list.
 * @param props.isLightTheme Whether the light theme is active.
 * @returns The folder list.
 */
export const ResultFolders = ({
  folders,
  isLightTheme,
}: ResultFoldersProps) => {
  const hiddenCount = Math.max(0, folders.length - MAX_LISTED_FOLDERS);

  return (
    <ul
      className={`space-y-1 font-body text-sm ${isLightTheme ? "text-[#614a38]" : "text-orange-100/80"}`}
    >
      {folders.slice(0, MAX_LISTED_FOLDERS).map((item) => (
        <li key={item.folder} className="flex justify-between gap-4">
          <span className="truncate font-mono">
            {item.folder || "Selected folder"}
          </span>
          <span className="shrink-0">
            {item.fileCount} {item.fileCount === 1 ? "file" : "files"} —{" "}
            {formatBytes(item.sizeBytes)}
          </span>
        </li>
      ))}
      {hiddenCount > 0 ? <li>and {hiddenCount} more</li> : null}
    </ul>
  );
};
