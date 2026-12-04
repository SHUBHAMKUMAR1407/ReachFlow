import 'server-only';
import { createHmac } from 'node:crypto';
import { getDatabase } from '@/lib/database/client';
import type { PrismaClient } from '@/generated/prisma/client';

/** Atomic fixed-window limiter. No client IP header is trusted by default. */
export async function consumeAuthLimit(scope: string, identity: string, max = 8, windowSeconds = 600, db: PrismaClient = getDatabase()): Promise<boolean> {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error('Authentication secret unavailable');
  const key = createHmac('sha256', secret).update(JSON.stringify([scope, identity])).digest('hex');
  const rows = await db.$queryRaw<{ requests: number }[]>`
    INSERT INTO "AuthRateBucket" ("key", "windowStart", "requests") VALUES (${key}, clock_timestamp(), 1)
    ON CONFLICT ("key") DO UPDATE SET
      "requests" = CASE WHEN "AuthRateBucket"."windowStart" <= clock_timestamp() - make_interval(secs => ${windowSeconds}) THEN 1 ELSE "AuthRateBucket"."requests" + 1 END,
      "windowStart" = CASE WHEN "AuthRateBucket"."windowStart" <= clock_timestamp() - make_interval(secs => ${windowSeconds}) THEN clock_timestamp() ELSE "AuthRateBucket"."windowStart" END
    RETURNING "requests"`;
  return rows[0].requests <= max;
}
