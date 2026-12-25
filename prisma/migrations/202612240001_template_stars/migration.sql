-- Favourites belong to one membership. No backfill or updates to existing designs.
CREATE TABLE "TemplateStar" (
  "workspaceId" UUID NOT NULL,
  "memberId" UUID NOT NULL,
  "key" TEXT NOT NULL,
  "templateId" UUID,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TemplateStar_pkey" PRIMARY KEY ("workspaceId","memberId","key"),
  CONSTRAINT "TemplateStar_target" CHECK (
    ("templateId" IS NULL AND "key" ~ '^starter-[a-z0-9-]{1,60}$')
    OR ("templateId" IS NOT NULL AND "key" = "templateId"::text)
  ),
  CONSTRAINT "TemplateStar_workspaceId_memberId_fkey"
    FOREIGN KEY ("workspaceId","memberId") REFERENCES "WorkspaceMember"("workspaceId","id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TemplateStar_workspaceId_templateId_fkey"
    FOREIGN KEY ("workspaceId","templateId") REFERENCES "EmailTemplate"("workspaceId","id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "TemplateStar_workspaceId_templateId_idx" ON "TemplateStar"("workspaceId","templateId");
