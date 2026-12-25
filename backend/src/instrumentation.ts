// Start the optional local worker once per dev server, including across hot reloads.
const local = globalThis as typeof globalThis & { reachflowFollowups?: NodeJS.Timeout };

export function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NODE_ENV !== 'development') return;
  if (local.reachflowFollowups) clearTimeout(local.reachflowFollowups);
  const { LOCAL_FOLLOWUPS_ENABLED, AUTH_URL, AUTH_MODE, PERSISTENCE_MODE, CRON_SECRET_TOKEN } = process.env;
  if (LOCAL_FOLLOWUPS_ENABLED !== 'true' || AUTH_URL !== 'http://localhost:3000' ||
      AUTH_MODE !== 'users' || PERSISTENCE_MODE !== 'postgres' || !CRON_SECRET_TOKEN ||
      (process.env.PORT && process.env.PORT !== '3001')) return;

  // Keep the bearer token on loopback. Wait for each drain to finish before scheduling another.
  const schedule = (delay: number) => {
    const timer = setTimeout(async () => {
      try {
        const response = await fetch('http://127.0.0.1:3001/api/cron/followups', {
          method: 'POST',
          headers: { authorization: 'Bearer ' + CRON_SECRET_TOKEN, 'content-type': 'application/json' },
          body: JSON.stringify({ useAI: false }),
          redirect: 'error',
          signal: AbortSignal.timeout(330000),
        });
        await response.body?.cancel();
        if (!response.ok) console.warn('[Local follow-ups] HTTP status', response.status);
      } catch {
        console.warn('[Local follow-ups] Request failed. Retrying in two minutes.');
      } finally {
        if (local.reachflowFollowups === timer) schedule(120000);
      }
    }, delay);
    local.reachflowFollowups = timer;
    timer.unref();
  };
  schedule(8000);
}
