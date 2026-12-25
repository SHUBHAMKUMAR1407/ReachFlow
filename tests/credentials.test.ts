import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import load from './helpers/load-ts';

// Shared database module loader: server-only is intentionally inert in offline tests.
function loadDatabase(file: 'src/lib/database/credentials.ts', dependencies = {}, env = {}) {
  return load(file, { 'server-only': {}, ...dependencies }, env);
}

test('credential envelopes authenticate ciphertext, scope and version with fresh nonces', () => {
  const credentials = loadDatabase(
    'src/lib/database/credentials.ts',
    {},
    { EMAIL_CREDENTIALS_ENCRYPTION_KEY: randomBytes(32).toString('base64') },
  );
  const secret = { password: 'offline-fixture', refreshToken: 'synthetic' };
  const one = credentials.encryptCredentials(secret, 'workspace-a', 'account-a');
  const two = credentials.encryptCredentials(secret, 'workspace-a', 'account-a');
  assert.notEqual(one, two);
  assert.equal(one.includes(secret.password), false);
  assert.equal(
    JSON.stringify(credentials.decryptCredentials(one, 'workspace-a', 'account-a')),
    JSON.stringify(secret),
  );
  assert.throws(() => credentials.decryptCredentials(one, 'workspace-b', 'account-a'), /Unable to decrypt/);
  assert.throws(() => credentials.decryptCredentials(one, 'workspace-a', 'account-b'), /Unable to decrypt/);
  for (const field of ['nonce', 'authTag', 'ciphertext']) {
    const tampered = JSON.parse(one);
    const bytes = Buffer.from(tampered[field], 'base64');
    bytes[0] ^= 1;
    tampered[field] = bytes.toString('base64');
    assert.throws(
      () => credentials.decryptCredentials(JSON.stringify(tampered), 'workspace-a', 'account-a'),
      /Unable to decrypt/,
    );
  }
  assert.throws(() =>
    credentials.decryptCredentials(one.replace('"version":1', '"version":2'), 'workspace-a', 'account-a'),
  );
});

test('credential key is separate, mandatory and canonical base64 of exactly 32 bytes', () => {
  for (const key of [
    undefined,
    '',
    'x'.repeat(32),
    randomBytes(31).toString('base64'),
    randomBytes(33).toString('base64'),
    randomBytes(32).toString('base64').replace(/=$/, ''),
  ]) {
    const credentials = loadDatabase(
      'src/lib/database/credentials.ts',
      {},
      { EMAIL_CREDENTIALS_ENCRYPTION_KEY: key, TRACKING_SIGNING_SECRET: 'x'.repeat(64) },
    );
    assert.throws(
      () => credentials.encryptCredentials({ password: 'fixture' }, 'w', 'a'),
      /Invalid EMAIL_CREDENTIALS/,
    );
  }
});
