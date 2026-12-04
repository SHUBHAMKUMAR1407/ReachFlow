import type { Prisma } from '@/generated/prisma/client';
import type { CampaignStatus } from '@/lib/sheets';

export interface ContactImportRecord {
  email: string;
  firstName?: string;
  lastName?: string;
  company?: string;
  attributes?: Prisma.InputJsonObject;
}

/** Explicit pull only; implementations never persist contacts or schedule work. */
export interface ContactImportSource {
  importContacts(): Promise<ContactImportRecord[]>;
}

/** Explicit reporting export only; not an authoritative delivery store. */
export interface ReportingSink {
  exportReport(rows: readonly CampaignStatus[]): Promise<void>;
}

export type { CampaignStatus };
