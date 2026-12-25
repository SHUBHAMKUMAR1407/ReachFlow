ALTER TABLE "Campaign"
  ADD COLUMN "workflow" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "steps" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "timeZone" TEXT NOT NULL DEFAULT 'UTC',
  ADD COLUMN "dailyLimit" INTEGER NOT NULL DEFAULT 50;

ALTER TABLE "CampaignRecipient"
  ADD COLUMN "consentAt" TIMESTAMPTZ(3),
  ADD COLUMN "withdrawnAt" TIMESTAMPTZ(3),
  ADD COLUMN "cursor" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "nextAt" TIMESTAMPTZ(3),
  ADD COLUMN "outcome" TEXT,
  ADD COLUMN "trail" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE INDEX "CampaignRecipient_workspaceId_nextAt_idx" ON "CampaignRecipient" ("workspaceId", "nextAt");
