export function formatSignedMs(value: number | null): string {
  if (value === null) {
    return '—';
  }
  const rounded = Math.round(value);
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded} ms`;
}
