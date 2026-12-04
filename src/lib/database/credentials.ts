import 'server-only';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export interface CredentialEnvelope {
  version: 1;
  nonce: string;
  authTag: string;
  ciphertext: string;
}

function key(): Buffer {
  const encoded = process.env.EMAIL_CREDENTIALS_ENCRYPTION_KEY;
  if (!encoded || !/^[A-Za-z0-9+/]{43}=$/.test(encoded)) throw new Error('Invalid EMAIL_CREDENTIALS_ENCRYPTION_KEY');
  const decoded = Buffer.from(encoded, 'base64');
  if (decoded.length !== 32 || decoded.toString('base64') !== encoded) throw new Error('Invalid EMAIL_CREDENTIALS_ENCRYPTION_KEY');
  return decoded;
}

function aad(workspaceId: string, accountId: string): Buffer {
  if (!workspaceId || !accountId) throw new Error('Credential scope is required');
  return Buffer.from(JSON.stringify([1, workspaceId, accountId]), 'utf8');
}

export function assertCredentialsConfigured(): void { key(); }

/** Server-internal only: never include this envelope in an account API response. */
export function encryptCredentials(credentials: Record<string, unknown>, workspaceId: string, accountId: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), nonce);
  cipher.setAAD(aad(workspaceId, accountId));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(credentials), 'utf8'), cipher.final()]);
  const envelope: CredentialEnvelope = { version: 1, nonce: nonce.toString('base64'), authTag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') };
  return JSON.stringify(envelope);
}

/** Call only immediately before provider use. Fail without exposing ciphertext or plaintext. */
export function decryptCredentials<T = Record<string, unknown>>(serialized: string, workspaceId: string, accountId: string): T {
  try {
    const envelope = JSON.parse(serialized) as CredentialEnvelope;
    if (envelope.version !== 1) throw new Error();
    const decode = (value: string, length?: number) => {
      if (typeof value !== 'string') throw new Error();
      const bytes = Buffer.from(value, 'base64');
      if (bytes.toString('base64') !== value || (length !== undefined && bytes.length !== length)) throw new Error();
      return bytes;
    };
    const decipher = createDecipheriv('aes-256-gcm', key(), decode(envelope.nonce, 12));
    decipher.setAAD(aad(workspaceId, accountId));
    decipher.setAuthTag(decode(envelope.authTag, 16));
    const plaintext = Buffer.concat([decipher.update(decode(envelope.ciphertext)), decipher.final()]);
    return JSON.parse(plaintext.toString('utf8')) as T;
  } catch {
    throw new Error('Unable to decrypt credentials');
  }
}
