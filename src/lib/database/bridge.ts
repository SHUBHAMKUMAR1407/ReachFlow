import 'server-only';
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getRequestWorkspaceContext, AuthorizationError } from '@/lib/database/authorization';
import { createDatabaseCampaign, IdempotencyConflictError } from '@/lib/database/campaigns';
import { enqueuePersistentJob } from '@/lib/sqs';
import { requireRecentOutboxDrain } from '@/lib/database/outbox';

import { getDatabase } from './client';
import { availableSenders } from './sender';

export interface CampaignRequest {
  emailAccountId?:string;
  consent?:boolean;
  recipients: Record<string, string>[];
  subject: string;
  htmlContent: string;
  smtpConfig?: { host: string; port: number; user: string; pass: string };
}

export async function handleDatabaseCampaign(request: Request, body: CampaignRequest) {
  try {
    const context = await getRequestWorkspaceContext(request.headers, 'campaign:send');
    await requireRecentOutboxDrain(context);
    if (body.consent!==true) return NextResponse.json({ message:'Confirm audience consent before sending.' },{status:400});
    const senders=await availableSenders(getDatabase(),context.workspaceId);
    const chosen=body.emailAccountId?senders.find(row=>row.id===body.emailAccountId):senders[0];
    if(!chosen) return NextResponse.json({ message:'Choose a verified workspace sending account.' },{status:400});
    const provider=chosen.provider==='GMAIL'?'gmail' as const:chosen.provider==='SMTP'?'smtp' as const:'ses' as const;
    const campaign = await createDatabaseCampaign(context, {
      subject:body.subject, htmlContent:body.htmlContent, recipients:body.recipients, provider, fromEmail:chosen.fromEmail, emailAccountId:chosen.id,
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
