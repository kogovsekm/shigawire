import { useEffect, useState } from "react";
import { Download } from "lucide-react";

import type { AvailableUpdate } from "../types/electronApi";
import { UpdateOfferDialog } from "./UpdateOfferDialog";
import { UpdateOverlay } from "./UpdateOverlay";

type UpdateCenterProps = {
  theme: "dark" | "light";
  blockedReason: string | null;
};

/**
 * @description Looks for a newer release on launch and lets the user install it.
 * @param props Component props.
 * @param props.theme Active colour theme.
 * @param props.blockedReason Why updating must wait, or null when it may start.
 * @returns Header update button with its dialogs, or nothing when up to date.
 */
export const UpdateCenter = ({ theme, blockedReason }: UpdateCenterProps) => {
  const [update, setUpdate] = useState<AvailableUpdate | null>(null);
  const [isOfferOpen, setIsOfferOpen] = useState(false);
  const [isInstalling, setIsInstalling] = useState(false);
  const [percent, setPercent] = useState(0);
  const [hasFailed, setHasFailed] = useState(false);

  /** Synchronises with the main process, which owns the update state. */
  useEffect(() => {
    const api = window.takeoutApi;
    if (!api?.checkForUpdate) {
      return undefined;
    }

    /**
     * @description Stores the launch check result and offers it straight away.
     * @returns Promise that resolves once the check is handled.
     */
    const check = async (): Promise<void> => {
      try {
        const found = await api.checkForUpdate();
        if (found) {
          setUpdate(found);
          setIsOfferOpen(true);
        }
      } catch (error: unknown) {
        console.warn("Update check failed:", error);
      }
    };

    void check();
    return api.onUpdateProgress(setPercent);
  }, []);

  if (!update) {
    return null;
  }

  /**
   * @description Starts the install, or opens the download page on macOS.
   * @returns Promise that resolves when the attempt has been handled.
   */
  const handleAccept = async (): Promise<void> => {
    if (blockedReason) {
      return;
    }

    const isInApp = update.action === "install";
    setHasFailed(false);
    setPercent(0);
    setIsOfferOpen(false);
    setIsInstalling(isInApp);

    try {
      await window.takeoutApi.installUpdate();
    } catch (error: unknown) {
      console.warn("Update failed:", error);
      setIsInstalling(false);
      setHasFailed(true);
      setIsOfferOpen(true);
    }
  };

  const label = `Update to version ${update.version}`;
  const isLightTheme = theme === "light";

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setIsOfferOpen(true);
        }}
        aria-label={label}
        title={label}
        className={`relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition focus:outline-hidden focus-visible:ring-2 ${isLightTheme ? "border-[#b86a35]/50 bg-[#fbeadd] text-[#8a4b1f] hover:border-[#8a4b1f] focus-visible:ring-[#9b6641]/45" : "border-brand-mid/60 bg-brand-mid/15 text-brand-mid-hover hover:border-brand-mid-hover focus-visible:ring-brand-start/45"}`}
      >
        <Download className="h-5 w-5" aria-hidden="true" />
        <span
          className="absolute right-0 top-0 h-2.5 w-2.5 rounded-full bg-brand-end"
          aria-hidden="true"
        />
      </button>
      {isOfferOpen ? (
        <UpdateOfferDialog
          theme={theme}
          update={update}
          blockedReason={blockedReason}
          hasFailed={hasFailed}
          onAccept={() => {
            void handleAccept();
          }}
          onClose={() => {
            setIsOfferOpen(false);
          }}
        />
      ) : null}
      {isInstalling ? (
        <UpdateOverlay
          theme={theme}
          version={update.version}
          percent={percent}
        />
      ) : null}
    </>
  );
};
