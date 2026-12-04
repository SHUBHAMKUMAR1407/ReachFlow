import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';

const sqsClient = new SQSClient({
  region: process.env.AWS_SQS_REGION || process.env.AWS_SES_REGION || 'us-east-1',
  ...(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY
    ? { credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
        ...(process.env.AWS_SESSION_TOKEN ? { sessionToken: process.env.AWS_SESSION_TOKEN } : {}),
      } }
    : {}),
});

export interface CampaignJob {
  campaignId: string;
  subject: string;
  htmlContent: string;
  recipients: Array<Record<string, string>>;
  trackingSheetId?: string;
  trackingSheetName?: string;
  emailProvider: 'smtp' | 'ses';
  fromAddress: string;
  masterSpreadsheetId?: string;
  masterSheetName?: string;
}

export async function enqueueCampaignJob(job: CampaignJob): Promise<{ success: boolean; error?: string }> {
  const queueUrl = process.env.AWS_SQS_QUEUE_URL;
  
  if (!queueUrl) {
    return { success: false, error: 'AWS_SQS_QUEUE_URL not configured' };
  }

  try {
    const command = new SendMessageCommand({
      QueueUrl: queueUrl,
      // Explicit fields prevent legacy callers from serializing SMTP credentials.
      MessageBody: JSON.stringify({
        campaignId: job.campaignId,
        subject: job.subject,
        htmlContent: job.htmlContent,
        recipients: job.recipients,
        trackingSheetId: job.trackingSheetId,
        trackingSheetName: job.trackingSheetName,
        emailProvider: job.emailProvider,
        fromAddress: job.fromAddress,
        masterSpreadsheetId: job.masterSpreadsheetId,
        masterSheetName: job.masterSheetName,
      }),
      MessageAttributes: {
        campaignId: {
          DataType: 'String',
          StringValue: job.campaignId,
        },
        emailProvider: {
          DataType: 'String',
          StringValue: job.emailProvider,
        },
      },
    });

    await sqsClient.send(command);
    return { success: true };
  } catch {
    console.error('Unable to enqueue campaign job');
    return { success: false, error: 'Queue submission failed' };
  }
}

/** Database jobs carry no recipients, message bodies, workspace selectors, or credentials. */
export async function enqueuePersistentJob(jobId: string): Promise<{ success: boolean }> {
  if (!/^[0-9a-f-]{36}$/i.test(jobId) || !process.env.AWS_SQS_QUEUE_URL) return { success: false };
  try {
    await sqsClient.send(new SendMessageCommand({
      QueueUrl: process.env.AWS_SQS_QUEUE_URL,
      MessageBody: JSON.stringify({ version: 2, jobId }),
    }));
    return { success: true };
  } catch {
    console.warn('[Queue] Wake-up failed; job remains in the durable outbox');
    return { success: false };
  }
}
