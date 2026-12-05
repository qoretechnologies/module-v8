// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * Optional live Magento 2.4.x integration test (skipped by default).
 *
 * Run explicitly with:
 *   MAGENTO_LIVE_TEST=1 yarn test:ci src/tests/magento-live.test.skip.ts
 *
 * Reads connection details from ~/.config/qorus-e2e/magento.env (never printed or committed).
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import axios from 'axios';
import {
  buildMagentoAuthHeader,
  formatMagentoAuthError,
  getMagentoRequestAuth,
} from '../apps/magento/helpers/auth';
import { fetchMagentoData } from '../apps/magento/helpers/constants';

const loadEnvFile = (filePath: string): Record<string, string> => {
  if (!fs.existsSync(filePath)) {
    return {};
  }
  const env: Record<string, string> = {};
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const eq = line.indexOf('=');
    if (eq <= 0) {
      continue;
    }
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    env[key] = val;
  }
  return env;
};

const runLive = process.env.MAGENTO_LIVE_TEST === '1';
const describeLive = runLive ? describe : describe.skip;

describeLive('Magento live store connectivity (qore#8616)', () => {
  const envPath =
    process.env.MAGENTO_ENV_FILE || path.join(os.homedir(), '.config', 'qorus-e2e', 'magento.env');
  const cfg = loadEnvFile(envPath);

  const url = cfg.MAGENTO_URL || cfg.URL || '';
  const accessToken = cfg.MAGENTO_ACCESS_TOKEN || cfg.ACCESS_TOKEN || cfg.TOKEN || '';
  const consumerKey = cfg.MAGENTO_CONSUMER_KEY || cfg.CONSUMER_KEY || '';
  const consumerSecret = cfg.MAGENTO_CONSUMER_SECRET || cfg.CONSUMER_SECRET || '';
  const accessTokenSecret = cfg.MAGENTO_ACCESS_TOKEN_SECRET || cfg.ACCESS_TOKEN_SECRET || '';
  const username = cfg.MAGENTO_USERNAME || cfg.USERNAME || '';
  const password = cfg.MAGENTO_PASSWORD || cfg.PASSWORD || '';

  it('pings /rest/V1/store/storeConfigs and reads /rest/V1/orders', async () => {
    expect(url).toBeTruthy();

    let effectiveToken = accessToken;
    if (!effectiveToken && !consumerKey && username && password) {
      const normUrl = url.replace(/\/+$/, '');
      const tokenResp = await axios.post<string>(
        `${normUrl}/rest/V1/integration/admin/token`,
        { username, password },
        { headers: { 'Content-Type': 'application/json' } }
      );
      expect(tokenResp.status).toBe(200);
      expect(typeof tokenResp.data).toBe('string');
      effectiveToken = tokenResp.data;
    }

    const { url: normUrl, auth } = getMagentoRequestAuth({
      url,
      access_token: effectiveToken || undefined,
      consumer_key: consumerKey || undefined,
      consumer_secret: consumerSecret || undefined,
      access_token_secret: accessTokenSecret || undefined,
    });

    const pingPath = '/rest/V1/store/storeConfigs';
    const pingAuth = buildMagentoAuthHeader(auth, 'GET', `${normUrl}${pingPath}`);
    const pingResp = await axios.get(`${normUrl}${pingPath}`, {
      headers: { Authorization: pingAuth, 'Content-Type': 'application/json' },
    });
    expect(pingResp.status).toBe(200);
    expect(Array.isArray(pingResp.data)).toBe(true);

    const orders = await fetchMagentoData({
      url: normUrl,
      auth,
      path: '/V1/orders',
      limit: 5,
    });
    expect(Array.isArray(orders.data)).toBe(true);
  });

  it('maps revoked/invalid token to an actionable 401 error', async () => {
    expect(url).toBeTruthy();
    const normUrl = url.replace(/\/+$/, '');
    let caught: unknown;
    try {
      await axios.get(`${normUrl}/rest/V1/store/storeConfigs`, {
        headers: { Authorization: 'Bearer invalid-revoked-token-qore8616' },
      });
    } catch (err) {
      caught = formatMagentoAuthError(err, 'integration_token');
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toMatch(/HTTP 401/);
  });
});
