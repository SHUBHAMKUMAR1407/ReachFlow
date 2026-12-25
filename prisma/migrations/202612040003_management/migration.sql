ALTER TYPE "CampaignStatus" ADD VALUE 'FAILED';
ALTER TABLE "Contact" ADD COLUMN "jobTitle" TEXT, ADD COLUMN "phone" TEXT,
  ADD COLUMN "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], ADD COLUMN "archivedAt" TIMESTAMPTZ(3);
ALTER TABLE "Campaign" ADD COLUMN "managed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1, ADD COLUMN "archivedAt" TIMESTAMPTZ(3),
  ADD COLUMN "trackingEnabled" BOOLEAN NOT NULL DEFAULT true, ADD COLUMN "editorBlocks" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "EmailTemplate" ADD COLUMN "category" TEXT NOT NULL DEFAULT 'General',
  ADD COLUMN "archivedAt" TIMESTAMPTZ(3), ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "editorBlocks" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "EmailEvent" ADD COLUMN "readAt" TIMESTAMPTZ(3);
ALTER TABLE "FollowUpRule" ADD COLUMN "sequencePosition" INTEGER;
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_revision_check" CHECK ("revision" > 0);
ALTER TABLE "EmailTemplate" ADD CONSTRAINT "EmailTemplate_revision_check" CHECK ("revision" > 0);
ALTER TABLE "FollowUpRule" ADD CONSTRAINT "FollowUpRule_position_check" CHECK ("sequencePosition" IS NULL OR "sequencePosition" BETWEEN 1 AND 5);
CREATE UNIQUE INDEX "FollowUpRule_workspaceId_campaignId_sequencePosition_key" ON "FollowUpRule"("workspaceId", "campaignId", "sequencePosition");
CREATE INDEX "Contact_workspaceId_archivedAt_createdAt_idx" ON "Contact"("workspaceId", "archivedAt", "createdAt");
CREATE INDEX "Contact_tags_idx" ON "Contact" USING GIN ("tags");
CREATE INDEX "Campaign_workspaceId_archivedAt_updatedAt_idx" ON "Campaign"("workspaceId", "archivedAt", "updatedAt");
