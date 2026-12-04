import 'server-only';
import { getRecipientsFromSheet, getSheetsClient } from '@/lib/sheets';
import { normalizeSpreadsheetId } from '@/lib/input-validation';
import { normalizeEmail } from '@/lib/database/suppression';
import { getDatabase } from '@/lib/database/client';
import { requirePermission, type DatabaseSession, type WorkspaceContext } from '@/lib/database/authorization';
import type { CampaignStatus, ContactImportRecord, ContactImportSource, ReportingSink } from './interfaces';

export interface GoogleSheetsLocation {
  spreadsheetId: string;
  /** An explicit tab is mandatory; adapters never choose another tab silently. */
  sheetName: string;
}

export interface GoogleSheetsDependencies {
  getRecipientsFromSheet: typeof getRecipientsFromSheet;
  getSheetsClient: typeof getSheetsClient;
}
const defaultDependencies: GoogleSheetsDependencies = { getRecipientsFromSheet, getSheetsClient };

function location(input: GoogleSheetsLocation): GoogleSheetsLocation {
  if (!input.sheetName?.trim() || input.sheetName.length > 100 || /[\[\]:*?/\\]/.test(input.sheetName)) {
    throw new Error('Invalid sheet name');
  }
  return { spreadsheetId: normalizeSpreadsheetId(input.spreadsheetId), sheetName: input.sheetName };
}

/** Construction is inert. Only importContacts performs a network read. */
export class GoogleSheetsContactImportSource implements ContactImportSource {
  private readonly source: GoogleSheetsLocation;
  constructor(
    private readonly ctx: WorkspaceContext,
    source: GoogleSheetsLocation,
    private readonly db?: DatabaseSession,
    private readonly dependencies: GoogleSheetsDependencies = defaultDependencies,
  ) { this.source = location(source); }

  async importContacts(): Promise<ContactImportRecord[]> {
    await requirePermission(this.ctx, 'contacts:write', this.db ?? getDatabase());
    const result = await this.dependencies.getRecipientsFromSheet(this.source.spreadsheetId, this.source.sheetName);
    if (result.sheetNameUsed !== this.source.sheetName) throw new Error('Requested import tab unavailable');
    return result.recipients.map(row => {
      const fields = Object.fromEntries(Object.entries(row).map(([key, value]) => [key.trim().toLowerCase(), value]));
      const email = ['email', 'e-mail', 'email address', 'emailaddress', 'mail']
        .map(key => fields[key]).find(Boolean);
      if (!email) throw new Error('Import row requires an explicit email column');
      return {
        email: normalizeEmail(email),
        firstName: fields.firstname ?? fields['first name'] ?? '',
        lastName: fields.lastname ?? fields['last name'] ?? '',
        company: fields.company ?? '',
        // Preserve source flags as metadata, never infer permission to send.
        attributes: { ...row },
      };
    });
  }
}

/** Explicit export to an existing tab. No tab creation, synchronization, or sends. */
export class GoogleSheetsReportingSink implements ReportingSink {
  private readonly destination: GoogleSheetsLocation;
  constructor(
    private readonly ctx: WorkspaceContext,
    destination: GoogleSheetsLocation,
    private readonly db?: DatabaseSession,
    private readonly dependencies: GoogleSheetsDependencies = defaultDependencies,
  ) { this.destination = location(destination); }

  async exportReport(rows: readonly CampaignStatus[]): Promise<void> {
    await requirePermission(this.ctx, 'integration:manage', this.db ?? getDatabase());
    if (rows.length > 1000) throw new Error('Report exceeds 1000 rows');
    const header = ['campaignId', 'subject', 'recipientCount', 'sentCount', 'failedCount', 'status', 'startedAt', 'completedAt', 'error'];
    const values = [header, ...rows.map(row => [
      row.campaignId, row.subject, row.recipientCount, row.sentCount, row.failedCount,
      row.status, row.startedAt, row.completedAt ?? '', row.error ?? '',
    ])];
    const title = this.destination.sheetName.replace(/'/g, "''");
    // RAW prevents spreadsheet formula evaluation of user-controlled subjects.
    await this.dependencies.getSheetsClient().spreadsheets.values.update({
      spreadsheetId: this.destination.spreadsheetId,
      range: `'${title}'!A1:I${values.length}`,
      valueInputOption: 'RAW', requestBody: { values },
    });
  }
}
