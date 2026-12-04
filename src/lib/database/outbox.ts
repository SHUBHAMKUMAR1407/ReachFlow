import 'server-only';
import { getDatabase } from '@/lib/database/client';
import { requirePermission, type WorkspaceContext } from '@/lib/database/authorization';

const provider = 'reachflow-system', settingKey = 'outbox-drain';
export async function recordOutboxHeartbeat(workspaceId: string): Promise<void> {
  const database = getDatabase();
  const [clock] = await database.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
  const metadata = { lastRunAt: clock.now.toISOString() };
  await database.integrationSetting.upsert({ where: { workspaceId_provider_settingKey: { workspaceId, provider, settingKey } },
    create: { workspaceId, provider, settingKey, active: true, metadata }, update: { active: true, metadata } });
}

/** An observed recent drain is an admission check, not a promise of future availability. */
export async function requireRecentOutboxDrain(context: WorkspaceContext): Promise<void> {
  const database = getDatabase();
  await requirePermission(context, 'campaign:send', database);
  const heartbeat = await database.integrationSetting.findUnique({ where: { workspaceId_provider_settingKey: { workspaceId: context.workspaceId, provider, settingKey } } });
  const metadata = heartbeat?.metadata;
  const lastRun = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata.lastRunAt : undefined;
  const [clock] = await database.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
  const age = typeof lastRun === 'string' ? clock.now.getTime() - new Date(lastRun).getTime() : NaN;
  if (!heartbeat?.active || !Number.isFinite(age) || age < 0 || age > 10 * 60 * 1000) {
    throw new Error('A recent authenticated outbox drain is required before accepting campaigns');
  }
}
