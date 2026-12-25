import { existsSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';

function setup() {
  const file = resolve('.env.local');
  const current = existsSync(file) ? readFileSync(file,'utf8') : '';
  const env = parseEnv(current);
  const url = new URL(env.AUTH_URL || 'http://localhost:3000');
  if (url.href !== url.origin+'/' || (url.protocol !== 'https:' &&
      !(url.protocol==='http:' && ['localhost','127.0.0.1'].includes(url.hostname)))) {
    throw new Error('Set AUTH_URL to the app origin.');
  }
  const callbacks = ['/api/auth/callback/google','/api/gmail/callback'].map(path=>url.origin+path);
  console.log('Authorized redirect URIs for a Google Web application:');
  for (const callback of callbacks) console.log(callback);
  const [path,flag] = process.argv.slice(2);
  if (!path) {
    console.log('Enable Gmail API, add your test user, then run npm run google:setup -- "path/to/client_secret.json"');
    return;
  }
  if (flag && flag!=='--replace') throw new Error('Pass one downloaded Web client JSON file.');
  const client = JSON.parse(readFileSync(path,'utf8')).web;
  if (typeof client?.client_id!=='string' || !/^[a-z0-9_-]+\.apps\.googleusercontent\.com$/i.test(client.client_id) ||
      typeof client.client_secret!=='string' || !/^[a-z0-9_-]{12,512}$/i.test(client.client_secret))
    throw new Error('Download a Web application client JSON with a secret.');
  if (!Array.isArray(client.redirect_uris) || callbacks.some(uri=>!client.redirect_uris.includes(uri)))
    throw new Error('Register both URIs above, save and download the client JSON again.');
  const values: Record<string,string> = {AUTH_GOOGLE_ID:client.client_id,AUTH_GOOGLE_SECRET:client.client_secret};
  if (!env.AUTH_URL) values.AUTH_URL = url.origin;
  const newline = current.includes('\r\n') ? '\r\n' : '\n';
  let output = current;
  for (const [key,value] of Object.entries(values)) {
    if (env[key] && env[key]!==value && flag!=='--replace') throw new Error('Google credentials already configured. Use --replace for an intentional rotation.');
    const line = new RegExp('^[ \\t]*(?:export[ \\t]+)?'+key+'[ \\t]*=.*$','gm');
    if ((output.match(line)?.length || 0)>1) throw new Error('Remove duplicate entries for '+key+'.');
    if (line.test(output)) output = output.replace(line,key+'='+value);
    else output = output.trimEnd()+newline+key+'='+value+newline;
    if (parseEnv(output)[key]!==value) throw new Error('Check '+key+' in .env.local.');
  }
  const temp = file+'.'+randomUUID();
  try {
    writeFileSync(temp,output,{flag:'wx',mode:0o600});
    renameSync(temp,file);
  } finally {
    if (existsSync(temp)) unlinkSync(temp);
  }
  console.log('Google client saved in .env.local. Restart the app, then open '+url.origin+'/app/settings/sending');
}

try { setup(); }
catch (error) {
  console.error(error instanceof Error && error.name==='Error' && !('code' in error) ? error.message : 'Check the JSON file path, format and local permissions.');
  process.exitCode = 1;
}
