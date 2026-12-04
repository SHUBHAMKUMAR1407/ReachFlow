/** Accept a Google Sheets ID or canonical sharing URL, never an arbitrary URL/path. */
export function normalizeSpreadsheetId(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Invalid spreadsheet ID');
  let id = value.trim();
  if (id.startsWith('https://')) {
    const url = new URL(id);
    if (url.hostname !== 'docs.google.com' || url.username || url.password || url.port) throw new Error('Invalid spreadsheet URL');
    id = /^\/spreadsheets\/d\/([A-Za-z0-9_-]+)(?:\/|$)/.exec(url.pathname)?.[1] || '';
  }
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(id)) throw new Error('Invalid spreadsheet ID');
  return id;
}

export function isTrue(value: unknown): boolean {
  return value === true || value === 1 || (typeof value === 'string' && ['true', 'yes', '1'].includes(value.trim().toLowerCase()));
}

export function isSuppressed(recipient: Record<string, unknown>): boolean {
  return Object.entries(recipient).some(([key, value]) => ['suppressed', 'bounced', 'complaint', 'unsubscribed'].includes(key.trim().toLowerCase()) && isTrue(value));
}
