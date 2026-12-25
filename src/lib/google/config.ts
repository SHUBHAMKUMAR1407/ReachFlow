import 'server-only';

function googleOrigin() {
  try {
    const url = new URL(process.env.AUTH_URL || '');
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
    if (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) return url.origin;
  } catch { /* The setup screen can still explain which setting is missing. */ }
  return null;
}

export function googleSetup() {
  const origin = googleOrigin();
  const id = process.env.AUTH_GOOGLE_ID?.trim();
  const secret = process.env.AUTH_GOOGLE_SECRET?.trim();
  return {
    configured: !!(origin && id?.endsWith('.apps.googleusercontent.com') && secret),
    origin,
    loginCallback: origin && origin + '/api/auth/callback/google',
    gmailCallback: origin && origin + '/api/gmail/callback',
  };
}

export function googleClient() {
  const { configured, origin, gmailCallback } = googleSetup();
  if (!configured || !origin || !gmailCallback) throw new Error('Google OAuth is not configured');
  return {
    origin, redirectUri: gmailCallback,
    clientId: process.env.AUTH_GOOGLE_ID!.trim(),
    clientSecret: process.env.AUTH_GOOGLE_SECRET!.trim(),
  };
}
