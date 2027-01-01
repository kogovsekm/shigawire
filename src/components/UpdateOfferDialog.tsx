import type { AvailableUpdate } from "../types/electronApi";
import { showAsModal } from "./showAsModal";

type UpdateOfferDialogProps = {
  theme: "dark" | "light";
  update: AvailableUpdate;
  blockedReason: string | null;
  hasFailed: boolean;
  onAccept: () => void;
  onClose: () => void;
};

/**
 * @description Asks the user whether to take the available update.
 * @param props Component props.
 * @param props.theme Active colour theme.
 * @param props.update Release on offer.
 * @param props.blockedReason Why updating must wait, or null when it may start.
 * @param props.hasFailed Whether the previous attempt failed.
 * @param props.onAccept Starts the update.
 * @param props.onClose Dismisses the offer.
 * @returns Modal dialog.
 */
export const UpdateOfferDialog = ({
  theme,
  update,
  blockedReason,
  hasFailed,
  onAccept,
  onClose,
}: UpdateOfferDialogProps) => {
  const isLightTheme = theme === "light";
  const isDownload = update.action === "download";

  return (
    <dialog
      ref={showAsModal}
      onClose={(event) => {
        /** A close event queued before the dialog reopened must not dismiss it. */
        if (!event.currentTarget.open) {
          onClose();
        }
      }}
      aria-labelledby="update-offer-title"
      className={`m-auto w-[min(440px,calc(100vw-2rem))] rounded-3xl border p-6 backdrop:bg-black/60 ${isLightTheme ? "border-[#b47a52]/30 bg-[#fdfaf8] text-[#4b3a2d]" : "border-orange-300/20 bg-stone-950 text-[#d5d9e4]"}`}
    >
      <h1
        id="update-offer-title"
        className="font-display text-2xl font-semibold"
      >
        Version {update.version} is available
      </h1>
      <p className="mt-2 text-sm opacity-80">
        {isDownload
          ? "Download it from the releases page, then replace the app."
          : "Shigawire downloads the update, installs it and restarts."}
      </p>
      {hasFailed ? (
        <p role="alert" className="mt-3 text-sm font-semibold text-rose-500">
          The update did not finish. Check your connection and try again.
        </p>
      ) : null}
      {blockedReason ? (
        <p role="status" className="mt-3 text-sm font-semibold">
          {blockedReason} Update once it is done.
        </p>
      ) : null}
      <div className="mt-5 flex justify-end gap-3">
        <button
          type="button"
          autoFocus
          onClick={onClose}
          className={`rounded-2xl border px-4 py-2 font-display text-base font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-mid ${isLightTheme ? "border-[#b47a52]/35" : "border-orange-100/20"}`}
        >
          Later
        </button>
        <button
          type="button"
          onClick={onAccept}
          disabled={blockedReason !== null}
          className="rounded-2xl bg-linear-to-r from-brand-start via-brand-mid to-brand-end px-4 py-2 font-display text-base font-semibold text-brand-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-mid disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isDownload ? "Download" : "Update now"}
        </button>
      </div>
    </dialog>
  );
};
