import 'server-only';
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getRequestWorkspaceContext, AuthorizationError } from '@/lib/database/authorization';
import { createDatabaseCampaign, IdempotencyConflictError } from '@/lib/database/campaigns';
import { enqueuePersistentJob } from '@/lib/sqs';
import { requireRecentOutboxDrain } from '@/lib/database/outbox';
import { getAuthMode } from '@/lib/auth/mode';
import { assertTenantEmailHost } from '@/lib/auth/email-policy';
import { getDatabase } from '@/lib/database/client';

export interface CampaignRequest {
  recipients: Record<string, string>[];
  subject: string;
  htmlContent: string;
  smtpConfig?: { host: string; port: number; user: string; pass: string };
}

export async function handleDatabaseCampaign(request: Request, body: CampaignRequest) {
  try {
    const context = await getRequestWorkspaceContext(request.headers, 'campaign:send');
    const users = getAuthMode() === 'users';
    await requireRecentOutboxDrain(context);
    const provider = process.env.EMAIL_PROVIDER || 'smtp';
    if (provider !== 'smtp' && provider !== 'ses') return NextResponse.json({ message: 'Invalid email provider configuration' }, { status: 503 });
    let smtp = body.smtpConfig;
    if (!users && provider === 'smtp' && (!smtp?.host || !smtp.user || !smtp.pass)) {
      smtp = { host: process.env.SMTP_HOST || '', user: process.env.SMTP_USER || '', pass: process.env.SMTP_PASS || '', port: Number(process.env.SMTP_PORT || '587') };
    }
    if (provider === 'smtp' && (!smtp?.host || !smtp.user || !smtp.pass || !Number.isInteger(smtp.port) || smtp.port < 1 || smtp.port > 65535)) {
      return NextResponse.json({ message: 'Configure the SMTP sender before sending' }, { status: 400 });
    }
    if (users && provider === 'smtp') assertTenantEmailHost(smtp!.host, smtp!.port, 'smtp');
    // Registered owners cannot allocate the operator's global SES identity to themselves.
    const sesGrant = users && provider === 'ses' ? await getDatabase().integrationSetting.findUnique({ where: {
      workspaceId_provider_settingKey: { workspaceId: context.workspaceId, provider: 'ses', settingKey: 'verified-sender' },
    } }) : null;
    if (users && provider === 'ses' && (!sesGrant?.active || !sesGrant.externalId)) return NextResponse.json({ message: 'A deployment administrator must provision your workspace SES identity' }, { status: 403 });
    const fromEmail = provider === 'smtp' ? smtp!.user : users ? sesGrant!.externalId! : process.env.EMAIL_SENDER_ADDRESS || '';
    if (!fromEmail || (provider === 'ses' && !process.env.AWS_SES_REGION)) return NextResponse.json({ message: 'Configure the SES sender and region' }, { status: 400 });
    const campaign = await createDatabaseCampaign(context, {
      ...body, provider, fromEmail, fromName: process.env.EMAIL_SENDER_NAME || 'ReachFlow', smtpConfig: smtp,
    }, request.headers.get('idempotency-key') || randomUUID());
    if (process.env.AWS_SQS_QUEUE_URL) {
      for (const jobId of campaign.jobIds) await enqueuePersistentJob(jobId);
    }
    return NextResponse.json({ message: 'Campaign persisted for delivery', campaignId: campaign.campaignId, recipientCount: campaign.recipientCount, duplicate: campaign.duplicate });
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) return NextResponse.json({ message: 'Workspace access denied' }, { status: 403 });
    if (error instanceof IdempotencyConflictError) return NextResponse.json({ message: 'Idempotency key belongs to another request' }, { status: 409 });
    return NextResponse.json({ message: 'Database campaign processing unavailable' }, { status: 503 });
  }
}
