import 'server-only';
export function escape(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
export function personalize(template: string, fields: Record<string, unknown>, html: boolean): string {
  return template.replace(/\{\{([^{}]+)\}\}/g, (placeholder, key: string) => {
    const value = fields[key];
    return typeof value === 'string' ? html ? escape(value) : value : placeholder;
  });
}

/** Resolve only the reserved anchor after tracking. Retain the mandatory footer for older mail. */
export function withUnsubscribe(html: string, url: string) {
  const href = escape(url);
  const marker = /<a\b([^>]*?\s)href=(["'])#rf-unsubscribe\2/gi;
  if (marker.test(html)) {
    return html.replace(marker, (_, prefix: string) => '<a' + prefix + 'href="' + href + '"');
  }
  const footer = '<p style="font-size:12px;text-align:center"><a href="' + href + '">Unsubscribe</a></p>';
  return html.includes('</body>') ? html.replace('</body>', footer + '</body>') : html + footer;
}
