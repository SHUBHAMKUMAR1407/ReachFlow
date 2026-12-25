export function backendOrigin() {
  const value = process.env.BACKEND_URL || (process.env.NODE_ENV === 'development' ? 'http://127.0.0.1:3001' : '');
  if (!value) throw new Error('Set BACKEND_URL to the ReachFlow API origin.');
  const url = new URL(value);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) {
    throw new Error('Use an HTTPS backend origin or local loopback URL.');
  }
  return url.origin;
}
