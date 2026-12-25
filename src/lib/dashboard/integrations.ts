import { googleSetup } from '@/lib/google/config';
import { availableSenders } from '@/lib/database/sender';
import 'server-only';
import { getDatabase } from '@/lib/database/client';
import { requirePermission, type WorkspaceContext } from '@/lib/database/authorization';
import type { IntegrationStatus } from './types';

export async function getIntegrationStatuses(ctx: WorkspaceContext): Promise<IntegrationStatus[]> {
  const db = getDatabase();
  await requirePermission(ctx, 'integration:manage', db);
  const [smtp, ses, ready] = await Promise.all([
    db.emailAccount.count({ where: { workspaceId: ctx.workspaceId, provider: 'SMTP', active: true } }),
    db.integrationSetting.findUnique({ where: { workspaceId_provider_settingKey: { workspaceId: ctx.workspaceId, provider: 'ses', settingKey: 'verified-sender' } }, select: { active: true, externalId: true } }),
    availableSenders(db,ctx.workspaceId),
  ]);
  const queue = !!process.env.AWS_SQS_QUEUE_URL;
  const sheets = !!(process.env.GOOGLE_SERVICE_ACCOUNT_KEY_BASE64 || process.env.GOOGLE_SERVICE_ACCOUNT_KEY || process.env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE || (process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL && process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY));
  const imap = !!(process.env.IMAP_HOST && process.env.IMAP_USER && process.env.IMAP_PASS);
  return [
    { name:'Gmail',scope:'Workspace',configured:ready.some(a=>a.provider==='GMAIL'),
      status:googleSetup().configured ? ready.filter(a=>a.provider==='GMAIL').length+' ready mailboxes' : 'Google setup required',
      description:'Connect a personal Gmail account in Sending accounts. Enable reply tracking there to check campaign threads automatically.' },
    { name: 'SMTP', scope: 'Workspace', configured: smtp > 0, status: smtp > 0 ? `${smtp} active saved account${smtp === 1 ? '' : 's'}` : 'No saved account', description: ready.filter(a=>a.provider==='SMTP').length+' verified SMTP senders. Use Sending accounts to check TLS authentication and domain proof.' },
    { name: 'AWS SES', scope: 'Workspace + platform', configured: !!(ses?.active && ses.externalId), status: ses?.active && ses.externalId ? 'Sender grant provisioned' : 'Administrator provisioning required', description: ready.filter(a=>a.provider==='SES').length+' verified SES senders. Use Sending accounts to check deployment access, identity and quotas.' },
    { name: 'AWS SQS', scope: 'Platform', configured: queue, status: queue ? 'Queue configuration present' : 'Queue URL not configured', description: 'ID-only dispatch needs a deployed worker and its separate authentication. Presence of configuration does not verify AWS resources.' },
    { name: 'Google Sheets', scope: 'Legacy operator', configured: sheets, status: sheets ? 'Platform credential reference present' : 'No platform credential reference', description: 'Shared Sheets is isolated from registered users. Ownership-aware self-service integration remains planned.' },
    { name: 'IMAP', scope: 'Operator mailbox', configured: imap, status: imap ? 'Platform mailbox configuration present' : 'Mailbox not configured', description: 'Scheduled scanning uses an explicit single-workspace server binding. For personal Gmail, use Connect Gmail in Sending accounts.' },
    { name: 'Google Gemini', scope: 'Platform', configured: !!process.env.GEMINI_API_KEY, status: process.env.GEMINI_API_KEY ? 'API key configuration present' : 'API key not configured', description: 'Optional email HTML and follow-up generation. Key presence does not verify provider access.' },
  ];
}
