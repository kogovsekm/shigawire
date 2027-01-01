import { showAsModal } from "./showAsModal";

type UpdateOverlayProps = {
  theme: "dark" | "light";
  version: string;
  percent: number;
};

/**
 * @description Blocks the whole window while an update downloads and installs.
 * @param props Component props.
 * @param props.theme Active colour theme.
 * @param props.version Version being installed.
 * @param props.percent Download progress from 0 to 100.
 * @returns Full-window modal that cannot be dismissed.
 */
export const UpdateOverlay = ({
  theme,
  version,
  percent,
}: UpdateOverlayProps) => {
  const isLightTheme = theme === "light";
  const isDownloaded = percent >= 100;

  return (
    <dialog
      ref={showAsModal}
      {...{ closedby: "none" }}
      onCancel={(event) => {
        event.preventDefault();
      }}
      aria-labelledby="update-overlay-title"
      className={`fixed inset-0 m-0 h-full max-h-none w-full max-w-none border-0 outline-hidden ${isLightTheme ? "bg-[#f7ede3] text-[#4b3a2d]" : "bg-[#0e1019] text-[#d5d9e4]"}`}
    >
      <div className="flex h-full flex-col items-center justify-center gap-5 px-6 text-center">
        <svg viewBox="0 0 640 640" className="h-40 w-40" aria-hidden="true">
          <path
            className="update-wire"
            pathLength="1"
            d="M108 608 L76 608 Q20 608 20 552 L20 88 Q20 32 76 32 L564 32 Q620 32 620 88 L620 552 Q620 608 564 608 L238 608"
            fill="none"
            stroke="#e29259"
            strokeWidth="34"
            strokeLinecap="round"
          />
          <circle cx="450" cy="208" r="62" fill="#e5c07b" />
          <path
            d="M42 508 C168 348 258 328 348 418 C428 498 498 448 598 398 L598 552 Q598 586 564 586 L76 586 Q42 586 42 552 Z"
            fill="#b9542f"
          />
        </svg>
        <h1
          id="update-overlay-title"
          className="font-display text-2xl font-semibold"
        >
          {isDownloaded ? "Installing" : "Downloading"} version {version}
        </h1>
        <progress
          max={100}
          value={percent}
          aria-label="Download progress"
          className={`update-progress h-2 w-full max-w-sm rounded-full ${isLightTheme ? "bg-[#e6d5c6]" : "bg-[#1f2235]"}`}
        />
        <p className="text-sm opacity-80">
          {percent}% — Shigawire restarts by itself. Please keep it open.
        </p>
      </div>
    </dialog>
  );
};
