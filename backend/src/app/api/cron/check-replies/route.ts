import { getPersistenceMode } from '@/lib/database/config';
import { normalizeSpreadsheetId } from '@/lib/input-validation';
import { NextRequest, NextResponse } from 'next/server';
import { getRecipientsFromSheet, markReplied, findRowByEmailId, findRowByEmail, getSheetsClient, escapeSheetName, getActiveCampaigns, CampaignConfig, updateMasterSpreadsheetStatus } from '@/lib/sheets';
import Imap from 'imap';
import { simpleParser } from 'mailparser';

interface ImapConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  tls?: boolean;
}

/**
 * IMAP-based reply checker
 * Checks inbox for replies and marks emails as replied in Google Sheet
 * 
 * Usage:
 * POST /api/cron/check-replies
 * Body: {
 *   spreadsheetId: string,
 *   sheetName?: string,
 *   imapConfig: { host, port, user, pass, tls? }
 * }
 * 
 * GET /api/cron/check-replies (Authorization: Bearer CRON_SECRET_TOKEN)
 * (Uses environment variables for config)
 * 
 * Security: Requires Authorization: Bearer CRON_SECRET_TOKEN for GET and POST
 */
function verifyCronToken(req: NextRequest): boolean {
  const token = process.env.CRON_SECRET_TOKEN;
  if (!token) {
    console.warn('[Cron] CRON_SECRET_TOKEN is not configured');
    return false;
  }
  
// Check Authorization header (for POST requests)
  const authHeader = req.headers.get('authorization');
  if (authHeader === `Bearer ${token}`) return true;
  
  return false;
}

export async function GET(req: NextRequest) {
  // GET method for easy external cron service calls
  if (!verifyCronToken(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  
  // Use environment variables for GET requests
  return handleCheckReplies({});
}

export async function POST(req: NextRequest) {
  // Verify token if set
  if (!verifyCronToken(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  
  const body: unknown = await req.json().catch(() => null);
  return handleCheckReplies(body);
}

/**
 * Process reply checking for a single campaign
 */
async function processCampaignReplies(
  campaign: CampaignConfig,
  imapConfig: ImapConfig
): Promise<{ checked: number; found: number; marked: number; errors: string[] }> {
  const spreadsheetId = campaign.spreadsheetId;
  const sheetName = campaign.sheetName || process.env.DEFAULT_SHEET_NAME || 'Sheet1';
  

  // Get all recipients from sheet to build email -> emailId mapping
  const persistent = getPersistenceMode() === 'postgres';
  const recipientsData = persistent
    ? await (await import('@/lib/database/replies')).getDatabaseReplyRecipients(spreadsheetId)
    : await getRecipientsFromSheet(spreadsheetId, sheetName);
  const recipients = recipientsData.recipients || [];
  const headers = recipientsData.headers || [];
  
  // Use the actual sheet name that was loaded (might be different from requested)
  const actualSheetName = recipientsData.sheetNameUsed;
  
  
  // Find email column (case-insensitive, try common variations)
  const emailColumnKeys = ['email', 'e-mail', 'email address', 'emailaddress', 'mail'];
  let emailKey = 'email'; // default
  for (const key of emailColumnKeys) {
    const found = headers.find(h => h.toLowerCase().trim() === key);
    if (found) {
      emailKey = found;
      break;
    }
  }
  
  // Find emailId column
  const emailIdColumnKeys = ['emailid', 'email id', 'email_id', 'email-id'];
  let emailIdKey = 'emailId'; // default
  for (const key of emailIdColumnKeys) {
    const found = headers.find(h => h.toLowerCase().trim() === key);
    if (found) {
      emailIdKey = found;
      break;
    }
  }
  
  // Create email -> emailId mapping (case-insensitive, normalized)
  const emailToIdMap = new Map<string, string>();
  const emailList: string[] = [];
  // Map email to deliveredAt date to verify reply came after we sent
  const emailToDeliveredAtMap = new Map<string, Date>();
  
  // Helper to normalize email (remove whitespace, lowercase, trim)
  const normalizeEmail = (email: string | undefined): string | null => {
    if (!email) return null;
    return email.toString().trim().toLowerCase().replace(/\s+/g, '');
  };
  
  // Find deliveredAt column
  const deliveredAtColumnKeys = ['deliveredat', 'delivered at', 'delivered_at', 'delivered-date', 'sentat', 'sent at'];
  let deliveredAtKey = 'deliveredAt'; // default
  for (const key of deliveredAtColumnKeys) {
    const found = headers.find(h => h.toLowerCase().trim() === key);
    if (found) {
      deliveredAtKey = found;
      break;
    }
  }
  
  recipients.forEach((r) => {
    const emailValue = r[emailKey] || r.email || r.Email || r.EMAIL;
    const email = normalizeEmail(emailValue);
    const emailIdValue = r[emailIdKey] || r.emailId || r.emailId || r.EMAILID;
    const emailId = emailIdValue?.toString().trim();
    const deliveredAtValue = r[deliveredAtKey] || r.deliveredAt || r.DeliveredAt;
    
    if (email) {
      emailList.push(email);
      if (emailId) {
        emailToIdMap.set(email, emailId);
      }
      // Store deliveredAt date for validation
      if (deliveredAtValue) {
        try {
          const deliveredDate = new Date(deliveredAtValue);
          if (!isNaN(deliveredDate.getTime())) {
            emailToDeliveredAtMap.set(email, deliveredDate);
          }
        } catch {
          // Invalid date, skip
        }
      }
    }
  });

  if (emailToIdMap.size === 0 && emailList.length === 0) {
    return { checked: 0, found: 0, marked: 0, errors: [] };
  }


  // Connect to IMAP
  const imap = new Imap({
    user: imapConfig.user,
    password: imapConfig.pass,
    host: imapConfig.host,
    port: imapConfig.port || 993,
    tls: imapConfig.tls !== false,
    connTimeout: 10000,
    authTimeout: 5000,
  });

  const results = { 
    checked: 0, 
    found: 0, 
    marked: 0,
    errors: [] as string[] 
  };

  let settled = false;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const complete = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        reject(error);
      };
      deadline = setTimeout(() => fail(new Error('IMAP processing timed out')), 120000);
      imap.once('close', () => fail(new Error('IMAP connection closed before processing completed')));
    imap.once('ready', () => {
      console.log('[IMAP] Connected successfully');
      
      imap.openBox('INBOX', false, (err) => {
        if (settled) return;
        if (err) {
          console.error('[IMAP] Error opening INBOX:');
          fail(err);
          return;
        }


        const since = new Date();
        since.setHours(since.getHours() - 24);
        
        imap.search(['UNSEEN', ['SINCE', since]], (err, uids) => {
          if (settled) return;
          if (err) {
            console.error('[IMAP] Search error:');
            fail(err);
            return;
          }

          if (!uids || uids.length === 0) {
            console.log('[IMAP] No unread messages found');
            imap.end();
            complete();
            return;
          }


          let fetch: Imap.ImapFetch;
          try {
            fetch = imap.fetch(uids, { bodies: '', struct: true });
          } catch (error: unknown) {
            fail(error);
            return;
          }

          let processed = 0;

          fetch.on('message', (msg) => {
            if (settled) return;
            msg.once('error', fail);
            let emailBuffer = Buffer.alloc(0);
            
            msg.on('body', (stream) => {
              stream.once('error', fail);
              stream.on('data', (chunk) => {
                if (settled) return;
                emailBuffer = Buffer.concat([emailBuffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
              });
            });

            msg.once('end', async () => {
              try {
                results.checked++;
                if (settled) return;
                const parsed = await simpleParser(emailBuffer);
                if (settled) return;

                const fromAddress = parsed.from?.value[0]?.address || '';
                const fromEmail = fromAddress.toLowerCase().trim().replace(/\s+/g, '');
                
                if (!fromEmail) {
                  processed++;
                  if (processed === uids.length) {
                    imap.end();
                    complete();
                  }
                  return;
                }
                
                // IMPORTANT: Skip emails from our own address (to avoid detecting our own follow-ups)
                const imapUserEmail = imapConfig.user.toLowerCase().trim();
                const senderEmail = process.env.EMAIL_SENDER_ADDRESS?.toLowerCase().trim() || '';
                if (fromEmail === imapUserEmail || fromEmail === senderEmail) {
                  processed++;
                  if (processed === uids.length) {
                    imap.end();
                    complete();
                  }
                  return;
                }
                
                // Check if sender is in recipient list FIRST (before checking reply indicators)
                let isInRecipientList = emailToIdMap.has(fromEmail) || emailList.includes(fromEmail);
                let matchedEmail = fromEmail;
                
                if (!isInRecipientList) {
                  const emailVariations = [
                    fromEmail.replace(/\+.*@/, '@'),
                    fromEmail.split('@')[0] + '@' + fromEmail.split('@')[1],
                  ];
                  
                  for (const emailVar of emailVariations) {
                    if (emailVar !== fromEmail && (emailToIdMap.has(emailVar) || emailList.includes(emailVar))) {
                      isInRecipientList = true;
                      matchedEmail = emailVar;
                      break;
                    }
                  }
                }
                
                // Only process if sender is in recipient list
                if (!isInRecipientList) {
                  processed++;
                  if (processed === uids.length) {
                    imap.end();
                    complete();
                  }
                  return;
                }
                
                // Now check if it's actually a reply (stricter validation)
                const inReplyTo = parsed.inReplyTo || '';
                const references = parsed.references || [];
                const subject = parsed.subject || '';
                const messageDate = parsed.date ? new Date(parsed.date) : null;
                
                // Check if email has reply indicators
                const hasReplyIndicators = inReplyTo || 
                                         references.length > 0 || 
                                         subject.toLowerCase().startsWith('re:') ||
                                         subject.toLowerCase().startsWith('re[');
                
                // CRITICAL: Verify the email was sent AFTER we sent them an email
                let isValidReply = hasReplyIndicators;
                const deliveredAt = emailToDeliveredAtMap.get(matchedEmail);
                
                if (deliveredAt && messageDate) {
                  // Email must be sent after we delivered the original email
                  if (messageDate < deliveredAt) {
                    isValidReply = false;
                  }
                }
                
                // Additional validation: If no reply indicators but email is from recipient,
                // it might still be a reply if it's recent (within 7 days of delivery)
                if (!hasReplyIndicators && deliveredAt && messageDate) {
                  const daysSinceDelivery = (messageDate.getTime() - deliveredAt.getTime()) / (1000 * 60 * 60 * 24);
                  if (daysSinceDelivery > 0 && daysSinceDelivery <= 7) {
                    // Could be a reply without "Re:" - but be more cautious
                    // Only accept if it's very recent (within 1 day) and has some reply-like content
                    const emailText = (parsed.text || parsed.html || '').toLowerCase();
                    const replyKeywords = ['thank', 'thanks', 'interested', 'reply', 'response', 'question', 'hi', 'hello'];
                    const hasReplyKeywords = replyKeywords.some(keyword => emailText.includes(keyword));
                    
                    if (daysSinceDelivery <= 1 && hasReplyKeywords && emailText.length > 20) {
                      isValidReply = true;
                    } else {
                      isValidReply = false;
                    }
                  } else {
                    isValidReply = false;
                  }
                }
                
                if (!isValidReply) {
                  processed++;
                  if (processed === uids.length) {
                    imap.end();
                    complete();
                  }
                  return;
                }
                
                // All validations passed - this is a real reply
                const emailId = emailToIdMap.get(matchedEmail);
                results.found++;
                
                // Extract reply content (prefer text, fallback to HTML, strip HTML tags)
                let replyContent: string | undefined = undefined;
                if (parsed.text) {
                  replyContent = parsed.text.trim();
                } else if (parsed.html) {
                  // Simple HTML stripping (remove tags, keep text)
                  replyContent = parsed.html
                    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
                    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
                    .replace(/<[^>]+>/g, ' ')
                    .replace(/\s+/g, ' ')
                    .trim();
                }
                
                // Truncate to reasonable length for storage
                if (replyContent && replyContent.length > 5000) {
                  replyContent = replyContent.substring(0, 5000) + '... [truncated]';
                }
                
                // Extract reply's Message-ID (for threading follow-ups)
                // mailparser provides messageId directly, or we can get it from headers
                let replyMessageId: string | undefined = undefined;
                if (parsed.messageId) {
                  replyMessageId = parsed.messageId;
                } else if (parsed.headers) {
                  // Try different header formats
                  const msgIdHeader = parsed.headers.get('message-id') || 
                                     parsed.headers.get('Message-ID');
                  const headerValue = Array.isArray(msgIdHeader) ? msgIdHeader[0] : msgIdHeader;
                  if (typeof headerValue === 'string') {
                    replyMessageId = headerValue;
                  }
                }
                
                // Ensure Message-ID is in proper format (<...@...>)
                if (replyMessageId && !replyMessageId.includes('<')) {
                  replyMessageId = `<${replyMessageId}>`;
                }
                

                try {
                  if (persistent && emailId) {
                    const { recordDatabaseReply } = await import('@/lib/database/replies');
                    await recordDatabaseReply(emailId, replyMessageId, replyContent);
                    results.marked++;
                  } else {
                  let success = false;
                  let rowNum: number | null = null;
                  let actualEmailId: string | undefined = emailId;
                  
                  if (emailId) {
                    rowNum = await findRowByEmailId(spreadsheetId, emailId, actualSheetName);
                    if (settled) return;
                    if (rowNum) {
                      success = await markReplied(spreadsheetId, emailId, actualSheetName, replyContent, replyMessageId);
                      if (success) {
                        results.marked++;
                      } else {
                        results.errors.push(`Failed to mark ${fromEmail} as replied (emailId found but update failed)`);
                      }
                    }
                  }
                  
                  if (!rowNum) {
                    rowNum = await findRowByEmail(spreadsheetId, fromEmail, actualSheetName);
                    if (settled) return;
                    if (rowNum) {
                      const sheets = getSheetsClient();
                      const escapedSheetName = escapeSheetName(actualSheetName);
                      const emailIdResponse = await sheets.spreadsheets.values.get({
                        spreadsheetId: normalizeSpreadsheetId(spreadsheetId),
                        range: `${escapedSheetName}!E${rowNum}`,
                      });
                      if (settled) return;
                      actualEmailId = emailIdResponse.data.values?.[0]?.[0]?.toString().trim();
                      
                      if (actualEmailId) {
                        success = await markReplied(spreadsheetId, actualEmailId, actualSheetName, replyContent, replyMessageId);
                        if (success) {
                          results.marked++;
                        } else {
                          results.errors.push(`Failed to mark ${fromEmail} as replied`);
                        }
                      }
                    } else {
                      results.errors.push(`No row found for email=${fromEmail} in spreadsheet ${spreadsheetId}`);
                    }
                  }

                  }
                  // Note: Follow-up will be sent by cron job 2 minutes after reply is detected
                } catch {
                  const errorMsg = 'Campaign processing failed';
                  results.errors.push(errorMsg);
                }

                processed++;
                if (processed === uids.length) {
                  imap.end();
                  complete();
                }
              } catch {
                const errorMsg = 'Message processing failed';
                results.errors.push(errorMsg);
                processed++;
                if (processed === uids.length) {
                  imap.end();
                  complete();
                }
              }
            });
          });

          fetch.once('error', (err) => {
            console.error('[IMAP] Fetch error:');
            fail(err);
          });
        });
      });
    });

    imap.once('error', (err: Error) => {
      console.error('[IMAP] Connection error:');
      fail(err);
    });

    imap.once('end', () => {
      console.log('[IMAP] Connection closed');
    });

    imap.connect();
    });
  } finally {
    if (deadline) clearTimeout(deadline);
    settled = true;
    imap.destroy();
  }

  return results;
}

async function handleCheckReplies(body: unknown) {
  try {
    if (!isRecord(body) || !validOptionalString(body.spreadsheetId) || !validOptionalString(body.sheetName) || (body.imapConfig !== undefined && !isConnectionConfig(body.imapConfig))) return NextResponse.json({ error: 'Invalid request configuration' }, { status: 400 });
    const spreadsheetId = body.spreadsheetId;
    const sheetName = body.sheetName;
    const imapConfig = isConnectionConfig(body.imapConfig) ? body.imapConfig : undefined;

    // Allow IMAP config from environment variables for automated cron jobs
    const finalImapConfig = imapConfig || {
      host: process.env.IMAP_HOST,
      port: parseInt(process.env.IMAP_PORT || '993'),
      user: process.env.IMAP_USER,
      pass: process.env.IMAP_PASS,
      tls: process.env.IMAP_TLS !== 'false',
    };

    if (!isConnectionConfig(finalImapConfig)) {
      return NextResponse.json(
        { 
          error: 'Missing IMAP configuration. Set IMAP_HOST, IMAP_USER, IMAP_PASS in environment variables.',
          received: {
            imapHost: !!finalImapConfig.host,
            imapUser: !!finalImapConfig.user,
            imapPass: !!finalImapConfig.pass
          }
        },
        { status: 400 }
      );
    }

    // Check if using master spreadsheet or single spreadsheet
    const masterSpreadsheetId = process.env.MASTER_SPREADSHEET_ID;
    const masterSheetName = process.env.MASTER_SHEET_NAME || 'Sheet1';
    
    let campaigns: CampaignConfig[] = [];
    
    if (getPersistenceMode() === 'postgres') {
      const { getDatabaseReplyCampaigns } = await import('@/lib/database/replies');
      campaigns = await getDatabaseReplyCampaigns();
    } else if (spreadsheetId) {
      // Single spreadsheet mode (backward compatible)
      campaigns = [{ spreadsheetId: normalizeSpreadsheetId(spreadsheetId), sheetName: sheetName || process.env.DEFAULT_SHEET_NAME }];
    } else if (masterSpreadsheetId) {
      // Master spreadsheet mode - get all active campaigns filtered by REPLIES type
      try {
        campaigns = await getActiveCampaigns(masterSpreadsheetId, masterSheetName, 'REPLIES');
      } catch {
        return NextResponse.json(
          { 
            error: 'Failed to read master spreadsheet',
            hint: 'Ensure MASTER_SPREADSHEET_ID is set and the master sheet has a "Spreadsheet ID" or "spreadsheetId" column'
          },
          { status: 400 }
        );
      }
    } else {
      // Fallback to DEFAULT_TRACKING_SHEET_ID (backward compatible)
      const defaultSpreadsheetId = process.env.DEFAULT_TRACKING_SHEET_ID;
      if (!defaultSpreadsheetId) {
        return NextResponse.json(
          { 
            error: 'Missing spreadsheet configuration. Provide spreadsheetId in request body, or set MASTER_SPREADSHEET_ID or DEFAULT_TRACKING_SHEET_ID in environment variables.',
            hint: 'For multiple campaigns, set MASTER_SPREADSHEET_ID to a spreadsheet that lists all campaign spreadsheet IDs'
          },
          { status: 400 }
        );
      }
      campaigns = [{ spreadsheetId: defaultSpreadsheetId, sheetName: process.env.DEFAULT_SHEET_NAME }];
    }

    if (campaigns.length === 0) {
      return NextResponse.json({
        success: true,
        message: 'No active campaigns found',
        results: { checked: 0, found: 0, marked: 0, errors: [] }
      });
    }

    // Process all campaigns
    const allResults = {
      checked: 0,
      found: 0,
      marked: 0,
      errors: [] as string[],
      campaigns: [] as Array<{ spreadsheetId: string; results: { checked: number; found: number; marked: number; errors: string[] } | { error: string } }>
    };

    for (const campaign of campaigns) {
      
      try {
        const campaignResults = await processCampaignReplies(campaign, finalImapConfig);
        
        allResults.checked += campaignResults.checked;
        allResults.found += campaignResults.found;
        allResults.marked += campaignResults.marked;
        allResults.errors.push(...campaignResults.errors.map(e => `[${campaign.spreadsheetId}] ${e}`));
        allResults.campaigns.push({
          spreadsheetId: campaign.spreadsheetId,
          results: campaignResults
        });
        
        // Update master spreadsheet status on success
        if (masterSpreadsheetId && campaign.rowIndex) {
          await updateMasterSpreadsheetStatus(
            masterSpreadsheetId,
            masterSheetName,
            campaign.rowIndex,
            {
              lastProcessed: new Date().toISOString(),
              error: campaignResults.errors.length > 0 ? campaignResults.errors.join('; ') : ''
            }
          ).catch(() => console.error('Master spreadsheet status update failed'));
        }
      } catch {
        const errorMsg = 'Campaign processing failed';
        allResults.errors.push(errorMsg);
        allResults.campaigns.push({
          spreadsheetId: campaign.spreadsheetId,
          results: { error: errorMsg }
        });
        
        // Update master spreadsheet status on error
        if (masterSpreadsheetId && campaign.rowIndex) {
          await updateMasterSpreadsheetStatus(
            masterSpreadsheetId,
            masterSheetName,
            campaign.rowIndex,
            {
              lastProcessed: new Date().toISOString(),
              error: errorMsg
            }
          ).catch(() => console.error('Master spreadsheet status update failed'));
        }
      }
    }

    return NextResponse.json({
      success: true,
      message: `Processed ${campaigns.length} campaigns. Checked ${allResults.checked} emails, found ${allResults.found} replies, marked ${allResults.marked} as replied. Follow-ups will be sent by cron job 2 minutes after reply.`,
      results: allResults
    });

  } catch {
    console.error('[IMAP Reply Checker] Error:');
    return NextResponse.json(
      { 
        success: false,
        error: 'Request failed',
      },
      { status: 500 }
    );
  }
}


function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function validOptionalString(value: unknown): value is string | undefined {
  return value === undefined || (typeof value === 'string' && value.trim().length > 0);
}
function isConnectionConfig(value: unknown): value is { host: string; port: number; user: string; pass: string; tls?: boolean } {
  return isRecord(value) && ['host', 'user', 'pass'].every(key => typeof value[key] === 'string' && value[key].trim().length > 0) &&
    typeof value.port === 'number' && Number.isInteger(value.port) && value.port > 0 && value.port <= 65535 &&
    (value.tls === undefined || typeof value.tls === 'boolean');
}
