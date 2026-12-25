interface ScheduleEvent {
  endpoint?: string;
  resources?: string[];
}

export function selectEndpoint(event: ScheduleEvent) {
  if ('endpoint' in event) return event.endpoint;
  const rule = event.resources?.[0]?.split('/').pop() ?? '';
  return /follow-?up/i.test(rule) ? 'followups' : 'check-replies';
}

export async function lambda_handler(event: ScheduleEvent) {
  const { VERCEL_APP_URL, CRON_SECRET_TOKEN } = process.env;
  if (!VERCEL_APP_URL || !CRON_SECRET_TOKEN) {
    return {
      statusCode: 500,
      body: JSON.stringify({
        success: false,
        error: 'Missing required environment variables. VERCEL_APP_URL and CRON_SECRET_TOKEN must be set.',
      }),
    };
  }
  const endpoint = selectEndpoint(event);
  if (endpoint !== 'check-replies' && endpoint !== 'followups') {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid endpoint' }) };
  }
  try {
    const host = VERCEL_APP_URL.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    if (!host || /[@/?#\s\\]/.test(host)) throw new Error('Invalid origin');
    const url = new URL('https://' + host + '/api/cron/' + endpoint);
    if (url.username || url.password || url.search || url.hash) throw new Error('Invalid URL');
    const response = await fetch(url, {
      headers: {
        Authorization: 'Bearer ' + CRON_SECRET_TOKEN,
        'User-Agent': 'AWS-Lambda-ReachFlow-Cron/1.0',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(330_000),
    });
    const raw = await response.text();
    let result: unknown;
    try {
      result = JSON.parse(raw);
    } catch {
      result = response.ok ? { raw } : { error: raw };
    }
    const success = response.status === 200;
    return {
      statusCode: response.status,
      body: JSON.stringify({ success, endpoint, [success ? 'result' : 'error']: result }),
    };
  } catch {
    return {
      statusCode: 500,
      body: JSON.stringify({ success: false, endpoint, error: 'Cron request failed' }),
    };
  }
}
