// lib/email-providers/smtp-provider.ts
// Nodemailer SMTP provider implementation

import nodemailer, { type Transporter } from 'nodemailer';
import type SMTPPool from 'nodemailer/lib/smtp-pool';
import type { EmailMessage, EmailProvider, SendResult } from './types';

export class SMTPProvider implements EmailProvider {
  private transporter: Transporter<SMTPPool.SentMessageInfo>;

  constructor(config: {
    host: string;
    port: number;
    user: string;
    pass: string;
    timeoutMs?: number;
    requireTLS?: boolean;
  }) {
    this.transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.port === 465,
      requireTLS: config.requireTLS ?? config.port === 587,
      auth: {
        user: config.user,
        pass: config.pass,
      },
      disableFileAccess:true, disableUrlAccess:true, logger:false,debug:false,
      tls:{rejectUnauthorized:true,minVersion:"TLSv1.2"},
      pool: true,
      ...(config.timeoutMs ? { connectionTimeout: config.timeoutMs, greetingTimeout: config.timeoutMs, socketTimeout: config.timeoutMs } : {}),
    });
  }

  async send(message: EmailMessage): Promise<SendResult> {
    try {
      const info = await this.transporter.sendMail({
        from: message.fromName 
          ? `"${message.fromName}" <${message.from}>`
          : message.from,
        replyTo: message.replyTo,
        to: message.to,
        subject: message.subject,
        html: message.text && !message.html ? undefined : message.html,
        ...(message.text ? { text: message.text } : {}),
        headers: message.headers,
      });

      return {
        success: true,
        messageId: info.messageId,
      };
    } catch {
      console.error('[SMTP Provider] Send error:');
      return {
        success: false,
        error: 'SMTP delivery failed',
      };
    }
  }

  async close(): Promise<void> {
    this.transporter.close();
  }
}
