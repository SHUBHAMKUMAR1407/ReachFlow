ALTER TYPE "EmailProvider" ADD VALUE 'GMAIL';
ALTER TABLE "EmailJob"
  ADD COLUMN "gmailThreadId" TEXT,
  ADD COLUMN "gmailCheckedAt" TIMESTAMPTZ(3);
CREATE INDEX "EmailJob_workspaceId_emailAccountId_gmailCheckedAt_idx"
  ON "EmailJob"("workspaceId", "emailAccountId", "gmailCheckedAt");
