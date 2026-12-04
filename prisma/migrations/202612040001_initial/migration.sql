BEGIN;
-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "WorkspaceRole" AS ENUM ('OWNER', 'ADMIN', 'MEMBER');

-- CreateEnum
CREATE TYPE "EmailProvider" AS ENUM ('SMTP', 'SES');

-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'RUNNING', 'PAUSED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RecipientStatus" AS ENUM ('PENDING', 'SENT', 'REPLIED', 'BOUNCED', 'COMPLAINED', 'UNSUBSCRIBED', 'SUPPRESSED', 'FAILED');

-- CreateEnum
CREATE TYPE "EmailJobStatus" AS ENUM ('PENDING', 'RETRY', 'CLAIMED', 'SENDING', 'SENT', 'FAILED', 'UNCERTAIN', 'SUPPRESSED');

-- CreateEnum
CREATE TYPE "DeliveryAttemptStatus" AS ENUM ('CLAIMED', 'SENDING', 'SENT', 'FAILED', 'UNCERTAIN', 'SUPPRESSED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "EmailEventType" AS ENUM ('SENT', 'DELIVERED', 'OPENED', 'CLICKED', 'REPLIED', 'BOUNCED', 'COMPLAINED', 'UNSUBSCRIBED');

-- CreateEnum
CREATE TYPE "SuppressionReason" AS ENUM ('UNSUBSCRIBE', 'COMPLAINT', 'BOUNCE', 'MANUAL');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Workspace" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Workspace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceMember" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "WorkspaceRole" NOT NULL DEFAULT 'MEMBER',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "WorkspaceMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailAccount" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "provider" "EmailProvider" NOT NULL,
    "fromEmail" TEXT NOT NULL,
    "fromName" TEXT,
    "replyTo" TEXT,
    "encryptedCredentials" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "EmailAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Contact" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "normalizedEmail" TEXT NOT NULL,
    "firstName" TEXT,
    "lastName" TEXT,
    "company" TEXT,
    "attributes" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContactList" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ContactList_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContactListMember" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "contactListId" UUID NOT NULL,
    "contactId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContactListMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Campaign" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "status" "CampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "emailAccountId" UUID,
    "contactListId" UUID,
    "emailTemplateId" UUID,
    "subject" TEXT NOT NULL,
    "htmlContent" TEXT NOT NULL,
    "textBody" TEXT,
    "scheduledAt" TIMESTAMPTZ(3),
    "startedAt" TIMESTAMPTZ(3),
    "completedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignRecipient" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "contactId" UUID NOT NULL,
    "emailId" UUID NOT NULL,
    "personalization" JSONB NOT NULL DEFAULT '{}',
    "normalizedEmail" TEXT NOT NULL,
    "status" "RecipientStatus" NOT NULL DEFAULT 'PENDING',
    "sentAt" TIMESTAMPTZ(3),
    "repliedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CampaignRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailTemplate" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "htmlBody" TEXT NOT NULL,
    "textBody" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "EmailTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailEvent" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "dedupKey" TEXT NOT NULL,
    "campaignRecipientId" UUID,
    "contactId" UUID,
    "emailJobId" UUID,
    "type" "EmailEventType" NOT NULL,
    "reason" TEXT,
    "target" TEXT,
    "provider" TEXT,
    "providerEventId" TEXT,
    "providerMessageId" TEXT,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FollowUpRule" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "emailTemplateId" UUID,
    "stepKey" TEXT NOT NULL,
    "delaySeconds" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "stopOnReply" BOOLEAN NOT NULL DEFAULT true,
    "subject" TEXT,
    "htmlBody" TEXT,
    "textBody" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "FollowUpRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailJob" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "campaignRecipientId" UUID NOT NULL,
    "emailAccountId" UUID NOT NULL,
    "stepKey" TEXT NOT NULL DEFAULT 'initial',
    "deliveryId" UUID NOT NULL,
    "status" "EmailJobStatus" NOT NULL DEFAULT 'PENDING',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseToken" UUID,
    "leaseExpiresAt" TIMESTAMPTZ(3),
    "providerMessageId" TEXT,
    "lastErrorCode" TEXT,
    "sentAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "EmailJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliveryAttempt" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "emailJobId" UUID NOT NULL,
    "attemptNumber" INTEGER NOT NULL,
    "leaseToken" UUID NOT NULL,
    "status" "DeliveryAttemptStatus" NOT NULL DEFAULT 'CLAIMED',
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseExpiresAt" TIMESTAMPTZ(3) NOT NULL,
    "providerCalledAt" TIMESTAMPTZ(3),
    "completedAt" TIMESTAMPTZ(3),
    "providerMessageId" TEXT,
    "errorCode" TEXT,

    CONSTRAINT "DeliveryAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SuppressionEntry" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "normalizedEmail" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "reason" "SuppressionReason" NOT NULL,
    "source" TEXT,
    "suppressedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SuppressionEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UnsubscribeToken" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "contactId" UUID NOT NULL,
    "tokenHash" VARCHAR(64) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3),
    "usedAt" TIMESTAMPTZ(3),
    "revokedAt" TIMESTAMPTZ(3),
    "lastUsedAt" TIMESTAMPTZ(3),
    "useCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UnsubscribeToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntegrationSetting" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "externalId" TEXT,
    "settingKey" TEXT NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "IntegrationSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "actorMemberId" UUID,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Workspace_slug_key" ON "Workspace"("slug");

-- CreateIndex
CREATE INDEX "WorkspaceMember_userId_idx" ON "WorkspaceMember"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceMember_workspaceId_id_key" ON "WorkspaceMember"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceMember_workspaceId_userId_key" ON "WorkspaceMember"("workspaceId", "userId");

-- CreateIndex
CREATE INDEX "EmailAccount_workspaceId_active_idx" ON "EmailAccount"("workspaceId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "EmailAccount_workspaceId_id_key" ON "EmailAccount"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Contact_workspaceId_id_key" ON "Contact"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Contact_workspaceId_normalizedEmail_key" ON "Contact"("workspaceId", "normalizedEmail");

-- CreateIndex
CREATE UNIQUE INDEX "ContactList_workspaceId_id_key" ON "ContactList"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ContactList_workspaceId_name_key" ON "ContactList"("workspaceId", "name");

-- CreateIndex
CREATE INDEX "ContactListMember_workspaceId_contactId_idx" ON "ContactListMember"("workspaceId", "contactId");

-- CreateIndex
CREATE UNIQUE INDEX "ContactListMember_workspaceId_id_key" ON "ContactListMember"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ContactListMember_workspaceId_contactListId_contactId_key" ON "ContactListMember"("workspaceId", "contactListId", "contactId");

-- CreateIndex
CREATE INDEX "Campaign_workspaceId_status_scheduledAt_idx" ON "Campaign"("workspaceId", "status", "scheduledAt");

-- CreateIndex
CREATE INDEX "Campaign_workspaceId_emailAccountId_idx" ON "Campaign"("workspaceId", "emailAccountId");

-- CreateIndex
CREATE INDEX "Campaign_workspaceId_contactListId_idx" ON "Campaign"("workspaceId", "contactListId");

-- CreateIndex
CREATE INDEX "Campaign_workspaceId_emailTemplateId_idx" ON "Campaign"("workspaceId", "emailTemplateId");

-- CreateIndex
CREATE UNIQUE INDEX "Campaign_workspaceId_id_key" ON "Campaign"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Campaign_workspaceId_requestKey_key" ON "Campaign"("workspaceId", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignRecipient_emailId_key" ON "CampaignRecipient"("emailId");

-- CreateIndex
CREATE INDEX "CampaignRecipient_workspaceId_contactId_idx" ON "CampaignRecipient"("workspaceId", "contactId");

-- CreateIndex
CREATE INDEX "CampaignRecipient_workspaceId_campaignId_status_idx" ON "CampaignRecipient"("workspaceId", "campaignId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignRecipient_workspaceId_id_key" ON "CampaignRecipient"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignRecipient_workspaceId_campaignId_contactId_key" ON "CampaignRecipient"("workspaceId", "campaignId", "contactId");

-- CreateIndex
CREATE INDEX "EmailTemplate_workspaceId_name_idx" ON "EmailTemplate"("workspaceId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "EmailTemplate_workspaceId_id_key" ON "EmailTemplate"("workspaceId", "id");

-- CreateIndex
CREATE INDEX "EmailEvent_workspaceId_campaignRecipientId_occurredAt_idx" ON "EmailEvent"("workspaceId", "campaignRecipientId", "occurredAt");

-- CreateIndex
CREATE INDEX "EmailEvent_workspaceId_contactId_occurredAt_idx" ON "EmailEvent"("workspaceId", "contactId", "occurredAt");

-- CreateIndex
CREATE INDEX "EmailEvent_workspaceId_emailJobId_idx" ON "EmailEvent"("workspaceId", "emailJobId");

-- CreateIndex
CREATE INDEX "EmailEvent_workspaceId_providerMessageId_idx" ON "EmailEvent"("workspaceId", "providerMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "EmailEvent_workspaceId_id_key" ON "EmailEvent"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "EmailEvent_workspaceId_dedupKey_key" ON "EmailEvent"("workspaceId", "dedupKey");

-- CreateIndex
CREATE UNIQUE INDEX "EmailEvent_workspaceId_provider_providerEventId_key" ON "EmailEvent"("workspaceId", "provider", "providerEventId");

-- CreateIndex
CREATE INDEX "FollowUpRule_workspaceId_emailTemplateId_idx" ON "FollowUpRule"("workspaceId", "emailTemplateId");

-- CreateIndex
CREATE UNIQUE INDEX "FollowUpRule_workspaceId_id_key" ON "FollowUpRule"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "FollowUpRule_workspaceId_campaignId_stepKey_key" ON "FollowUpRule"("workspaceId", "campaignId", "stepKey");

-- CreateIndex
CREATE UNIQUE INDEX "EmailJob_deliveryId_key" ON "EmailJob"("deliveryId");

-- CreateIndex
CREATE INDEX "EmailJob_status_availableAt_idx" ON "EmailJob"("status", "availableAt");

-- CreateIndex
CREATE INDEX "EmailJob_status_leaseExpiresAt_idx" ON "EmailJob"("status", "leaseExpiresAt");

-- CreateIndex
CREATE INDEX "EmailJob_workspaceId_status_availableAt_idx" ON "EmailJob"("workspaceId", "status", "availableAt");

-- CreateIndex
CREATE INDEX "EmailJob_workspaceId_emailAccountId_idx" ON "EmailJob"("workspaceId", "emailAccountId");

-- CreateIndex
CREATE INDEX "EmailJob_workspaceId_providerMessageId_idx" ON "EmailJob"("workspaceId", "providerMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "EmailJob_workspaceId_id_key" ON "EmailJob"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "EmailJob_workspaceId_campaignRecipientId_stepKey_key" ON "EmailJob"("workspaceId", "campaignRecipientId", "stepKey");

-- CreateIndex
CREATE INDEX "DeliveryAttempt_workspaceId_status_startedAt_idx" ON "DeliveryAttempt"("workspaceId", "status", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryAttempt_workspaceId_id_key" ON "DeliveryAttempt"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryAttempt_workspaceId_emailJobId_attemptNumber_key" ON "DeliveryAttempt"("workspaceId", "emailJobId", "attemptNumber");

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryAttempt_workspaceId_leaseToken_key" ON "DeliveryAttempt"("workspaceId", "leaseToken");

-- CreateIndex
CREATE INDEX "SuppressionEntry_workspaceId_active_idx" ON "SuppressionEntry"("workspaceId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "SuppressionEntry_workspaceId_id_key" ON "SuppressionEntry"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "SuppressionEntry_workspaceId_normalizedEmail_key" ON "SuppressionEntry"("workspaceId", "normalizedEmail");

-- CreateIndex
CREATE UNIQUE INDEX "UnsubscribeToken_tokenHash_key" ON "UnsubscribeToken"("tokenHash");

-- CreateIndex
CREATE INDEX "UnsubscribeToken_workspaceId_contactId_idx" ON "UnsubscribeToken"("workspaceId", "contactId");

-- CreateIndex
CREATE INDEX "UnsubscribeToken_expiresAt_idx" ON "UnsubscribeToken"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "UnsubscribeToken_workspaceId_id_key" ON "UnsubscribeToken"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "IntegrationSetting_workspaceId_id_key" ON "IntegrationSetting"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "IntegrationSetting_workspaceId_provider_settingKey_key" ON "IntegrationSetting"("workspaceId", "provider", "settingKey");

-- CreateIndex
CREATE INDEX "AuditLog_workspaceId_createdAt_idx" ON "AuditLog"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_workspaceId_actorMemberId_idx" ON "AuditLog"("workspaceId", "actorMemberId");

-- CreateIndex
CREATE INDEX "AuditLog_workspaceId_entityType_entityId_idx" ON "AuditLog"("workspaceId", "entityType", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "AuditLog_workspaceId_id_key" ON "AuditLog"("workspaceId", "id");

-- AddForeignKey
ALTER TABLE "WorkspaceMember" ADD CONSTRAINT "WorkspaceMember_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceMember" ADD CONSTRAINT "WorkspaceMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailAccount" ADD CONSTRAINT "EmailAccount_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contact" ADD CONSTRAINT "Contact_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContactList" ADD CONSTRAINT "ContactList_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContactListMember" ADD CONSTRAINT "ContactListMember_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContactListMember" ADD CONSTRAINT "ContactListMember_workspaceId_contactListId_fkey" FOREIGN KEY ("workspaceId", "contactListId") REFERENCES "ContactList"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContactListMember" ADD CONSTRAINT "ContactListMember_workspaceId_contactId_fkey" FOREIGN KEY ("workspaceId", "contactId") REFERENCES "Contact"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_workspaceId_emailAccountId_fkey" FOREIGN KEY ("workspaceId", "emailAccountId") REFERENCES "EmailAccount"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_workspaceId_contactListId_fkey" FOREIGN KEY ("workspaceId", "contactListId") REFERENCES "ContactList"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_workspaceId_emailTemplateId_fkey" FOREIGN KEY ("workspaceId", "emailTemplateId") REFERENCES "EmailTemplate"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignRecipient" ADD CONSTRAINT "CampaignRecipient_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignRecipient" ADD CONSTRAINT "CampaignRecipient_workspaceId_campaignId_fkey" FOREIGN KEY ("workspaceId", "campaignId") REFERENCES "Campaign"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignRecipient" ADD CONSTRAINT "CampaignRecipient_workspaceId_contactId_fkey" FOREIGN KEY ("workspaceId", "contactId") REFERENCES "Contact"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailTemplate" ADD CONSTRAINT "EmailTemplate_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailEvent" ADD CONSTRAINT "EmailEvent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailEvent" ADD CONSTRAINT "EmailEvent_workspaceId_campaignRecipientId_fkey" FOREIGN KEY ("workspaceId", "campaignRecipientId") REFERENCES "CampaignRecipient"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailEvent" ADD CONSTRAINT "EmailEvent_workspaceId_contactId_fkey" FOREIGN KEY ("workspaceId", "contactId") REFERENCES "Contact"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailEvent" ADD CONSTRAINT "EmailEvent_workspaceId_emailJobId_fkey" FOREIGN KEY ("workspaceId", "emailJobId") REFERENCES "EmailJob"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUpRule" ADD CONSTRAINT "FollowUpRule_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUpRule" ADD CONSTRAINT "FollowUpRule_workspaceId_campaignId_fkey" FOREIGN KEY ("workspaceId", "campaignId") REFERENCES "Campaign"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUpRule" ADD CONSTRAINT "FollowUpRule_workspaceId_emailTemplateId_fkey" FOREIGN KEY ("workspaceId", "emailTemplateId") REFERENCES "EmailTemplate"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailJob" ADD CONSTRAINT "EmailJob_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailJob" ADD CONSTRAINT "EmailJob_workspaceId_campaignRecipientId_fkey" FOREIGN KEY ("workspaceId", "campaignRecipientId") REFERENCES "CampaignRecipient"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailJob" ADD CONSTRAINT "EmailJob_workspaceId_emailAccountId_fkey" FOREIGN KEY ("workspaceId", "emailAccountId") REFERENCES "EmailAccount"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryAttempt" ADD CONSTRAINT "DeliveryAttempt_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryAttempt" ADD CONSTRAINT "DeliveryAttempt_workspaceId_emailJobId_fkey" FOREIGN KEY ("workspaceId", "emailJobId") REFERENCES "EmailJob"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuppressionEntry" ADD CONSTRAINT "SuppressionEntry_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UnsubscribeToken" ADD CONSTRAINT "UnsubscribeToken_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UnsubscribeToken" ADD CONSTRAINT "UnsubscribeToken_workspaceId_contactId_fkey" FOREIGN KEY ("workspaceId", "contactId") REFERENCES "Contact"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntegrationSetting" ADD CONSTRAINT "IntegrationSetting_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_workspaceId_actorMemberId_fkey" FOREIGN KEY ("workspaceId", "actorMemberId") REFERENCES "WorkspaceMember"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Additional database invariants that Prisma's schema language cannot express.
ALTER TABLE "EmailJob" ADD CONSTRAINT "EmailJob_attempt_bounds" CHECK ("attemptCount" >= 0 AND "maxAttempts" BETWEEN 1 AND 10 AND "attemptCount" <= "maxAttempts");
ALTER TABLE "EmailJob" ADD CONSTRAINT "EmailJob_lease_state" CHECK (
  ("status" IN ('CLAIMED', 'SENDING') AND "leaseToken" IS NOT NULL AND "leaseExpiresAt" IS NOT NULL)
  OR ("status" NOT IN ('CLAIMED', 'SENDING') AND "leaseToken" IS NULL AND "leaseExpiresAt" IS NULL)
);
ALTER TABLE "EmailJob" ADD CONSTRAINT "EmailJob_step_key" CHECK (length(btrim("stepKey")) BETWEEN 1 AND 200);
ALTER TABLE "DeliveryAttempt" ADD CONSTRAINT "DeliveryAttempt_bounds" CHECK ("attemptNumber" > 0 AND "leaseExpiresAt" > "startedAt");
ALTER TABLE "FollowUpRule" ADD CONSTRAINT "FollowUpRule_delay" CHECK ("delaySeconds" >= 0 AND length(btrim("stepKey")) BETWEEN 1 AND 200);
ALTER TABLE "Contact" ADD CONSTRAINT "Contact_normalized_email" CHECK ("normalizedEmail" = lower(btrim("normalizedEmail")) AND length("normalizedEmail") BETWEEN 3 AND 320);
ALTER TABLE "SuppressionEntry" ADD CONSTRAINT "SuppressionEntry_normalized_email" CHECK ("normalizedEmail" = lower(btrim("normalizedEmail")) AND length("normalizedEmail") BETWEEN 3 AND 320);
ALTER TABLE "UnsubscribeToken" ADD CONSTRAINT "UnsubscribeToken_hash_count" CHECK ("tokenHash" ~ '^[0-9a-f]{64}$' AND "useCount" >= 0);
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_idempotency" CHECK (length(btrim("requestKey")) BETWEEN 1 AND 200 AND "contentHash" ~ '^[0-9a-f]{64}$');
ALTER TABLE "EmailEvent" ADD CONSTRAINT "EmailEvent_dedup_key" CHECK (length(btrim("dedupKey")) > 0);
ALTER TABLE "EmailAccount" ADD CONSTRAINT "EmailAccount_encrypted_envelope" CHECK (COALESCE(
  jsonb_typeof("encryptedCredentials"::jsonb) = 'object'
  AND "encryptedCredentials"::jsonb ->> 'version' = '1'
  AND jsonb_typeof("encryptedCredentials"::jsonb -> 'nonce') = 'string'
  AND jsonb_typeof("encryptedCredentials"::jsonb -> 'authTag') = 'string'
  AND jsonb_typeof("encryptedCredentials"::jsonb -> 'ciphertext') = 'string', false));
COMMIT;
