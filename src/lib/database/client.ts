import 'server-only';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';

const connectionCache = globalThis as typeof globalThis & { reachflowDatabase?: PrismaClient };

/** Lazy: importing legacy routes or building the app never connects to a database. */
export function getDatabase(): PrismaClient {
  if (connectionCache.reachflowDatabase) return connectionCache.reachflowDatabase;
  const connectionString = process.env.DATABASE_URL;
  const url = connectionString ? new URL(connectionString) : undefined;
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username || url.pathname.length < 2) {
    throw new Error('Configure a PostgreSQL DATABASE_URL');
  }
  const adapter = new PrismaPg({
    connectionString,
    max: 3,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
    allowExitOnIdle: true,
  });
  const database = new PrismaClient({ adapter, log: [], errorFormat: 'minimal', transactionOptions: { maxWait: 5000, timeout: 15000 } });
  connectionCache.reachflowDatabase = database;
  return database;
}
