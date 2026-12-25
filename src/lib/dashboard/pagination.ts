export function rangeDays(value: unknown): 7 | 30 | 90 {
  return String(value) === '7' ? 7 : String(value) === '90' ? 90 : 30;
}
export function pageNumber(value: unknown): number {
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 && page <= 10000 ? page : 1;
}
