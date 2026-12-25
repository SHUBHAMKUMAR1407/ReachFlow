import { boundedText } from '@/lib/auth/body';
import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getPersistenceMode } from '@/lib/database/config';
import { isUuid } from '@/lib/database/authorization';
import { processDatabaseEmailJob } from '@/lib/database/processor';

export const runtime = 'nodejs';
export async function POST(request: Request) {
  const secret = process.env.WORKER_SECRET_TOKEN;
  const actual = Buffer.from(request.headers.get('authorization') || '');
  const expected = Buffer.from(`Bearer ${secret || ''}`);
  if (!secret || secret.length < 32 || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    if (getPersistenceMode() !== 'postgres') return NextResponse.json({ error: 'Database worker unavailable' }, { status: 503 });
    const raw = await boundedText(request, 4096);
    if (raw === null) return NextResponse.json({ error: 'Request too large' }, { status: 413 });
    const body: unknown = JSON.parse(raw);
    if (!body || typeof body !== 'object' || !('jobId' in body) || typeof body.jobId !== 'string' || !isUuid(body.jobId)) {
      return NextResponse.json({ error: 'Invalid job identifier' }, { status: 400 });
    }
    const result = await processDatabaseEmailJob(body.jobId);
    return NextResponse.json(result, { status: result.status === 'retry' ? 503 : 200 });
  } catch {
    return NextResponse.json({ error: 'Job processing unavailable' }, { status: 503 });
  }
}
