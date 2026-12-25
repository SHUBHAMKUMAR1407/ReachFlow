export type ManagementModule = 'campaigns' | 'contacts' | 'lists' | 'templates' | 'automation' | 'inbox' | 'suppression';
export type ManagementRow = Record<string, unknown> & { id: string };
export interface ManagementData { rows: ManagementRow[]; total: number; page: number; pages: number }
export interface ComposerData {
  canSend?: boolean;
  fields: string[];
  campaign?: { id: string; revision: number; name: string; subject: string; htmlContent: string; emailAccountId: string | null; trackingEnabled: boolean; editorBlocks: unknown; recipients: { contactId: string }[]; followUpRules: { subject: string | null; htmlBody: string | null; delaySeconds: number; active: boolean }[] };
  contacts: { id: string; email: string; firstName: string | null; company: string | null }[];
  lists: { id: string; name: string }[];
  accounts: { id: string; name: string; fromEmail: string; provider: string }[];
  templates: { id: string; name: string; subject: string; htmlBody: string; editorBlocks: unknown; revision: number; category: string }[];
}

export interface DraftTest {
  eligible: number;
  suppressed: number;
  incomplete: number;
  missing: string[];
  email?: string;
  previews: { subject: string; html: string }[];
}
