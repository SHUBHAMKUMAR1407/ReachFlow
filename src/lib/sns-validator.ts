// lib/sns-validator.ts
// SNS signature verification utility

import { createVerify } from 'node:crypto';

export interface SnsMessage {
  Subject?: string;
  Token?: string;
  Type?: string;
  MessageId?: string;
  TopicArn?: string;
  Message?: string;
  Timestamp?: string;
  Signature?: string;
  SigningCertURL?: string;
  SignatureVersion?: string;
  SubscribeURL?: string;
  UnsubscribeURL?: string;
}

/**
 * Verify SNS message signature
 * Returns true if valid, false otherwise
 */
export async function verifySnsSignature(message: SnsMessage): Promise<boolean> {
  if (!message || typeof message !== 'object') return false;
  const topics = (process.env.AWS_SNS_TOPIC_ARNS || process.env.AWS_SNS_TOPIC_ARN || '').split(',').map(t => t.trim()).filter(Boolean);
  if (!message.TopicArn || !topics.includes(message.TopicArn)) return false;
  const arn = /^arn:(aws|aws-cn):sns:([a-z0-9-]+):\d{12}:[A-Za-z0-9_-]+$/.exec(message.TopicArn);
  if (!arn || !['Notification', 'SubscriptionConfirmation', 'UnsubscribeConfirmation'].includes(message.Type || '')) return false;
  const host = 'sns.' + arn[2] + '.amazonaws.com' + (arn[1] === 'aws-cn' ? '.cn' : '');
  try {
    const url = new URL(message.SigningCertURL || '');
    if (url.protocol !== 'https:' || url.hostname !== host || url.port || url.username || url.password || url.search || url.hash || !/^\/SimpleNotificationService-[A-Za-z0-9_-]+\.pem$/.test(url.pathname)) return false;
    if (!['1', '2'].includes(message.SignatureVersion || '') || !message.Signature) return false;
    const fields = message.Type === 'Notification'
      ? ['Message', 'MessageId', ...(message.Subject !== undefined ? ['Subject'] : []), 'Timestamp', 'TopicArn', 'Type']
      : ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'];
    const record = message as unknown as Record<string, unknown>;
    if (fields.some(key => typeof record[key] !== 'string' || !record[key])) return false;
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!response.ok) return false;
    const certificate = await response.text();
    if (certificate.length > 16384) return false;
    const verifier = createVerify(message.SignatureVersion === '2' ? 'RSA-SHA256' : 'RSA-SHA1');
    verifier.update(fields.map(key => key + '\n' + record[key] + '\n').join(''));
    return verifier.verify(certificate, message.Signature, 'base64');
  } catch { return false; }
}

/**
 * Handle SNS subscription confirmation
 * Returns true if this was a subscription confirmation message
 */
export async function handleSubscriptionConfirmation(message: SnsMessage): Promise<boolean> {
  if (message.Type !== 'SubscriptionConfirmation') {
    return false;
  }

  if (!message.SubscribeURL) {
    console.error('[SNS] Missing SubscribeURL in subscription confirmation');
    return false;
  }

  try {
    // Confirm subscription by hitting the subscribe URL
    if (!(await verifySnsSignature(message))) return false;
    const topic = message.TopicArn!.split(':');
    const url = new URL(message.SubscribeURL);
    const host = 'sns.' + topic[3] + '.amazonaws.com' + (topic[1] === 'aws-cn' ? '.cn' : '');
    if (url.protocol !== 'https:' || url.hostname !== host || url.port || url.username || url.password || url.pathname !== '/' || url.searchParams.get('Action') !== 'ConfirmSubscription' || url.searchParams.get('TopicArn') !== message.TopicArn || url.searchParams.get('Token') !== message.Token) return false;
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (response.ok) {
      console.log('[SNS] Subscription confirmed successfully');
      return true;
    } else {
      console.error('[SNS] Failed to confirm subscription:', response.status);
      return false;
    }
  } catch (error) {
    console.error('[SNS] Error confirming subscription:', error);
    return false;
  }
}

/**
 * Extract SES event from SNS message
 */
export function extractSesEvent(snsMessage: SnsMessage): SesEvent {
  if (!snsMessage.Message) {
    throw new Error('No Message field in SNS payload');
  }
  
  try {
    return parseSesEvent(JSON.parse(snsMessage.Message));
  } catch {
    throw new Error('Failed to parse SES event from SNS Message');
  }
}

export interface SesEvent {
  notificationType?: string;
  eventType?: string;
  mail?: {
    messageId?: string;
    headers?: { name?: string; value?: string }[];
    tags?: Record<string, string | string[]>;
    commonHeaders?: Record<string, string>;
  };
  bounce?: {
    bounceType?: string;
    bounceSubType?: string;
    bouncedRecipients?: { diagnosticCode?: string; status?: string }[];
  };
}

function objectRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected SES object');
  return value as Record<string, unknown>;
}

function optionalString(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new Error('Expected SES string');
  return value;
}

function parseSesEvent(value: unknown): SesEvent {
  const event = objectRecord(value);
  const result: SesEvent = {
    notificationType: optionalString(event.notificationType),
    eventType: optionalString(event.eventType),
  };
  if (event.mail != null) {
    const mail = objectRecord(event.mail);
    result.mail = { messageId: optionalString(mail.messageId) };
    if (mail.headers != null) {
      if (!Array.isArray(mail.headers)) throw new Error('Expected SES headers');
      result.mail.headers = mail.headers.map((value: unknown) => {
        const header = objectRecord(value);
        return { name: optionalString(header.name), value: optionalString(header.value) };
      });
    }
    if (mail.tags != null) {
      result.mail.tags = {};
      for (const [key, value] of Object.entries(objectRecord(mail.tags))) {
        if (typeof value === 'string') result.mail.tags[key] = value;
        else if (Array.isArray(value) && value.every((item: unknown) => typeof item === 'string')) result.mail.tags[key] = value;
        else throw new Error('Expected SES tag string or strings');
      }
    }
    if (mail.commonHeaders != null) {
      result.mail.commonHeaders = {};
      for (const [key, value] of Object.entries(objectRecord(mail.commonHeaders))) {
        // Standard common headers can contain address arrays; tracking headers are strings.
        if (typeof value === 'string') result.mail.commonHeaders[key] = value;
      }
    }
  }
  if (event.bounce != null) {
    const bounce = objectRecord(event.bounce);
    result.bounce = { bounceType: optionalString(bounce.bounceType), bounceSubType: optionalString(bounce.bounceSubType) };
    if (bounce.bouncedRecipients != null) {
      if (!Array.isArray(bounce.bouncedRecipients)) throw new Error('Expected SES bounce recipients');
      result.bounce.bouncedRecipients = bounce.bouncedRecipients.map((value: unknown) => {
        const recipient = objectRecord(value);
        return { diagnosticCode: optionalString(recipient.diagnosticCode), status: optionalString(recipient.status) };
      });
    }
  }
  return result;
}

/** Narrow the SNS envelope before accessing fields or verifying its signature. */
export function parseSnsMessage(value: unknown): SnsMessage | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const fields = ['Subject', 'Token', 'Type', 'MessageId', 'TopicArn', 'Message', 'Timestamp', 'Signature', 'SigningCertURL', 'SignatureVersion', 'SubscribeURL', 'UnsubscribeURL'] as const;
  const message: SnsMessage = {};
  for (const key of fields) {
    const field = record[key];
    if (field !== undefined && typeof field !== 'string') return null;
    message[key] = field;
  }
  return message;
}
