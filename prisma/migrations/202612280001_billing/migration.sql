CREATE TABLE "BillingPlan" (
  "key" TEXT PRIMARY KEY,
  "config" JSONB NOT NULL,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE TABLE "BillingAccount" (
  "workspaceId" UUID PRIMARY KEY REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "customerId" TEXT UNIQUE,
  "checkoutId" TEXT UNIQUE,
  "checkoutUntil" TIMESTAMPTZ(3),
  "subscriptionId" TEXT UNIQUE,
  "priceId" TEXT,
  "plan" TEXT NOT NULL DEFAULT 'FREE',
  "interval" TEXT,
  "status" TEXT NOT NULL DEFAULT 'free',
  "periodEnd" TIMESTAMPTZ(3),
  "cancelPending" BOOLEAN NOT NULL DEFAULT false,
  "trialUsed" BOOLEAN NOT NULL DEFAULT false,
  "suspended" BOOLEAN NOT NULL DEFAULT false,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE TABLE "BillingEvent" (
  "id" TEXT PRIMARY KEY,
  "workspaceId" UUID NOT NULL REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "type" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "occurredAt" TIMESTAMPTZ(3) NOT NULL,
  "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "BillingEvent_workspaceId_receivedAt_idx" ON "BillingEvent"("workspaceId","receivedAt");
CREATE TABLE "BillingOperation" (
  "id" UUID PRIMARY KEY,
  "workspaceId" UUID NOT NULL REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "action" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "BillingOperation_workspaceId_createdAt_idx" ON "BillingOperation"("workspaceId","createdAt");
