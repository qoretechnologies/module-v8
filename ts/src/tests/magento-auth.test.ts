// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import http from 'http';
import { AddressInfo } from 'net';
import {
  buildMagentoAuthHeader,
  buildOAuth1AuthorizationHeader,
  buildOAuth1SignatureBaseString,
  computeOAuth1Signature,
  formatMagentoAuthError,
  getMagentoConnectionOptions,
  getMagentoRequestAuth,
  isMagento2FAError,
  MAGENTO_CONN_OPTIONS,
  normalizeOAuth1BaseUrl,
  resolveMagentoAuth,
  rfc5849PercentEncode,
} from '../apps/magento/helpers/auth';
import { fetchMagentoData } from '../apps/magento/helpers/constants';
import { ConnectionOptionError } from '../global/helpers/connection-option-error';

describe('Magento authentication (qore#8616)', () => {
  describe('connection option metadata', () => {
    it('marks every credential option as sensitive: true', () => {
      const credentialOptions = [
        'access_token',
        'consumer_key',
        'consumer_secret',
        'access_token_secret',
        'password',
      ] as const;

      for (const opt of credentialOptions) {
        expect(MAGENTO_CONN_OPTIONS[opt].sensitive).toBe(true);
      }
    });
  });

  describe('resolveMagentoAuth & getMagentoConnectionOptions', () => {
    it('selects integration_token mode when access_token is provided', () => {
      const auth = resolveMagentoAuth({ access_token: 'tok-integration-123' });
      expect(auth).toEqual({
        mode: 'integration_token',
        accessToken: 'tok-integration-123',
      });

      const restOpts = getMagentoConnectionOptions({
        url: 'https://shop.example.com/',
        access_token: 'tok-integration-123',
      });
      expect(restOpts).toEqual({
        url: 'https://shop.example.com',
        token: 'tok-integration-123',
        token_type: 'Bearer',
      });
      expect(restOpts.custom_token_auth).toBeUndefined();
    });

    it('selects oauth1 mode when all four OAuth 1.0a options are provided', () => {
      const restOpts = getMagentoConnectionOptions({
        url: 'https://shop.example.com/',
        consumer_key: 'ck_123',
        consumer_secret: 'cs_456',
        access_token: 'at_789',
        access_token_secret: 'ats_012',
      });
      expect(restOpts).toEqual({
        url: 'https://shop.example.com',
        oauth1_consumer_key: 'ck_123',
        oauth1_consumer_secret: 'cs_456',
        oauth1_access_token: 'at_789',
        oauth1_access_token_secret: 'ats_012',
        oauth1_signature_method: 'HMAC-SHA256',
      });
      expect(restOpts.custom_token_auth).toBeUndefined();
    });

    it('selects legacy admin_password mode when username and password are provided', () => {
      const restOpts = getMagentoConnectionOptions({
        url: 'https://shop.example.com/',
        username: 'admin',
        password: 'secret-password',
      });
      expect(restOpts).toEqual({
        url: 'https://shop.example.com',
        username: 'admin',
        password: 'secret-password',
        custom_token_auth: 'body-user-pass',
        custom_token_location: 'body-direct',
        custom_token_method: 'POST',
        custom_token_path: '/rest/V1/integration/admin/token',
        oauth2_token_expiry_hint: 60,
      });
    });

    it('reports missing options per option for partial OAuth 1.0a credentials', () => {
      let caught: unknown;
      try {
        resolveMagentoAuth({ consumer_key: 'ck_only' });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ConnectionOptionError);
      const optErr = caught as ConnectionOptionError;
      expect(optErr.err).toBe('CONNECTION-OPTION-ERROR');
      expect(optErr.option).toBe('consumer_secret');
      expect(optErr.message).toContain('consumer_secret');
      expect(optErr.message).toContain('access_token');
      expect(optErr.message).toContain('access_token_secret');
    });

    it('reports missing password or username when only one is supplied', () => {
      expect(() => resolveMagentoAuth({ username: 'admin' })).toThrow(ConnectionOptionError);
      try {
        resolveMagentoAuth({ username: 'admin' });
      } catch (err) {
        expect((err as ConnectionOptionError).option).toBe('password');
        expect((err as ConnectionOptionError).message).toMatch(/password/i);
        expect((err as ConnectionOptionError).message).toMatch(/2FA/i);
      }

      try {
        resolveMagentoAuth({ password: 'secret' });
      } catch (err) {
        expect((err as ConnectionOptionError).option).toBe('username');
      }
    });

    it('reports actionable ConnectionOptionError when no credentials are provided', () => {
      try {
        resolveMagentoAuth({});
        fail('Expected resolveMagentoAuth to throw');
      } catch (err) {
        expect(err).toBeInstanceOf(ConnectionOptionError);
        expect((err as ConnectionOptionError).option).toBe('access_token');
        expect((err as ConnectionOptionError).message).toMatch(/access_token/);
        expect((err as ConnectionOptionError).message).toMatch(/OAuth 1\.0a/i);
      }
    });

    it('extracts request auth from conn_opts for triggers and allowed-values helpers', () => {
      expect(
        getMagentoRequestAuth({
          url: 'https://shop.example.com/',
          token: 'bearer-tok',
        })
      ).toEqual({
        url: 'https://shop.example.com',
        auth: { mode: 'integration_token', token: 'bearer-tok' },
      });

      expect(
        getMagentoRequestAuth({
          url: 'https://shop.example.com',
          oauth1_consumer_key: 'ck',
          oauth1_consumer_secret: 'cs',
          oauth1_access_token: 'at',
          oauth1_access_token_secret: 'ats',
        })
      ).toEqual({
        url: 'https://shop.example.com',
        auth: {
          mode: 'oauth1',
          oauth1: {
            consumerKey: 'ck',
            consumerSecret: 'cs',
            accessToken: 'at',
            accessTokenSecret: 'ats',
            signatureMethod: 'HMAC-SHA256',
          },
        },
      });
    });
  });

  describe('OAuth 1.0a RFC 5849 signing test vectors', () => {
    it('percent-encodes per RFC 5849 Section 3.6', () => {
      expect(rfc5849PercentEncode("abc-._~012 !'()*[]")).toBe(
        'abc-._~012%20%21%27%28%29%2A%5B%5D'
      );
    });

    it('matches the RFC 5849 Section 3.4.1 / 3.4.2 HMAC-SHA1 test vector', () => {
      const header = buildOAuth1AuthorizationHeader({
        method: 'GET',
        url: 'http://photos.example.net/photos?file=vacation.jpg&size=original',
        credentials: {
          consumerKey: 'dpf43f3p2l4k3l03',
          consumerSecret: 'kd94hf93k423kf44',
          accessToken: 'nnch734d00sl2jdk',
          accessTokenSecret: 'pfkkdhi9sl3r4s00',
          signatureMethod: 'HMAC-SHA1',
        },
        timestamp: '1191242096',
        nonce: 'kllo9940pd9333jh',
      });

      // Official RFC 5849 / OAuth Core 1.0a test vector signature: tR3+Ty81lMeYAr/Fid0kMTYa/WM=
      expect(header).toContain('oauth_signature="tR3%2BTy81lMeYAr%2FFid0kMTYa%2FWM%3D"');
      expect(header).toContain('oauth_signature_method="HMAC-SHA1"');
      expect(header).toContain('oauth_consumer_key="dpf43f3p2l4k3l03"');
      expect(header).toContain('oauth_token="nnch734d00sl2jdk"');
    });

    it('produces deterministic HMAC-SHA256 signatures for Magento REST queries', () => {
      const url = 'https://store.example.com:443/rest/V1/orders';
      const queryParams = {
        'searchCriteria[pageSize]': '10',
        'searchCriteria[currentPage]': '1',
      };
      const { baseUrl } = normalizeOAuth1BaseUrl(url);
      expect(baseUrl).toBe('https://store.example.com/rest/V1/orders');

      const header = buildMagentoAuthHeader(
        {
          mode: 'oauth1',
          oauth1: {
            consumerKey: 'magento_ck',
            consumerSecret: 'magento_cs',
            accessToken: 'magento_at',
            accessTokenSecret: 'magento_ats',
            signatureMethod: 'HMAC-SHA256',
          },
        },
        'GET',
        url,
        queryParams,
        { timestamp: '1700000000', nonce: 'fixednonce123456' }
      );

      // Recompute expected HMAC-SHA256 independently
      const expectedBase = buildOAuth1SignatureBaseString('GET', baseUrl, [
        ['oauth_consumer_key', 'magento_ck'],
        ['oauth_nonce', 'fixednonce123456'],
        ['oauth_signature_method', 'HMAC-SHA256'],
        ['oauth_timestamp', '1700000000'],
        ['oauth_token', 'magento_at'],
        ['oauth_version', '1.0'],
        ['searchCriteria[pageSize]', '10'],
        ['searchCriteria[currentPage]', '1'],
      ]);
      const expectedSig = computeOAuth1Signature(
        expectedBase,
        'magento_cs',
        'magento_ats',
        'HMAC-SHA256'
      );

      expect(header).toBe(
        `OAuth oauth_consumer_key="magento_ck", oauth_nonce="fixednonce123456", ` +
          `oauth_signature_method="HMAC-SHA256", oauth_timestamp="1700000000", ` +
          `oauth_token="magento_at", oauth_version="1.0", ` +
          `oauth_signature="${rfc5849PercentEncode(expectedSig)}"`
      );
    });
  });

  describe('error mapping', () => {
    it('maps Magento 2FA refusal to a clear message naming integration token and OAuth 1.0a', () => {
      const msg = 'You need to configure Two-Factor Authorization in order to perform this action.';
      expect(isMagento2FAError(msg)).toBe(true);

      const err = formatMagentoAuthError(
        { response: { status: 401, data: { message: msg } } },
        'admin_password'
      );
      expect(err.message).toMatch(/Two-Factor Authentication \(2FA\)/);
      expect(err.message).toMatch(/access_token/);
      expect(err.message).toMatch(/OAuth 1\.0a/);
    });

    it('maps 401 integration token errors with bearer-setting guidance', () => {
      const err = formatMagentoAuthError(
        { response: { status: 401, data: { message: 'The consumer isn\'t authorized to access %resources.' } } },
        'integration_token'
      );
      expect(err.message).toMatch(/HTTP 401/);
      expect(err.message).toMatch(/enable_integration_as_bearer/);
      expect(err.message).toMatch(/OAuth 1\.0a/);
    });

    it('maps 403 missing resource errors with Admin > System > Integrations guidance', () => {
      const err = formatMagentoAuthError(
        { response: { status: 403, data: { message: 'The consumer isn\'t authorized to access Magento_Sales::sales.' } } },
        'integration_token'
      );
      expect(err.message).toMatch(/HTTP 403/);
      expect(err.message).toMatch(/Integrations > API/);
    });
  });

  describe('mocked HTTP server end-to-end tests', () => {
    let server: http.Server;
    let baseUrl: string;
    const oauthCreds = {
      consumerKey: 'mock_ck_001',
      consumerSecret: 'mock_cs_secret_001',
      accessToken: 'mock_at_001',
      accessTokenSecret: 'mock_ats_secret_001',
      signatureMethod: 'HMAC-SHA256' as const,
    };

    beforeAll(async () => {
      server = http.createServer((req, res) => {
        const authHeader = req.headers.authorization || '';
        const reqUrl = new URL(req.url || '/', baseUrl);

        if (reqUrl.pathname === '/rest/V1/orders') {
          if (authHeader === 'Bearer valid-integration-token') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                items: [{ entity_id: 42, increment_id: '000000042', status: 'processing' }],
                total_count: 1,
                search_criteria: { current_page: 1, page_size: 100 },
              })
            );
            return;
          }

          if (authHeader.startsWith('OAuth ')) {
            const parsedParams: Record<string, string> = {};
            const paramRegex = /([a-z_]+)="([^"]+)"/g;
            let match: RegExpExecArray | null;
            while ((match = paramRegex.exec(authHeader)) !== null) {
              parsedParams[decodeURIComponent(match[1])] = decodeURIComponent(match[2]);
            }

            const queryPairs: [string, string][] = [];
            reqUrl.searchParams.forEach((v, k) => queryPairs.push([k, v]));
            const baseStr = buildOAuth1SignatureBaseString(
              req.method || 'GET',
              `${reqUrl.origin}${reqUrl.pathname}`,
              [
                ...queryPairs,
                ['oauth_consumer_key', parsedParams.oauth_consumer_key],
                ['oauth_nonce', parsedParams.oauth_nonce],
                ['oauth_signature_method', parsedParams.oauth_signature_method],
                ['oauth_timestamp', parsedParams.oauth_timestamp],
                ['oauth_token', parsedParams.oauth_token],
                ['oauth_version', parsedParams.oauth_version],
              ]
            );
            const expected = computeOAuth1Signature(
              baseStr,
              oauthCreds.consumerSecret,
              oauthCreds.accessTokenSecret,
              'HMAC-SHA256'
            );

            if (
              parsedParams.oauth_consumer_key === oauthCreds.consumerKey &&
              parsedParams.oauth_token === oauthCreds.accessToken &&
              parsedParams.oauth_signature === expected
            ) {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  items: [{ entity_id: 99, increment_id: '000000099', status: 'complete' }],
                  total_count: 1,
                  search_criteria: { current_page: 1, page_size: 100 },
                })
              );
              return;
            }

            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ message: 'Invalid OAuth signature' }));
            return;
          }

          if (authHeader === 'Bearer missing-sales-token') {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                message: 'The consumer is not authorized to access %resources.',
                parameters: { resources: 'Magento_Sales::sales' },
              })
            );
            return;
          }

          if (authHeader === 'Bearer tfa-refusal-token') {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                message:
                  'You need to configure Two-Factor Authorization in order to perform this action.',
              })
            );
            return;
          }

          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ message: 'The consumer token is invalid or revoked.' }));
          return;
        }

        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Not found' }));
      });

      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address() as AddressInfo;
          baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it('authenticates with integration bearer token', async () => {
      const result = await fetchMagentoData<{ entity_id: number }>({
        url: baseUrl,
        auth: { mode: 'integration_token', token: 'valid-integration-token' },
        path: '/V1/orders',
      });
      expect(result.data).toHaveLength(1);
      expect(result.data[0].entity_id).toBe(42);
    });

    it('authenticates with OAuth 1.0a HMAC-SHA256 verified by the mock server', async () => {
      const result = await fetchMagentoData<{ entity_id: number }>({
        url: baseUrl,
        auth: { mode: 'oauth1', oauth1: oauthCreds },
        path: '/V1/orders',
      });
      expect(result.data).toHaveLength(1);
      expect(result.data[0].entity_id).toBe(99);
    });

    it('reports actionable error for revoked/invalid integration token (401)', async () => {
      await expect(
        fetchMagentoData({
          url: baseUrl,
          auth: { mode: 'integration_token', token: 'revoked-token' },
          path: '/V1/orders',
        })
      ).rejects.toThrow(/HTTP 401.*enable_integration_as_bearer/i);
    });

    it('reports actionable error for missing API resource (403)', async () => {
      await expect(
        fetchMagentoData({
          url: baseUrl,
          auth: { mode: 'integration_token', token: 'missing-sales-token' },
          path: '/V1/orders',
        })
      ).rejects.toThrow(/HTTP 403.*Integrations > API/i);
    });

    it('reports actionable error for Magento 2FA refusal', async () => {
      await expect(
        fetchMagentoData({
          url: baseUrl,
          auth: { mode: 'admin_password', token: 'tfa-refusal-token' },
          path: '/V1/orders',
        })
      ).rejects.toThrow(/Two-Factor Authentication \(2FA\).*access_token/i);
    });
  });
});
