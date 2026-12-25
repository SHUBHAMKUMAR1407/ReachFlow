-- Explicitly revalidate historical senders. Preserve every existing encrypted envelope.
ALTER TABLE "Workspace"
 ADD COLUMN "sendingPaused" BOOLEAN NOT NULL DEFAULT false,
 ADD COLUMN "dailySendLimit" INTEGER NOT NULL DEFAULT 1000;
CREATE TABLE "SendingDomain" (
 "id" UUID NOT NULL PRIMARY KEY,
 "workspaceId" UUID NOT NULL,
 "name" TEXT NOT NULL,
 "selector" TEXT NOT NULL,
 "challenge" TEXT NOT NULL,
 "checkedAt" TIMESTAMPTZ(3),
 "verifiedAt" TIMESTAMPTZ(3),
 "suspended" BOOLEAN NOT NULL DEFAULT false,
 "revision" INTEGER NOT NULL DEFAULT 1,
 "records" JSONB NOT NULL DEFAULT '{}',
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "SendingDomain_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "SendingDomain_workspaceId_name_key" ON "SendingDomain"("workspaceId","name");
CREATE UNIQUE INDEX "SendingDomain_workspaceId_id_key" ON "SendingDomain"("workspaceId","id");
ALTER TABLE "EmailAccount"
 ADD COLUMN "preferred" BOOLEAN,
 ADD COLUMN "source" TEXT NOT NULL DEFAULT 'STORED',
 ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1,
 ADD COLUMN "verifiedAt" TIMESTAMPTZ(3),
 ADD COLUMN "checkedAt" TIMESTAMPTZ(3),
 ADD COLUMN "disconnectedAt" TIMESTAMPTZ(3),
 ADD COLUMN "checkCode" TEXT,
 ADD COLUMN "dailyLimit" INTEGER NOT NULL DEFAULT 250,
 ADD COLUMN "perMinute" INTEGER NOT NULL DEFAULT 30,
 ADD COLUMN "providerLimit" INTEGER,
 ADD COLUMN "providerUsed" INTEGER,
 ADD COLUMN "providerRate" INTEGER,
 ADD COLUMN "signingTokens" TEXT[] DEFAULT ARRAY[]::TEXT[];
CREATE UNIQUE INDEX "EmailAccount_workspaceId_preferred_key" ON "EmailAccount"("workspaceId","preferred");
ALTER TABLE "Campaign" ADD COLUMN "approvedFrom" TEXT;
CREATE INDEX "DeliveryAttempt_workspaceId_providerCalledAt_idx" ON "DeliveryAttempt"("workspaceId","providerCalledAt");
