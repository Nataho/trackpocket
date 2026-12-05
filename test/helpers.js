import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, closeDatabase } from '../server/db.js';
import { loadConfig } from '../server/config.js';
import { createApp } from '../server/app.js';
import { createUser, createSession, SESSION_COOKIE } from '../server/auth.js';

export async function createTestServer() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'trackpocket-test-'));
  const config = loadConfig({ dataDir: dir });
  const db = openDatabase(config.dbPath);
  const app = createApp({ db, config });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    db,
    config,
    baseUrl,
    dir,
    client: () => new TestClient(baseUrl),
    async close() {
      await new Promise((resolve) => server.close(resolve));
      closeDatabase(db);
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

export class TestClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
  }

  cookieHeader() {
    return [...this.cookies.entries()].map(([key, value]) => `${key}=${value}`).join('; ');
  }

  storeCookies(response) {
    const cookies =
      typeof response.headers.getSetCookie === 'function'
        ? response.headers.getSetCookie()
        : [response.headers.get('set-cookie')].filter(Boolean);
    for (const cookie of cookies) {
      const pair = cookie.split(';')[0];
      const index = pair.indexOf('=');
      if (index < 0) continue;
      const name = pair.slice(0, index);
      const value = pair.slice(index + 1);
      if (!value || /max-age=0/i.test(cookie)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async request(pathname, { method = 'GET', form, body, headers = {}, redirect = 'manual' } = {}) {
    const requestHeaders = new Headers(headers);
    if (this.cookies.size) requestHeaders.set('cookie', this.cookieHeader());
    let payload = body;
    if (form) {
      requestHeaders.set('content-type', 'application/x-www-form-urlencoded');
      payload = new URLSearchParams(form).toString();
    }
    const response = await fetch(`${this.baseUrl}${pathname}`, {
      method,
      headers: requestHeaders,
      body: payload,
      redirect
    });
    this.storeCookies(response);
    return response;
  }

  async get(pathname, options = {}) {
    return this.request(pathname, { ...options, method: 'GET' });
  }

  async follow(response) {
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    if (!location) return response;
    const url = new URL(location, this.baseUrl);
    return this.get(`${url.pathname}${url.search}`);
  }
}

export async function getPreauthToken(client, pathname) {
  const page = await client.get(pathname);
  const html = await page.text();
  const match = html.match(/name="auth_csrf" value="([^"]+)"/);
  if (!match) throw new Error(`No auth CSRF token on ${pathname} (${page.status})`);
  return match[1];
}

export async function setupTestUser(server, password = 'testpassword123') {
  const client = server.client();
  const authCsrf = await getPreauthToken(client, '/setup');
  const response = await client.request('/setup', {
    method: 'POST',
    form: { auth_csrf: authCsrf, password, confirm: password }
  });
  if (![302, 303].includes(response.status)) {
    throw new Error(`Setup failed with ${response.status}: ${await response.text()}`);
  }
  const page = await client.follow(response);
  if (page.status !== 200) throw new Error(`Dashboard after setup was ${page.status}`);
  const csrf = server.db.prepare('SELECT csrf_token FROM sessions LIMIT 1').get().csrf_token;
  return { client, csrf, password };
}

export async function createTestUserDirect(server, password = 'testpassword123') {
  createUser(server.db, password);
  const session = createSession(server.db, { days: 30 });
  const client = server.client();
  client.cookies.set(SESSION_COOKIE, session.token);
  return { client, csrf: session.csrf, password };
}
