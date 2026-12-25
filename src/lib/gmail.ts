// Personal Gmail authenticates one mailbox. Google Workspace domains still use DNS verification.
export const gmailHost = 'smtp.gmail.com';
export const gmailPort = 465;
export const gmailTokenCheck = 'GOOGLE_CONNECTED';
export const gmailCheck = 'GMAIL_OK';

export function personalGmail(address: string) {
  return /^[a-z0-9]+(?:\.[a-z0-9]+)*@gmail\.com$/i.test(address);
}

export function gmailSender(account: { provider: string; source: string; fromEmail: string }) {
  return account.provider === 'SMTP' && account.source === 'STORED' && personalGmail(account.fromEmail);
}

export function connectionPassed(code?: string | null) {
  return code === 'OK' || code === gmailCheck || code === gmailTokenCheck;
}
