#!/usr/bin/env node
/** Run with npm run imap-checker. */
import fs from 'node:fs';
import Imap from 'imap';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';

interface ReplyCheckResponse {
  message?: string;
  error?: string;
  results?: {
    checked: number;
    found: number;
    marked: number;
    errors: string[];
  };
}

// Load environment variables from .env.local or .env files
function loadEnvFile() {
  const envPaths = [
    path.resolve(__dirname, '.env.local'),
    path.resolve(__dirname, '.env'),
  ];

  for (const envPath of envPaths) {
    if (fs.existsSync(envPath)) {
      console.log(`📄 Loading environment variables from: ${path.basename(envPath)}`);
      const envContent = fs.readFileSync(envPath, 'utf8');
      const lines = envContent.split('\n');

      for (const line of lines) {
        const trimmedLine = line.trim();
        // Skip empty lines and comments
        if (!trimmedLine || trimmedLine.startsWith('#')) {
          continue;
        }

        // Parse KEY=VALUE format
        const equalIndex = trimmedLine.indexOf('=');
        if (equalIndex > 0) {
          const key = trimmedLine.substring(0, equalIndex).trim();
          let value = trimmedLine.substring(equalIndex + 1).trim();

          // Remove quotes if present
          if ((value.startsWith('"') && value.endsWith('"')) ||
              (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1);
          }

          // Only set if not already set (env vars take precedence)
          if (!process.env[key]) {
            process.env[key] = value;
          }
        }
      }
      return;
    }
  }
  console.log('⚠️  No .env.local or .env file found. Using environment variables only.');
}

// Function to call the IMAP checker endpoint
function checkReplies(config: ReplyCheckConfig): Promise<ReplyCheckResponse> {
  return new Promise((resolve, reject) => {
    // In PostgreSQL mode the authenticated server resolves its own mailbox and workspace.
    const postData = JSON.stringify(config.postgres ? {} : {
      spreadsheetId: config.spreadsheetId,
      sheetName: config.sheetName,
      imapConfig: config.imapConfig,
    });

    const url = new URL(`${config.apiUrl}/api/cron/check-replies`);
    const options = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.CRON_SECRET_TOKEN || ''}`,
        'Content-Length': Buffer.byteLength(postData),
      },
    };

    const transport = url.protocol === 'https:' ? https : http;
    const req = transport.request(url, options, (res) => {
      let data = '';

      res.on('data', (chunk) => {
        data += chunk;
      });

      res.on('end', () => {
        try {
          const result: ReplyCheckResponse = JSON.parse(data);
          if (res.statusCode === 200) {
            console.log(`✅ [${new Date().toLocaleTimeString()}] ${result.message || 'Check completed'}`);
            if (result.results) {
              console.log(`   Checked: ${result.results.checked}, Found: ${result.results.found}, Marked: ${result.results.marked}`);
              if (result.results.errors?.length) {
                console.log(`   ⚠️  Errors: ${result.results.errors.length}`);
                for (const error of result.results.errors) console.log(`      - ${error}`);
              }
            }
            resolve(result);
          } else {
            console.error(`❌ [${new Date().toLocaleTimeString()}] Error: ${result.error || 'Unknown error'}`);
            reject(new Error(result.error || 'Request failed'));
          }
        } catch (error) {
          console.error(`❌ [${new Date().toLocaleTimeString()}] Parse error:`, error instanceof Error ? error.message : String(error));
          console.error(`   Response: ${data.substring(0, 200)}`);
          reject(error);
        }
      });
    });

    req.on('error', (error) => {
      console.error(`❌ [${new Date().toLocaleTimeString()}] Request error:`, error.message);
      console.error(`   Make sure Next.js server is running on ${config.apiUrl}`);
      reject(error);
    });

    req.write(postData);
    req.end();
  });
}

function getConfig() {
  // Load environment variables first
  loadEnvFile();

  // Configuration - can be overridden by environment variables
  const config = {
    postgres: process.env.PERSISTENCE_MODE === 'postgres',
    apiUrl: process.env.API_URL || 'http://localhost:3000',
    spreadsheetId: process.env.DEFAULT_TRACKING_SHEET_ID || process.env.SPREADSHEET_ID,
    sheetName: process.env.DEFAULT_SHEET_NAME || 'Sheet1',
    imapConfig: {
      host: process.env.IMAP_HOST || 'imap.gmail.com',
      port: parseInt(process.env.IMAP_PORT || '993'),
      user: process.env.IMAP_USER,
      pass: process.env.IMAP_PASS,
      tls: process.env.IMAP_TLS !== 'false',
    },
    intervalMinutes: parseInt(process.env.CHECK_INTERVAL_MINUTES || '2'),
  };

  // Validate configuration
  if (!process.env.CRON_SECRET_TOKEN) {
    console.error('CRON_SECRET_TOKEN is required');
    process.exit(1);
  }

  if (config.postgres && (!process.env.OPERATOR_USER_ID || !process.env.OPERATOR_WORKSPACE_ID)) {
    throw new Error('Bind a workspace before scanning replies.');
  }
  if (config.postgres && !['http://localhost:3000', 'http://127.0.0.1:3000'].includes(config.apiUrl)) {
    throw new Error('The local PostgreSQL checker requires a loopback API.');
  }
  if (config.postgres) config.apiUrl = 'http://127.0.0.1:3000';
  if (!config.postgres && !config.spreadsheetId) {
    console.error('❌ Error: DEFAULT_TRACKING_SHEET_ID or SPREADSHEET_ID must be set');
    console.error('');
    console.error('💡 Solution: Add to your .env.local or .env file:');
    console.error('   DEFAULT_TRACKING_SHEET_ID=your-google-sheet-id');
    console.error('');
    console.error('   Or set as environment variable:');
    console.error('   export DEFAULT_TRACKING_SHEET_ID=your-google-sheet-id');
    process.exit(1);
  }

  if (config.imapConfig.host === 'imap.gmail.com') {
    config.imapConfig.pass = config.imapConfig.pass?.replaceAll(' ', '');
    if (config.imapConfig.port !== 993 || !config.imapConfig.tls) throw new Error('Gmail requires TLS on port 993');
  }
  if (!config.imapConfig.user || !config.imapConfig.pass) {
    console.error('Fill in IMAP_USER and IMAP_PASS in .env.local. Use a Google app password for Gmail.');
    process.exit(1);
  }

  console.log('🚀 Starting Local IMAP Reply Checker');
  console.log('=====================================');
  console.log(`📧 IMAP Host: ${config.imapConfig.host}`);
  console.log(config.postgres ? 'Storage: PostgreSQL workspace' : 'Storage: Google Sheets');
  console.log(`⏰ Check Interval: Every ${config.intervalMinutes} minutes`);
  console.log(`🌐 API URL: ${config.apiUrl}`);
  console.log('');
  return config;
}

type ReplyCheckConfig = ReturnType<typeof getConfig>;

// Authenticate over TLS and log out without opening a folder, reading messages or sending mail.
function verifyLogin(config: ReplyCheckConfig['imapConfig']) {
  if (!config.user || !config.pass || !config.tls) throw new Error('Secure mailbox settings required');
  const mailbox = new Imap({
    host: config.host,
    user: config.user,
    password: config.pass,
    port: config.port,
    tls: true,
    tlsOptions: { servername: config.host, minVersion: 'TLSv1.2', rejectUnauthorized: true },
    connTimeout: 10000,
    authTimeout: 10000,
  });
  let finished = false;
  function finish(authenticated: boolean) {
    if (finished) return;
    finished = true;
    clearTimeout(deadline);
    mailbox.destroy();
    if (authenticated) console.log('IMAP login verified. No messages read.');
    else {
      console.error('IMAP login failed. Check the account, app password and network.');
      process.exitCode = 1;
    }
  }
  const deadline = setTimeout(() => finish(false), 25000);
  mailbox.once('ready', () => finish(true));
  mailbox.on('error', () => finish(false));
  mailbox.once('close', () => finish(false));
  mailbox.connect();
}

function main() {
  const config = getConfig();
  if (process.argv.includes('--verify')) {
    verifyLogin(config.imapConfig);
    return;
  }
  // Run immediately, then every intervalMinutes
  console.log(`🔄 Running first check now...`);
  checkReplies(config).catch(err => {
    console.error('   First check failed:', err.message);
  });

  // Then run every intervalMinutes
  const intervalMs = config.intervalMinutes * 60 * 1000;
  setInterval(() => {
    checkReplies(config).catch(() => {
      // checkReplies reports failures before rejecting.
    });
  }, intervalMs);

  console.log(`⏰ Will check again every ${config.intervalMinutes} minutes`);
  console.log('   Press Ctrl+C to stop');
  console.log('');
}

try {
  main();
} catch {
  console.error('Unable to start the local IMAP checker; check configuration.');
  process.exitCode = 1;
}
