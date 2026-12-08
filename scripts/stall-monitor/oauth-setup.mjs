#!/usr/bin/env node
// One-time OAuth authorization against the T3 Code MCP server. Never prints tokens.
import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expandHome, resolveMcpEndpoint } from './t3-mcp-client.mjs';

const CALLBACK_HOST = '127.0.0.1';
const SCOPE = 'orchestration:read orchestration:operate';
const base64url = (buffer) => buffer.toString('base64url');

export async function writeCredentials(file, { endpoint, accessToken, refreshToken = null, issuedAt, expiresAt, clientId }) {
  const target = expandHome(file);
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  const record = { version: 1, endpoint, accessToken, refreshToken, issuedAt, expiresAt, subject: 'mcp-client', clientId };
  const temp = `${target}.${base64url(randomBytes(6))}.tmp`;
  try {
    await writeFile(temp, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    await chmod(temp, 0o600);
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
}

async function requestJson(fetchImpl, url, options) {
  const response = await fetchImpl(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(15000) });
  // The body of a failed token request may echo credentials, so only the status is reported.
  if (!response.ok) throw new Error(`OAuth request to ${new URL(url).pathname} failed with HTTP ${response.status}`);
  return response.json();
}

function waitForCallback(server, state, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out waiting for the authorization callback')), timeoutMs);
    server.on('request', (request, response) => {
      const url = new URL(request.url, `http://${request.headers.host}`);
      if (url.pathname !== '/callback' || url.searchParams.get('state') !== state) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { 'content-type': 'text/plain', connection: 'close' }).end('Authorization received. You can close this tab.\n');
      clearTimeout(timer);
      const code = url.searchParams.get('code');
      if (code) resolve(code);
      else reject(new Error(`authorization was refused: ${String(url.searchParams.get('error')).slice(0, 80)}`));
    });
  });
}

export async function runOAuthSetup({ endpoint, tokenFilePath, fetchImpl = globalThis.fetch, print = console.log, now = Date.now, timeoutMs = 10 * 60 * 1000, callbackPort = 0 }) {
  const origin = new URL(endpoint).origin;
  const metadata = await requestJson(fetchImpl, new URL('/.well-known/oauth-authorization-server', origin).href);
  for (const key of ['registration_endpoint', 'authorization_endpoint', 'token_endpoint']) {
    if (new URL(metadata[key]).origin !== origin) throw new Error(`OAuth ${key} is not on the MCP server origin`);
  }
  const server = createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(callbackPort, CALLBACK_HOST, resolve); });
  try {
    const redirectUri = new URL('/callback', `http://${CALLBACK_HOST}:${server.address().port}`).href;
    const { client_id: clientId } = await requestJson(fetchImpl, metadata.registration_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'stall-monitor', redirect_uris: [redirectUri], grant_types: ['authorization_code'], response_types: ['code'], token_endpoint_auth_method: 'none', scope: SCOPE }),
    });
    const verifier = base64url(randomBytes(48));
    const state = base64url(randomBytes(24));
    const authorization = new URL(metadata.authorization_endpoint);
    authorization.search = new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: redirectUri, state, scope: SCOPE, resource: endpoint,
      code_challenge: base64url(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
    }).toString();
    const callback = waitForCallback(server, state, timeoutMs);
    print('Open this URL, approve the stall monitor, and keep this process running:');
    print(authorization.href);
    const code = await callback;
    const token = await requestJson(fetchImpl, metadata.token_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: redirectUri, code_verifier: verifier, resource: endpoint }).toString(),
    });
    if (!token.access_token || !Number.isFinite(token.expires_in)) throw new Error('token response lacks access_token or expires_in');
    const issued = now();
    await writeCredentials(tokenFilePath, {
      endpoint,
      accessToken: token.access_token,
      refreshToken: token.refresh_token ?? null,
      issuedAt: new Date(issued).toISOString(),
      expiresAt: new Date(issued + token.expires_in * 1000).toISOString(),
      clientId,
    });
    print(`Credential saved. Expires ${new Date(issued + token.expires_in * 1000).toISOString()}. Refresh token issued: ${token.refresh_token ? 'yes' : 'no'}.`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf('--config');
  try {
    if (at < 0 || !process.argv[at + 1]) throw new Error('usage: oauth-setup.mjs --config <path> [--callback-port <port>]');
    const config = JSON.parse(await readFile(process.argv[at + 1], 'utf8'));
    const port = process.argv.indexOf('--callback-port');
    await runOAuthSetup({ endpoint: resolveMcpEndpoint(config), tokenFilePath: config.tokenFilePath, callbackPort: port < 0 ? 0 : Number(process.argv[port + 1]) });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
