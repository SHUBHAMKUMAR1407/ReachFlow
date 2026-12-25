import { createHmac, timingSafeEqual } from 'node:crypto';

export type TrackingAction = 'open' | 'click';

export interface TrackingClaims {
  emailId: string;
  sheetId: string;
  sheetName: string;
  target: string;
}

function signingKey(): string {
  const key = process.env.TRACKING_SIGNING_SECRET;
  if (!key || Buffer.byteLength(key, 'utf8') < 32) {
    throw new Error('Configure TRACKING_SIGNING_SECRET with at least 32 random bytes');
  }
  return key;
}

export function assertTrackingConfigured(): void {
  signingKey();
  const base = new URL(process.env.NEXT_PUBLIC_BASE_URL || '');
  if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password) {
    throw new Error('Configure NEXT_PUBLIC_BASE_URL with the application HTTP(S) origin');
  }
}

function signature(action: TrackingAction, claims: TrackingClaims): string {
  // Keep this versioned compact JSON contract identical to the Lambda worker.
  const payload = JSON.stringify([1, action, claims.emailId, claims.sheetId, claims.sheetName, claims.target]);
  return createHmac('sha256', signingKey()).update(payload, 'utf8').digest('hex');
}

function validClaims(action: TrackingAction, claims: TrackingClaims): boolean {
  if (!claims.emailId || claims.emailId.length > 256 || claims.sheetName.length > 100) return false;
  if (claims.sheetId && !/^[A-Za-z0-9_-]{10,200}$/.test(claims.sheetId)) return false;
  if (action === 'open') return claims.target === '';
  try {
    const target = new URL(claims.target);
    return ['http:', 'https:'].includes(target.protocol) && !target.username && !target.password;
  } catch {
    return false;
  }
}

export function createTrackingUrl(
  action: TrackingAction,
  emailId: string,
  spreadsheetId = '',
  sheetName = 'Sheet1',
  target = '',
): string {
  assertTrackingConfigured();
  const claims = { emailId, sheetId: spreadsheetId, sheetName: sheetName || 'Sheet1', target };
  if (!validClaims(action, claims)) throw new Error('Invalid tracking link parameters');
  const url = new URL(`/api/trk/${action}`, process.env.NEXT_PUBLIC_BASE_URL);
  url.search = new URLSearchParams({
    v: '1', emailId, sheetId: claims.sheetId, sheetName: claims.sheetName,
    ...(action === 'click' ? { url: target } : {}), sig: signature(action, claims),
  }).toString();
  return url.toString();
}

/** Reject unsigned legacy links and ambiguous query parameters before any writes or redirects. */
export function verifyTrackingParameters(action: TrackingAction, params: URLSearchParams): TrackingClaims | null {
  const fields = ['v', 'emailId', 'sheetId', 'sheetName', 'url', 'sig'];
  if (fields.some(field => params.getAll(field).length > 1) || params.get('v') !== '1') return null;
  const provided = params.get('sig') || '';
  if (!/^[a-f0-9]{64}$/.test(provided)) return null;
  const claims = {
    emailId: params.get('emailId') || '', sheetId: params.get('sheetId') || '',
    sheetName: params.get('sheetName') || 'Sheet1', target: params.get('url') || '',
  };
  if (!validClaims(action, claims)) return null;
  try {
    return timingSafeEqual(Buffer.from(provided, 'hex'), Buffer.from(signature(action, claims), 'hex')) ? claims : null;
  } catch {
    return null;
  }
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function decodeAttribute(value: string): string {
  return value.replace(/&(?:amp|quot|apos|lt|gt|#\d+|#x[0-9a-f]+);/gi, entity => {
    const named: Record<string, string> = { '&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>' };
    const match = /^&#(x[0-9a-f]+|\d+);$/i.exec(entity);
    if (!match) return named[entity.toLowerCase()] || entity;
    const point = match[1][0].toLowerCase() === 'x' ? parseInt(match[1].slice(1), 16) : Number(match[1]);
    return point <= 0x10ffff ? String.fromCodePoint(point) : entity;
  });
}

export function appendTrackingPixel(html: string, emailId: string, sheetId?: string, sheetName?: string): string {
  const url = escapeAttribute(createTrackingUrl('open', emailId, sheetId, sheetName));
  const pixel = `<img src="${url}" alt="" width="1" height="1" style="display:block;border:0;width:1px;height:1px" />`;
  return html.includes('</body>') ? html.replace('</body>', `${pixel}</body>`) : html + pixel;
}

export function wrapTrackingLinks(html: string, emailId: string, sheetId?: string, sheetName?: string): string {
  return html.replace(/(<a\b[^>]*?\bhref\s*=\s*)(["'])(.*?)\2/gi,
    (match: string, prefix: string, quote: string, href: string) => {
      const target = decodeAttribute(href);
      if (!/^https?:\/\//i.test(target) || target.includes('/api/trk/')) return match;
      if (!validClaims('click', { emailId, sheetId: sheetId || '', sheetName: sheetName || 'Sheet1', target })) return match;
      const url = createTrackingUrl('click', emailId, sheetId, sheetName, target);
      return `${prefix}${quote}${escapeAttribute(url)}${quote}`;
    });
}

export function addTrackingViewLink(html: string, emailId: string, sheetId?: string, sheetName?: string): string {
  const url = escapeAttribute(createTrackingUrl('click', emailId, sheetId, sheetName, new URL(process.env.NEXT_PUBLIC_BASE_URL || '').origin));
  const link = `<div style="text-align:center;padding:20px;font-size:12px"><a href="${url}">View in browser</a></div>`;
  return html.includes('</body>') ? html.replace('</body>', `${link}</body>`) : html + link;
}
