/**
 * @description Ref callback that opens a dialog as a modal for as long as it is mounted.
 * @param dialog The mounted dialog element, or null.
 * @returns Cleanup that closes the dialog so focus returns to where it was.
 */
export const showAsModal = (
  dialog: HTMLDialogElement | null,
): (() => void) | undefined => {
  if (!dialog) {
    return undefined;
  }

  dialog.showModal();
  return () => {
    dialog.close();
  };
};
