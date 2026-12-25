ALTER TYPE "EmailEventType" ADD VALUE 'REJECTED' BEFORE 'SENT';
ALTER TABLE "UnsubscribeToken" ADD COLUMN "emailJobId" UUID;
ALTER TABLE "UnsubscribeToken" ADD CONSTRAINT "UnsubscribeToken_workspaceId_emailJobId_fkey"
  FOREIGN KEY ("workspaceId","emailJobId") REFERENCES "EmailJob"("workspaceId","id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "UnsubscribeToken_workspaceId_emailJobId_idx" ON "UnsubscribeToken"("workspaceId","emailJobId");
CREATE INDEX "EmailJob_workspaceId_sentAt_idx" ON "EmailJob"("workspaceId","sentAt");
CREATE INDEX "EmailJob_workspaceId_updatedAt_idx" ON "EmailJob"("workspaceId","updatedAt");
CREATE INDEX "CampaignRecipient_workspaceId_consentAt_idx" ON "CampaignRecipient"("workspaceId","consentAt");
