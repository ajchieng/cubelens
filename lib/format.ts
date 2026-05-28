export function formatSeconds(value: number, digits = 2): string {
  if (!Number.isFinite(value)) {
    return "0.00s";
  }

  return `${value.toFixed(digits)}s`;
}

export function formatNumber(value: number, digits = 2): string {
  if (!Number.isFinite(value)) {
    return "0.00";
  }

  return value.toFixed(digits);
}

export function formatBytes(size: number): string {
  if (!Number.isFinite(size) || size <= 0) {
    return "unknown size";
  }

  const units = ["B", "KB", "MB", "GB"];
  let value = size;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  return `${value.toFixed(1)} ${units[unitIndex]}`;
}
