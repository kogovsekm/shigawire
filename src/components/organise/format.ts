const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/**
 * @description Formats a byte count into a human-readable string (e.g. 3.20 GB).
 * @param bytes Raw byte count.
 * @returns Formatted size string.
 */
export const formatBytes = (bytes: number): string => {
  if (bytes === 0) {
    return "0 B";
  }
  const exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    BYTE_UNITS.length - 1,
  );
  return `${(bytes / 1024 ** exponent).toFixed(2)} ${BYTE_UNITS[exponent]}`;
};

/**
 * @description Reads a user typed split number.
 * @param text Field content.
 * @returns A whole number of 1 or more, or null when the text is not one.
 */
export const parsePositiveInteger = (text: string): number | null => {
  if (!/^\d+$/.test(text) || Number(text) < 1) {
    return null;
  }
  return Math.min(Number(text), Number.MAX_SAFE_INTEGER);
};
