import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import load from './helpers/load-ts';

const env = {
  CRON_SECRET_TOKEN: 'offline-test-token',
  IMAP_HOST: 'imap.example.test',
  IMAP_USER: 'sender@example.test',
  IMAP_PASS: 'offline-password',
  DEFAULT_TRACKING_SHEET_ID: 'test_spreadsheet',
};

function fixture(mode: string) {
  const order: string[] = [];
  const writes: unknown[][] = [];
  const timer: { callback: () => void; cleared: boolean } = {
    callback: () => {
      throw new Error('Timer not started');
    },
    cleared: false,
  };
  let releaseParser: () => void;

  class MockImap extends EventEmitter {
    connect() {
      queueMicrotask(() => {
        if (mode === 'connection-error') this.emit('error', new Error('mock connection error'));
        else if (mode === 'close') this.emit('close', false);
        else if (mode === 'timeout') timer.callback();
        else this.emit('ready');
      });
    }

    openBox(name: string, readOnly: boolean, callback: (error: Error | null) => void) {
      assert.equal(name, 'INBOX');
      assert.equal(readOnly, false);
      callback(mode === 'open-error' ? new Error('mock open error') : null);
    }

    search(criteria: string[], callback: (error: Error | null, ids: number[]) => void) {
      assert.equal(criteria[0], 'UNSEEN');
      callback(mode === 'search-error' ? new Error('mock search error') : null, mode === 'empty' ? [] : [1]);
    }

    fetch() {
      if (mode === 'fetch-throw') throw new Error('mock synchronous fetch error');
      const fetch = new EventEmitter();
      queueMicrotask(() => {
        if (mode === 'fetch-error') {
          fetch.emit('error', new Error('mock fetch error'));
          return;
        }
        const message = new EventEmitter();
        fetch.emit('message', message);
        if (mode === 'message-error') {
          message.emit('error', new Error('mock message error'));
        } else if (mode === 'stream-error') {
          const stream = new EventEmitter();
          message.emit('body', stream);
          stream.emit('error', new Error('mock stream error'));
        } else {
          message.emit('end');
        }
      });
      return fetch;
    }

    end() {
      order.push('end');
    }

    destroy() {
      order.push('destroy');
      // A close event caused by cleanup must not turn success into failure.
      this.emit('close', false);
    }
  }

  const parsedReply = {
    from: { value: [{ address: 'recipient@example.test' }] },
    inReplyTo: '<original@example.test>',
    messageId: '<reply@example.test>',
    text: 'Thank you for your message.',
    headers: new Map(),
  };
  const dependencies = {
    imap: MockImap,
    'next/server': {
      NextResponse: {
        json: (body: unknown, options?: { status: number }) => ({ body, status: options?.status || 200 }),
      },
    },
    '@/lib/input-validation': { normalizeSpreadsheetId: (value: string) => value },
    '@/lib/sheets': {
      getRecipientsFromSheet: async () => ({
        recipients: [{ email: 'recipient@example.test', emailId: 'original' }],
        headers: ['email', 'emailId'],
        sheetNameUsed: 'Sheet1',
      }),
      findRowByEmailId: async () => 2,
      markReplied: async (...args: unknown[]) => {
        writes.push(args);
        return true;
      },
    },
    mailparser: {
      simpleParser: async () => {
        if (mode === 'parse-error') throw new Error('mock parser error');
        if (mode === 'late-parser') {
          return new Promise((resolve) => {
            releaseParser = () => resolve(parsedReply);
            queueMicrotask(() => timer.callback());
          });
        }
        return parsedReply;
      },
    },
  };
  const route = load('backend/src/app/api/cron/check-replies/route.ts', dependencies, env, {
    setTimeout: (callback: () => void, milliseconds: number) => {
      assert.equal(milliseconds, 120000);
      timer.callback = callback;
      return timer;
    },
    clearTimeout: (handle: unknown) => {
      assert.equal(handle, timer);
      timer.cleared = true;
      order.push('clear');
    },
    console: { log() {}, warn() {}, error() {} },
  });

  return {
    order,
    writes,
    timer,
    releaseParser: () => releaseParser(),
    run: async () => {
      const response = await route.GET({
        headers: new Headers({ authorization: `Bearer ${env.CRON_SECRET_TOKEN}` }),
      });
      order.push('response');
      assert.equal(response.status, 200);
      return response.body.results.campaigns[0].results;
    },
  };
}

function assertCleanedUp(context: ReturnType<typeof fixture>) {
  assert.equal(context.timer.cleared, true);
  assert.equal(context.order.filter((event) => event === 'destroy').length, 1);
  assert.deepEqual(context.order.slice(-3), ['clear', 'destroy', 'response']);
}

for (const mode of [
  'open-error',
  'search-error',
  'fetch-throw',
  'fetch-error',
  'connection-error',
  'message-error',
  'stream-error',
  'close',
  'timeout',
]) {
  test(`IMAP ${mode} is contained and cleaned up before the route responds`, async () => {
    const context = fixture(mode);
    const result = await context.run();
    assert.equal(result.error, 'Campaign processing failed');
    assert.equal(context.writes.length, 0);
    assertCleanedUp(context);
  });
}

test('IMAP empty inbox ends normally and cleanup close does not reject success', async () => {
  const context = fixture('empty');
  const result = await context.run();
  assert.equal(result.checked, 0);
  assert.equal(result.errors.length, 0);
  assert.equal(context.writes.length, 0);
  assert.deepEqual(context.order, ['end', 'clear', 'destroy', 'response']);
});

test('IMAP parser rejection is caught and completes message processing', async () => {
  const context = fixture('parse-error');
  const result = await context.run();
  assert.equal(result.checked, 1);
  assert.equal(result.errors[0], 'Message processing failed');
  assert.equal(context.writes.length, 0);
  assertCleanedUp(context);
});

test('IMAP valid reply still marks the recipient before cleanup', async () => {
  const context = fixture('reply');
  const result = await context.run();
  assert.equal(result.found, 1);
  assert.equal(result.marked, 1);
  assert.equal(result.errors.length, 0);
  assert.equal(context.writes.length, 1);
  assert.deepEqual(context.writes[0], [
    env.DEFAULT_TRACKING_SHEET_ID,
    'original',
    'Sheet1',
    'Thank you for your message.',
    '<reply@example.test>',
  ]);
  assertCleanedUp(context);
});

test('IMAP parser completion after the deadline starts no Sheet writes or second cleanup', async () => {
  const context = fixture('late-parser');
  const result = await context.run();
  assert.equal(result.error, 'Campaign processing failed');
  assertCleanedUp(context);
  const orderBeforeLateCompletion = [...context.order];
  context.releaseParser();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(context.writes.length, 0);
  assert.deepEqual(context.order, orderBeforeLateCompletion);
});
