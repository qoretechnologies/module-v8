// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import crypto from 'crypto';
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
  phpKsortKeys,
  phpSmartStrcmp,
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
        token: 'tok-integration-123',
        token_type: 'Bearer',
      });
      expect(restOpts.custom_token_auth).toBeUndefined();
      expect((restOpts as Record<string, unknown>).url).toBeUndefined();
    });

    it('selects oauth1 mode when all four OAuth 1.0a options are provided', () => {
      const restOpts = getMagentoConnectionOptions({
        url: 'https://shop.example.com/',
        consumer_key: 'ck_123',
        consumer_secret: 'cs_456',
        access_token: 'at_789',
        access_token_secret: 'ats_012',
      });
      expect(restOpts).toEqual({});
      expect(restOpts.custom_token_auth).toBeUndefined();
    });

    it('selects legacy admin_password mode when username and password are provided', () => {
      const restOpts = getMagentoConnectionOptions({
        url: 'https://shop.example.com/',
        username: 'admin',
        password: 'secret-password',
      });
      expect(restOpts).toEqual({
        custom_token_auth: 'body-user-pass',
        custom_token_location: 'body-direct',
        custom_token_method: 'POST',
        custom_token_path: '/rest/V1/integration/admin/token',
      });
    });

    it('refuses ambiguous combinations of auth modes with ConnectionOptionError', () => {
      expect(() =>
        resolveMagentoAuth({
          access_token: 'tok-123',
          username: 'admin',
          password: 'secret',
        })
      ).toThrow(ConnectionOptionError);

      expect(() =>
        resolveMagentoAuth({
          consumer_key: 'ck',
          consumer_secret: 'cs',
          access_token: 'at',
          access_token_secret: 'ats',
          password: 'secret',
        })
      ).toThrow(ConnectionOptionError);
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

      expect(() => resolveMagentoAuth({ password: 'secret' })).toThrow(ConnectionOptionError);
      try {
        resolveMagentoAuth({ password: 'secret' });
        fail('Expected resolveMagentoAuth({ password }) to throw');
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

  describe('OAuth 1.0a Magento 2.4.9 independent SHA-256 test vectors', () => {
    const vecCreds = {
      consumerKey: 'magento_ck_vec',
      consumerSecret: 'magento_cs_vec',
      accessToken: 'magento_at_vec',
      accessTokenSecret: 'magento_ats_vec',
      signatureMethod: 'HMAC-SHA256' as const,
    };

    it('percent-encodes per RFC 5849 Section 3.6', () => {
      expect(rfc5849PercentEncode("abc-._~012 !'()*[]")).toBe(
        'abc-._~012%20%21%27%28%29%2A%5B%5D'
      );
    });

    it('matches Magento 2.4.9 Hmac::sign() SHA-256 vector for orders paging', () => {
      const url = 'https://store.example.com:443/rest/V1/orders';
      const { baseUrl } = normalizeOAuth1BaseUrl(url);
      expect(baseUrl).toBe('https://store.example.com/rest/V1/orders');

      const header = buildMagentoAuthHeader(
        { mode: 'oauth1', oauth1: vecCreds },
        'GET',
        url,
        { 'searchCriteria[pageSize]': '10', 'searchCriteria[currentPage]': '1' },
        { timestamp: '1700000000', nonce: 'fixednonce123456' }
      );

      // Independent constant from Magento 2.4.9 \Magento\Framework\Oauth\Helper\Signature\Hmac::sign()
      const expectedSig = 'uKn56LG1qOasvuYQlC6TuqQmOTT0h7xq1WzG3bd0v0Y=';
      expect(header).toBe(
        `OAuth oauth_consumer_key="magento_ck_vec", oauth_nonce="fixednonce123456", ` +
          `oauth_signature_method="HMAC-SHA256", oauth_timestamp="1700000000", ` +
          `oauth_token="magento_at_vec", oauth_version="1.0", ` +
          `oauth_signature="${rfc5849PercentEncode(expectedSig)}"`
      );
    });

    it('matches Magento 2.4.9 Hmac::sign() SHA-256 vector for array indexes >= 10 (raw-key ksort)', () => {
      const header = buildOAuth1AuthorizationHeader({
        method: 'GET',
        url: 'https://store.example.com/rest/V1/orders',
        queryParams: {
          'searchCriteria[filter_groups][0][filters][0][field]': 'status',
          'searchCriteria[filter_groups][1][filters][0][field]': 'state',
          'searchCriteria[filter_groups][10][filters][0][field]': 'store_id',
        },
        credentials: vecCreds,
        timestamp: '1700000000',
        nonce: 'fixednonce123456',
      });

      // Independent constant from Magento 2.4.9 Hmac::sign() (ksort puts [10] before [1])
      expect(header).toContain(
        `oauth_signature="${rfc5849PercentEncode('/RXWYz4JrHFZihn5hOtglyOSdxMXRlue2czC95oO6kY=')}"`
      );
    });

    it('matches Magento 2.4.9 Hmac::sign() SHA-256 vector for duplicate keys (last value wins)', () => {
      const header = buildOAuth1AuthorizationHeader({
        method: 'GET',
        url: 'https://store.example.com/rest/V1/store/storeConfigs?storeCodes[]=a&storeCodes[]=b',
        credentials: vecCreds,
        timestamp: '1700000000',
        nonce: 'fixednonce123456',
      });

      // Independent constant from Magento 2.4.9 Hmac::sign() (associative array keeps "b")
      expect(header).toContain(
        `oauth_signature="${rfc5849PercentEncode('6lHFBe6i6z0jWZ5BxdEiSyEgsmX7hu0xjAkrjsfpxLY=')}"`
      );
    });

    it('matches Magento 2.4.9 Hmac::sign() SHA-256 vector for form-urlencoded POST body', () => {
      const header = buildOAuth1AuthorizationHeader({
        method: 'POST',
        url: 'https://store.example.com/rest/V1/custom',
        formBody: 'a=hello%20world&b=1',
        credentials: vecCreds,
        timestamp: '1700000000',
        nonce: 'fixednonce123456',
      });

      // Independent constant from Magento 2.4.9 Hmac::sign()
      expect(header).toContain(
        `oauth_signature="${rfc5849PercentEncode('R6hQeY1+GvYB2hR9MWxiCX6im0IF0PduG9ZRPa+chMw=')}"`
      );

      // Unanchored oauth_* body key (e.g. x_oauth_y) is excluded like Magento _isProtocolParameter
      const headerWithProto = buildOAuth1AuthorizationHeader({
        method: 'POST',
        url: 'https://store.example.com/rest/V1/custom',
        formBody: 'a=hello%20world&b=1&x_oauth_y=ignored',
        credentials: vecCreds,
        timestamp: '1700000000',
        nonce: 'fixednonce123456',
      });
      expect(headerWithProto).toBe(header);
    });

    it('matches Magento 2.4.9 query signing for raw + in simple/bracketed keys and dots in keys', () => {
      // Simple key with raw '+': parse_str decodes '+' to space
      const hSimplePlus = buildOAuth1AuthorizationHeader({
        method: 'GET',
        url: 'https://store.example.com/rest/V1/orders?b=x+y',
        credentials: vecCreds,
        timestamp: '1700000000',
        nonce: 'fixednonce123456',
      });
      expect(hSimplePlus).toContain(
        `oauth_signature="${rfc5849PercentEncode('lDEv/LX4v8O2iN9LQCxHEKwhWPf25wHkzJJRSgtlPdk=')}"`
      );

      // Bracketed key with raw '+': removeNestedArrays drops parse_str array, preserving literal '+'
      const hBracketPlus = buildOAuth1AuthorizationHeader({
        method: 'GET',
        url: 'https://store.example.com/rest/V1/orders?a[0]=x+y',
        credentials: vecCreds,
        timestamp: '1700000000',
        nonce: 'fixednonce123456',
      });
      expect(hBracketPlus).toContain(
        `oauth_signature="${rfc5849PercentEncode('+2z8NyESI8PCIoBRB48epELwHACZ8IFLQt0CVrUCjhU=')}"`
      );

      // Key containing '.': parse_str adds q_x alongside q.x
      const hDot = buildOAuth1AuthorizationHeader({
        method: 'GET',
        url: 'https://store.example.com/rest/V1/orders?q.x=1',
        credentials: vecCreds,
        timestamp: '1700000000',
        nonce: 'fixednonce123456',
      });
      expect(hDot).toContain(
        `oauth_signature="${rfc5849PercentEncode('vvU5y+ckTLPpM/pMYLPrLcUCmXnAa/io4Oo9clO84KY=')}"`
      );

      // Pinned Magento 2.4.9 reference vectors (Request::_processRequest() + Oauth::processNonRequiredParams() +
      // Hmac::sign() with vecCreds, ts=1700000000, nonce=fixednonce123456) for empty bracketed values,
      // extra/missing '=', Pass 1 /oauth_[a-z_-]+/ filter, and dotted form body:
      const hEmptyBracket = buildOAuth1AuthorizationHeader({
        method: 'GET',
        url: 'https://store.example.com/rest/V1/orders?a[0]=&x=1',
        credentials: vecCreds,
        timestamp: '1700000000',
        nonce: 'fixednonce123456',
      });
      expect(hEmptyBracket).toContain(
        `oauth_signature="${rfc5849PercentEncode('OzL8Vb/o5KTqvpryIsv4SDd9D019IyI11/tJq7UfnKU=')}"`
      );

      const hEmptySearchCriteria = buildOAuth1AuthorizationHeader({
        method: 'GET',
        url: 'https://store.example.com/rest/V1/orders?searchCriteria[filter_groups][0][filters][0][value]=&x=1',
        credentials: vecCreds,
        timestamp: '1700000000',
        nonce: 'fixednonce123456',
      });
      expect(hEmptySearchCriteria).toContain(
        `oauth_signature="${rfc5849PercentEncode('+AzqMFM/1zxlqm+vxXtCYgGq9v1d2ppXBT5meao7Db8=')}"`
      );

      const expectedX1Sig = `oauth_signature="${rfc5849PercentEncode('wtZcOYCl8EgFJEWk+lpTVabRF3ln3ZJjSpvAriu0Vfc=')}"`;
      for (const q of ['a[0]=b=&x=1', 'a[0]==&x=1', 'a[0]&x=1', 'a[0]=b=c&x=1']) {
        const h = buildOAuth1AuthorizationHeader({
          method: 'GET',
          url: `https://store.example.com/rest/V1/orders?${q}`,
          credentials: vecCreds,
          timestamp: '1700000000',
          nonce: 'fixednonce123456',
        });
        expect(h).toContain(expectedX1Sig);
      }

      const hBodyDot = buildOAuth1AuthorizationHeader({
        method: 'POST',
        url: 'https://store.example.com/rest/V1/custom',
        formBody: 'q.x=1',
        credentials: vecCreds,
        timestamp: '1700000000',
        nonce: 'fixednonce123456',
      });
      expect(hBodyDot).toContain(
        `oauth_signature="${rfc5849PercentEncode('thtRRCK/z/OluWHkYXD0zKshqJxjgf11nM4j3ZoH7IA=')}"`
      );

      // Pass 1 protocol-parameter filter (/oauth_[a-z_-]+/):
      const hOauthBracket = buildOAuth1AuthorizationHeader({
        method: 'GET',
        url: 'https://store.example.com/rest/V1/orders?oauth_a[0]=1&x=1',
        credentials: vecCreds,
        timestamp: '1700000000',
        nonce: 'fixednonce123456',
      });
      expect(hOauthBracket).toContain(expectedX1Sig);

      const hDotOauth = buildOAuth1AuthorizationHeader({
        method: 'GET',
        url: 'https://store.example.com/rest/V1/orders?x.oauth_y=1&x=1',
        credentials: vecCreds,
        timestamp: '1700000000',
        nonce: 'fixednonce123456',
      });
      expect(hDotOauth).toContain(
        `oauth_signature="${rfc5849PercentEncode('7F4WacF5DKMhFtyDhPNxtdzVRCvmNTmwCPtWYUq2wPg=')}"`
      );

      // Repeated plain/bracketed key vectors (qore#8668):
      // Magento's Hmac::buildRequestParams() merges parse_str($query) over Request::_processRequest(), then
      // removeNestedArrays() + isValidValue() drop any baseKey whose final parse_str() value is an array.
      // Of the 24 vectors below, 16 fail first on base 9d2ed2dc and 8 are regression guards that already
      // passed on 9d2ed2dc (bracketed-then-plain, plain->bracketed->plain, nested-then-plain, unclosed
      // bracket, empty bracket base, body bracketed-then-plain, repeated plain, body oauth_foo[b]=2).
      const bracketVectors: Array<{
        desc: string;
        method: string;
        path: string;
        body?: string;
        sig: string;
      }> = [
        {
          desc: 'plain then bracketed (?a=1&a[b]=2)',
          method: 'GET',
          path: '/rest/V1/orders?a=1&a[b]=2',
          sig: 'WxTPzDHzgv072s7t8x7uKJHKJHnPXWH0dufzjDHG0HU=',
        },
        {
          desc: 'plain then empty bracket (?a=1&a[]=2)',
          method: 'GET',
          path: '/rest/V1/orders?a=1&a[]=2',
          sig: 'tFzi8GovfXyu6oRoX4VvtUSfd6ekm65zrHRAZjr0mbo=',
        },
        {
          desc: 'plain then multiple bracketed (?a=1&a[b]=2&a[c]=3)',
          method: 'GET',
          path: '/rest/V1/orders?a=1&a[b]=2&a[c]=3',
          sig: 'nbwXOdJfbKeR2jYbQjEUkVfoKGd7v1ofBmDKbH+xG78=',
        },
        {
          desc: 'plain then searchCriteria bracketed',
          method: 'GET',
          path: '/rest/V1/orders?searchCriteria=1&searchCriteria[pageSize]=10',
          sig: 'g8nql0NzWKMW7SDjuJYhcH2EgbajYjvRvtVaLUhYIWs=',
        },
        {
          desc: 'bracketed then plain (?a[b]=2&a=1)',
          method: 'GET',
          path: '/rest/V1/orders?a[b]=2&a=1',
          sig: 'wf0sbRvKlEOvnbBpKY/GA6hsShashFoXgGokc8Rd+Ko=',
        },
        {
          desc: 'plain -> bracketed -> plain (?a=1&a[b]=2&a=3)',
          method: 'GET',
          path: '/rest/V1/orders?a=1&a[b]=2&a=3',
          sig: 'aUpe8jfPr0/TP/KAfDmBd3MnKYKZNF6k7Ul8Nsp2ME8=',
        },
        {
          desc: 'bracketed -> plain -> bracketed (?a[b]=2&a=1&a[c]=3)',
          method: 'GET',
          path: '/rest/V1/orders?a[b]=2&a=1&a[c]=3',
          sig: 'nbwXOdJfbKeR2jYbQjEUkVfoKGd7v1ofBmDKbH+xG78=',
        },
        {
          desc: 'plain then nested brackets (?a=1&a[b][c]=2)',
          method: 'GET',
          path: '/rest/V1/orders?a=1&a[b][c]=2',
          sig: '1OQhO1ztwusvM/rAPu9a/Gs/UjLWtlB2gZF7DJkAUV8=',
        },
        {
          desc: 'nested brackets then plain (?a[b][c]=2&a=1)',
          method: 'GET',
          path: '/rest/V1/orders?a[b][c]=2&a=1',
          sig: 'ZT3wl9Ba2362yXMoEewOlGXsIEmhGWsn9nQx+4aiV6s=',
        },
        {
          desc: 'plain then empty-value bracketed (?a=1&a[b]=)',
          method: 'GET',
          path: '/rest/V1/orders?a=1&a[b]=',
          sig: 'ZX8XUkvy0bo/Ay+U9qtLe8bL8o5/1vmoUQXcjgvpiuY=',
        },
        // Unclosed bracket (?a=1&a[b=2): Pass 1 rawurldecode keeps the raw "a[b" key; Pass 2 parse_str
        // treats an unclosed '[' as a literal character translated to '_', adding "a_b=2" without making
        // "a" an array (so "a=1", "a[b=2", and "a_b=2" are all signed).
        {
          desc: 'plain then unclosed bracket (?a=1&a[b=2)',
          method: 'GET',
          path: '/rest/V1/orders?a=1&a[b=2',
          sig: 'XAO9A0kf1CzB7GrbfDUU0y0bmbfg/rTozQmAIZEcrJQ=',
        },
        {
          desc: 'plain then bracketed with two "=" (?a=1&a[b]=2=3)',
          method: 'GET',
          path: '/rest/V1/orders?a=1&a[b]=2=3',
          sig: 'BRO3EfrrvHq2F/py0jqyitM7keN82TWQRzo0PmyOZgM=',
        },
        {
          desc: 'dotted plain then dotted bracketed (?a.b=1&a.b[c]=2)',
          method: 'GET',
          path: '/rest/V1/orders?a.b=1&a.b[c]=2',
          sig: 'ExeRRw/61CgEYzr1UNHeGOAPIYPVarMy9s9ushiIwXQ=',
        },
        {
          desc: 'underscore plain then dotted bracketed (?a_b=1&a.b[c]=2)',
          method: 'GET',
          path: '/rest/V1/orders?a_b=1&a.b[c]=2',
          sig: 'FacQwQJLUcQkwilLpA9doj1IsWu/7bHCL/8FPy2adTw=',
        },
        {
          desc: 'leading space before bracketed base (?a=1&%20a[b]=2)',
          method: 'GET',
          path: '/rest/V1/orders?a=1&%20a[b]=2',
          sig: 'e4TS66LBFzuKs2jHXQJrhy2XzmBWXm+UMmoW3XhH+E0=',
        },
        {
          desc: 'empty bracket base (?a=1&[b]=2)',
          method: 'GET',
          path: '/rest/V1/orders?a=1&[b]=2',
          sig: 'qSBp0B918OGEBKyCPPtvQymStIxUaOZ34bXXRUDJpeA=',
        },
        {
          desc: 'form body plain overwritten by query bracket (?a[b]=2, body a=1)',
          method: 'POST',
          path: '/rest/V1/custom?a[b]=2',
          body: 'a=1',
          sig: 'UQsLUv2MGY5Ws5RI8SbMN0F5FfWJjk9C+TWcTKY3+JY=',
        },
        // Regression guard derived from Hmac.php only: in real Magento 2.4.9, Request::prepareRequest()
        // throws TypeError (rawurlencode(array)) on form bodies whose final parse_str() value is an array
        // before reaching signature verification, so Magento rejects this request regardless of signature.
        {
          desc: 'form body plain then bracketed (Hmac.php guard; Magento rejects body array)',
          method: 'POST',
          path: '/rest/V1/custom',
          body: 'a=1&a[b]=2',
          sig: 'zNvVJCk47ysy0w54cTi62YqNLz3+kID92PwEhrSWe64=',
        },
        {
          desc: 'form body bracketed then plain (body a[b]=2&a=1)',
          method: 'POST',
          path: '/rest/V1/custom',
          body: 'a[b]=2&a=1',
          sig: 'epWxV2DUmZsitteC9aWYA5jB6NPP/JPbBn3T394dJsQ=',
        },
        {
          desc: 'repeated plain keys (?a=1&a=2)',
          method: 'GET',
          path: '/rest/V1/orders?a=1&a=2',
          sig: '2jalS6ea9ans4pn6GpLBNM53vfv26Fqb4WRa3j3rQu8=',
        },
        {
          desc: 'oauth_ protocol base plain then bracketed (?oauth_foo=1&oauth_foo[b]=2)',
          method: 'GET',
          path: '/rest/V1/orders?oauth_foo=1&oauth_foo[b]=2',
          sig: 'BRO3EfrrvHq2F/py0jqyitM7keN82TWQRzo0PmyOZgM=',
        },
        {
          desc: 'form body oauth_ protocol bracketed (body oauth_foo[b]=2)',
          method: 'POST',
          path: '/rest/V1/custom',
          body: 'oauth_foo[b]=2',
          sig: 'zNvVJCk47ysy0w54cTi62YqNLz3+kID92PwEhrSWe64=',
        },
        {
          desc: 'percent-encoded bracket (?a=1&a%5Bb%5D=2)',
          method: 'GET',
          path: '/rest/V1/orders?a=1&a%5Bb%5D=2',
          sig: 'WxTPzDHzgv072s7t8x7uKJHKJHnPXWH0dufzjDHG0HU=',
        },
        {
          desc: 'empty bracket base mixed with real bracketed key (?a=1&[b]=2&a[c]=3)',
          method: 'GET',
          path: '/rest/V1/orders?a=1&[b]=2&a[c]=3',
          sig: '1YAS0J9Iec9N8OgExL81Rmj9hLQj7Z8exW2Pad+TjOk=',
        },
      ];
      for (const v of bracketVectors) {
        const hdr = buildOAuth1AuthorizationHeader({
          method: v.method,
          url: `https://store.example.com${v.path}`,
          formBody: v.body,
          credentials: vecCreds,
          timestamp: '1700000000',
          nonce: 'fixednonce123456',
        });
        const expected = `oauth_signature="${rfc5849PercentEncode(v.sig)}"`;
        expect(`${v.desc}: ${hdr}`).toContain(expected);
      }
    });

    it('applies Magento query rules to exported queryParams (bracketed, dotted, and space keys)', () => {
      // Independent Magento 2.4.9 Hmac::sign() vectors for queryParams passed as a record
      const queryParamsVectors: Array<{
        desc: string;
        queryParams: Record<string, string>;
        sig: string;
      }> = [
        {
          desc: 'plain then bracketed ({ a, a[b] })',
          queryParams: { a: '1', 'a[b]': '2' },
          sig: 'WxTPzDHzgv072s7t8x7uKJHKJHnPXWH0dufzjDHG0HU=',
        },
        {
          desc: 'dotted key ({ a.b } adds parse_str a_b)',
          queryParams: { 'a.b': '1' },
          sig: 'LPsZ9R31G0klg3LH1L0lZTXqo9JrQ7wd3HNBmNQedQA=',
        },
        {
          desc: 'space key and + value ({ "x y", k: "v+w" })',
          queryParams: { 'x y': '1', k: 'v+w' },
          sig: 'lMfmVuB+8NkYu6vdFJXb9jkCKanqMv3ZaLaaKePQSmY=',
        },
        {
          desc: 'dotted plain then dotted bracketed ({ a.b, a.b[c] })',
          queryParams: { 'a.b': '1', 'a.b[c]': '2' },
          sig: 'ExeRRw/61CgEYzr1UNHeGOAPIYPVarMy9s9ushiIwXQ=',
        },
      ];
      for (const v of queryParamsVectors) {
        const hdr = buildOAuth1AuthorizationHeader({
          method: 'GET',
          url: 'https://store.example.com/rest/V1/orders',
          queryParams: v.queryParams,
          credentials: vecCreds,
          timestamp: '1700000000',
          nonce: 'fixednonce123456',
        });
        const expected = `oauth_signature="${rfc5849PercentEncode(v.sig)}"`;
        expect(`${v.desc}: ${hdr}`).toContain(expected);
      }
    });

    it('matches Magento 2.4.9 NUL-byte key truncation and raw-byte sort order (qore#8677)', () => {
      // NUL-byte (%00) key & raw-vs-encoded sort-order vectors pinned against Magento 2.4.9 (qore#8677):
      // PHP parse_str() treats the decoded key as a C-string and truncates at the first NUL byte before
      // bracket/normalization checks, while Pass 1 rawurldecode() preserves NUL bytes verbatim.
      // Of the 19 vectors below, 17 fail first on base b6d8871a4b (TS translated \0 -> _ instead of
      // truncating) and 2 are regression guards (query NUL value and body oauth_foo%00bar=1).
      const nulVectors: Array<{
        desc: string;
        method: string;
        path: string;
        body?: string;
        sig: string;
      }> = [
        {
          desc: 'query NUL in middle (?a%00x=1)',
          method: 'GET',
          path: '/rest/V1/orders?a%00x=1',
          sig: 'vd1Hi+EP+6un60ZhDa6SI9YnE0nrnNDHSYhBW5xHB1s=',
        },
        {
          desc: 'query leading NUL (?%00a=1)',
          method: 'GET',
          path: '/rest/V1/orders?%00a=1',
          sig: 'zNKc/L/JYaKbzUATh7TMI2alzUiTH/1AaWl2gWMFKMA=',
        },
        {
          desc: 'query trailing NUL (?a%00=1)',
          method: 'GET',
          path: '/rest/V1/orders?a%00=1',
          sig: 'StjlaSa6OvGk9n2ZCYaSZ74DljL0A+uVmDdZkk32bdU=',
        },
        {
          desc: 'query NUL-only key (?%00=1)',
          method: 'GET',
          path: '/rest/V1/orders?%00=1',
          sig: 'MgPGVpxZbwnf9Wk46dr6BF7b9RHlg2m6nfq2EK7i9LM=',
        },
        {
          desc: 'query NUL plain and bracket (?a%00x=1&a%00x[b]=2)',
          method: 'GET',
          path: '/rest/V1/orders?a%00x=1&a%00x[b]=2',
          sig: 'A3KfiVIg+qsI6s1x8pI8NTXMxmpbTDBr/cFmYdB7aUY=',
        },
        {
          desc: 'query plain and NUL bracket (?a=1&a%00x[b]=2)',
          method: 'GET',
          path: '/rest/V1/orders?a=1&a%00x[b]=2',
          sig: 'NUhUB22DQmg2ghzBoWteo565fZ7cMUp535UDCfqAPGU=',
        },
        {
          desc: 'query NUL inside bracket key (?a[b%00c]=2)',
          method: 'GET',
          path: '/rest/V1/orders?a[b%00c]=2',
          sig: 'VAGhET2izjvx/WWdqAehcEF7xB6El+zcZ0j73V7+8PU=',
        },
        {
          desc: 'query plain and NUL same prefix (?a=1&a%00x=2)',
          method: 'GET',
          path: '/rest/V1/orders?a=1&a%00x=2',
          sig: 'Ty1xQMiYmVpaUCQ7D+g0G5F3sEU9KSh0vO1gMIQYPO0=',
        },
        {
          desc: 'query NUL in value (?a=1%002; regression guard)',
          method: 'GET',
          path: '/rest/V1/orders?a=1%002',
          sig: '7ltde6ETgcxxMaTiyemKObCGmhbe0xE1+9feqrFw9y4=',
        },
        {
          desc: 'body NUL in middle (body a%00x=1)',
          method: 'POST',
          path: '/rest/V1/custom',
          body: 'a%00x=1',
          sig: 'epWxV2DUmZsitteC9aWYA5jB6NPP/JPbBn3T394dJsQ=',
        },
        {
          desc: 'body leading NUL (body %00a=1)',
          method: 'POST',
          path: '/rest/V1/custom',
          body: '%00a=1',
          sig: 'zNvVJCk47ysy0w54cTi62YqNLz3+kID92PwEhrSWe64=',
        },
        {
          desc: 'body plain and NUL same prefix (body a=1&a%00x=2)',
          method: 'POST',
          path: '/rest/V1/custom',
          body: 'a=1&a%00x=2',
          sig: 'KkDWNlW3oQ541fWLeKoijUVJJNy0x21fsB2SiSJrdLs=',
        },
        {
          desc: 'body NUL before bracket (body a%00x[b]=2)',
          method: 'POST',
          path: '/rest/V1/custom',
          body: 'a%00x[b]=2',
          sig: 'KkDWNlW3oQ541fWLeKoijUVJJNy0x21fsB2SiSJrdLs=',
        },
        {
          desc: 'query NUL key alongside normal key (?a%00x=1&y=2)',
          method: 'GET',
          path: '/rest/V1/orders?a%00x=1&y=2',
          sig: '7V3B2xqnlDgxsj+KNiMWDmlpIM6P9+gJRJzk+7Creys=',
        },
        // Raw decoded byte order vs percent-encoded order:
        // raw: a < a\0 < a' ' < a! < a% < a- < a_ < a~ < aé (0xC3 0xA9)
        {
          desc: 'raw vs percent-encoded sort order (NUL, space, !, %, -, ~, UTF-8)',
          method: 'GET',
          path: '/rest/V1/orders?a~=1&a-=2&a%C3%A9=3&a%25=4&a%21=5&a%20=6&a%00=7',
          sig: '1R7nr+GOPtB7nWQn3WUtzzoM4nTRWqbAxX4A/imckVE=',
        },
        {
          desc: 'query oauth_ prefix with NUL in middle (?oauth_foo%00bar=1&x=1)',
          method: 'GET',
          path: '/rest/V1/orders?oauth_foo%00bar=1&x=1',
          sig: 'VApQoCHt32qmXof4AbthNRqasKxNynULlf2GHm0d0qE=',
        },
        {
          desc: 'query oauth_ prefix with NUL right after underscore (?oauth_%00foo=1&x=1)',
          method: 'GET',
          path: '/rest/V1/orders?oauth_%00foo=1&x=1',
          sig: 'XgbmrqvNZhtLWTQDmlg4Bn0SwQxycqQTR7v5nrt+0FE=',
        },
        {
          desc: 'body oauth_ prefix with NUL in middle (body oauth_foo%00bar=1&x=1; regression guard)',
          method: 'POST',
          path: '/rest/V1/custom',
          body: 'oauth_foo%00bar=1&x=1',
          sig: 'yaBofgR0Y2d6mcfzs08l+Z4uqipB4ZeCIQPp4736diI=',
        },
        {
          desc: 'body oauth_ prefix with NUL right after underscore (body oauth_%00foo=1&x=1)',
          method: 'POST',
          path: '/rest/V1/custom',
          body: 'oauth_%00foo=1&x=1',
          sig: '1UyEFK3+mPRZllWBEGYAfpGFWwpEwdBYHrfZPu1SWyE=',
        },
      ];
      for (const v of nulVectors) {
        const hdr = buildOAuth1AuthorizationHeader({
          method: v.method,
          url: `https://store.example.com${v.path}`,
          formBody: v.body,
          credentials: vecCreds,
          timestamp: '1700000000',
          nonce: 'fixednonce123456',
        });
        const expected = `oauth_signature="${rfc5849PercentEncode(v.sig)}"`;
        expect(`${v.desc}: ${hdr}`).toContain(expected);
      }
    });
  });

  describe('PHP 8 ksort() order of the signed parameters (qore#8681)', () => {
    // The expected results follow from the PHP 8.4 sources (is_numeric_string_ex() and zendi_smart_strcmp() in
    // Zend/zend_operators.c, php_array_key_compare_unstable_i() in ext/standard/array.c, zend_sort() in
    // Zend/zend_sort.c): two numeric strings compare as numbers, any other pair by bytes.
    const cmp = (a: string, b: string): number =>
      phpSmartStrcmp(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));

    it('compares numeric strings as numbers', () => {
      const cases: Array<[string, string, number]> = [
        // [a, b, sign of the PHP comparison]
        ['10', '9', 1],
        ['1e1', '9', 1],
        ['1E1', '9', 1],
        ['1e+1', '9', 1],
        ['1e-1', '0.2', -1],
        ['010', '9', 1],
        ['0010.5', '9', 1],
        ['.5', '0.4', 1],
        ['-1', '-0.5', -1],
        ['+2', '10', -1],
        [' 5', '10', -1],
        ['\t5', '10', -1],
        ['\n\r\v\f5', '10', -1],
        ['5 ', '10', -1],
        ['5\t\n', '10', -1],
        ['9.0', '1e1', -1],
        ['1e1', '10', 0],
        ['10.0', '010', 0],
        // 20 digits overflow a long: both are doubles
        ['99999999999999999999', '1e30', -1],
        // 20 digits against a long: the overflow's sign decides
        ['99999999999999999999', '5', 1],
        ['-99999999999999999999', '5', -1],
        ['-99999999999999999999', '-5', -1],
        // both overflow to the same side: equal as numbers, so compared as bytes
        ['-99999999999999999999', '-99999999999999999998', 1],
        // the sign of an overflow is the first byte after the leading whitespace (20 and 19 digits)
        [' -99999999999999999999', '5', -1],
        ['\t-99999999999999999999', '-5', -1],
        [' 99999999999999999999', '5', 1],
        [' -9223372036854775809', '5', -1],
        [' -9223372036854775809', '-5', -1],
        ['\n-9223372036854775809', '-9223372036854775808', -1],
        [' 9223372036854775808', '5', 1],
        // 19 digits equal to -LONG_MIN: a long only if the first byte after the whitespace is "-"
        [' -9223372036854775808', '-9223372036854775808', 0],
        ['\t-9223372036854775808', '-9223372036854775809', 1],
        // the largest long against a double
        ['9223372036854775807', '9.3e18', -1],
        // 19 digits from -LONG_MIN up are doubles that overflowed: above every long
        ['9223372036854775808', '9223372036854775807', 1],
        ['-9223372036854775809', '-9223372036854775808', -1],
        ['-9223372036854775808', '-9223372036854775807', -1],
        // -LONG_MIN with a leading zero is the same overflowed double: equal as numbers, so compared as bytes
        ['9223372036854775808', '09223372036854775808', 1],
        ['9223372036854775807', '09223372036854775807', 0],
        ['-9223372036854775808', '-09223372036854775808', 0],
        // both are INF (or -INF): equal as numbers, so compared as bytes
        ['1e400', '1e999', -1],
        ['-1e400', '-1e999', -1],
        ['1e400', '1e400', 0],
        // each whitespace byte of PHP before and after a number: the key is a number only because the byte is
        // whitespace (as bytes, "\x0b10" < "9" and "10\x0b" < "9")
        [' 10', '9', 1],
        ['\t10', '9', 1],
        ['\n10', '9', 1],
        ['\r10', '9', 1],
        ['\v10', '9', 1],
        ['\f10', '9', 1],
        ['10 ', '9', 1],
        ['10\t', '9', 1],
        ['10\n', '9', 1],
        ['10\r', '9', 1],
        ['10\v', '9', 1],
        ['10\f', '9', 1],
      ];
      for (const [a, b, expected] of cases) {
        expect(`${JSON.stringify(a)} <=> ${JSON.stringify(b)}: ${cmp(a, b)}`).toBe(
          `${JSON.stringify(a)} <=> ${JSON.stringify(b)}: ${expected}`
        );
        expect(`${JSON.stringify(b)} <=> ${JSON.stringify(a)}: ${cmp(b, a)}`).toBe(
          `${JSON.stringify(b)} <=> ${JSON.stringify(a)}: ${-expected || 0}`
        );
      }
    });

    it('compares other strings by their UTF-8 bytes', () => {
      const cases: Array<[string, string, number]> = [
        // not numeric: compared as bytes, so not as numbers
        ['5a', '10', 1],
        ['1e', '9', -1],
        ['1e+', '9', -1],
        ['1.2.3', '9', -1],
        ['0x1A', '9', -1],
        ['', '0', -1],
        ['a', '10', 1],
        ['10', '9a', -1],
        // a NUL byte, or whitespace inside the number, ends the number
        ['1\u00002', '9', -1],
        ['1 2', '9', -1],
        // both overflow the same way and are equal as doubles: compared as strings
        ['99999999999999999999', '099999999999999999999', 1],
        // UTF-8 byte order, not UTF-16 code unit order: U+1F600 (F0 9F 98 80) > U+FF01 (EF BC 81)
        ['\u{1F600}', '！', 1],
        ['a\u{1F600}', 'a！', 1],
        // a prefix is less
        ['ab', 'abc', -1],
      ];
      for (const [a, b, expected] of cases) {
        expect(`${JSON.stringify(a)} <=> ${JSON.stringify(b)}: ${cmp(a, b)}`).toBe(
          `${JSON.stringify(a)} <=> ${JSON.stringify(b)}: ${expected}`
        );
        expect(`${JSON.stringify(b)} <=> ${JSON.stringify(a)}: ${cmp(b, a)}`).toBe(
          `${JSON.stringify(b)} <=> ${JSON.stringify(a)}: ${-expected || 0}`
        );
      }
    });

    // The results of PHP 8.4.28, the PHP of the Magento 2.4.9 test instance (<=> of two strings and ksort() of an
    // array with these keys); the same vectors are in test/magento-auth.qtest
    it('matches PHP 8.4.28 comparisons and ksort() orders', () => {
      const cmps: Array<[string, string, number]> = [
        ['1e400', '1e999', -1],
        ['-1e400', '-1e999', -1],
        ['\v10', '9', 1],
        ['10\v', '9', 1],
        ['9223372036854775808', '09223372036854775808', 1],
        ['09223372036854775808', '9223372036854775808', -1],
        ['9223372036854775807', '09223372036854775807', 0],
        ['\x0010', '9', -1],
        ['-99999999999999999999', '5', -1],
        ['5', '-99999999999999999999', 1],
        ['-99999999999999999999', '-5', -1],
        ['-5', '-99999999999999999999', 1],
        ['99999999999999999999', '5', 1],
        ['-99999999999999999999', '-99999999999999999998', 1],
        [' -99999999999999999999', '5', -1],
        ['5', ' -99999999999999999999', 1],
        ['\t-99999999999999999999', '-5', -1],
        ['-5', '\t-99999999999999999999', 1],
        [' -9223372036854775809', '5', -1],
        ['5', ' -9223372036854775809', 1],
        [' -9223372036854775809', '-5', -1],
        ['-5', ' -9223372036854775809', 1],
        ['\n-9223372036854775809', '-9223372036854775808', -1],
        ['-9223372036854775808', '\n-9223372036854775809', 1],
        [' 99999999999999999999', '5', 1],
        [' 9223372036854775808', '5', 1],
        [' -9223372036854775808', '-9223372036854775808', 0],
        ['-9223372036854775808', ' -9223372036854775808', 0],
        ['\t-9223372036854775808', '-9223372036854775809', 1],
        ['-9223372036854775809', '\t-9223372036854775808', -1],
      ];
      for (const [a, b, expected] of cmps) {
        expect(`${JSON.stringify(a)} <=> ${JSON.stringify(b)}: ${cmp(a, b)}`).toBe(
          `${JSON.stringify(a)} <=> ${JSON.stringify(b)}: ${expected}`
        );
      }
      const sorts: Array<[string[], string[]]> = [
        [['1e999', '9', '1e400', 'a', '-1e400'], ['-1e400', '9', '1e400', '1e999', 'a']],
        [['\v10', '9', '\f10', 'a', ' 10'], ['9', '\v10', '\f10', ' 10', 'a']],
        [
          ['9223372036854775808', '09223372036854775808', '1e30', 'a'],
          ['09223372036854775808', '9223372036854775808', '1e30', 'a'],
        ],
        [
          ['9', '1e1', 'a', '010', ' 5', '5a', '9.0', '1e400'],
          [' 5', '9', '9.0', '1e1', '010', '1e400', '5a', 'a'],
        ],
        [
          ['5', '-99999999999999999999', '-5', '99999999999999999999', 'a'],
          ['-99999999999999999999', '-5', '5', '99999999999999999999', 'a'],
        ],
        // keys that PHP keeps as strings
        [
          [' 5', ' -99999999999999999999', '-5.0', '\t-9223372036854775809', 'a', ' 99999999999999999999'],
          [' -99999999999999999999', '\t-9223372036854775809', '-5.0', ' 5', ' 99999999999999999999', 'a'],
        ],
      ];
      for (const [keys, expected] of sorts) {
        expect(phpKsortKeys(keys)).toEqual(expected);
      }
    });

    it('sorts keys as ksort() does, keeping the order of equal keys', () => {
      expect(phpKsortKeys(['9', '1e1', 'a', '010', ' 5'])).toEqual([' 5', '9', '1e1', '010', 'a']);
      // equal numbers keep their order (PHP 8 sorts are stable)
      expect(phpKsortKeys(['10.0', '1e1', '010', '9'])).toEqual(['9', '10.0', '1e1', '010']);
      expect(phpKsortKeys(['010', '10.0', '1e1', '9'])).toEqual(['9', '010', '10.0', '1e1']);
      expect(phpKsortKeys(['\u{1F600}', '！', 'z'])).toEqual(['z', '！', '\u{1F600}']);
      expect(phpKsortKeys([])).toEqual([]);
      expect(phpKsortKeys(['x'])).toEqual(['x']);
    });

    it('sorts keys whose comparison is not transitive as zend_sort() does', () => {
      // "1e1" < "5a" < "9.0" (bytes) but "9.0" < "1e1" (numbers): a cycle, and the order depends on the algorithm.
      // zend_sort_3(): every rotation of the cycle is left as it is, and the reversed cycle is rotated
      expect(phpKsortKeys(['5a', '9.0', '1e1'])).toEqual(['5a', '9.0', '1e1']);
      expect(phpKsortKeys(['1e1', '5a', '9.0'])).toEqual(['1e1', '5a', '9.0']);
      expect(phpKsortKeys(['9.0', '1e1', '5a'])).toEqual(['9.0', '1e1', '5a']);
      expect(phpKsortKeys(['9.0', '5a', '1e1'])).toEqual(['1e1', '5a', '9.0']);
      // zend_sort_4(): "x" sorts after all three
      expect(phpKsortKeys(['9.0', '5a', '1e1', 'x'])).toEqual(['1e1', '5a', '9.0', 'x']);
      // zend_sort_4(): "0" moves below "1e1" and "9.0" (numbers), then below "5a" (bytes)
      expect(phpKsortKeys(['5a', '9.0', '1e1', '0'])).toEqual(['0', '5a', '9.0', '1e1']);
    });

    it('sorts more than 16 keys as zend_sort() does', () => {
      // transitive keys: any correct sort gives this order
      const keys = Array.from({ length: 40 }, (_, i) => `${(i * 7) % 40}.5`);
      const expected = Array.from({ length: 40 }, (_, i) => `${i}.5`);
      expect(phpKsortKeys(keys)).toEqual(expected);
      const words = Array.from(
        { length: 30 },
        (_, i) => `k${String.fromCharCode(97 + ((i * 11) % 26))}${i}`
      );
      expect(phpKsortKeys(words)).toEqual(
        [...words].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
      );
    });

    it('sorts generated keys in the order that the Qore signer gives (test/magento-auth.qtest)', () => {
      // xorshift32 keys of numeric and other forms; the same generator in test/magento-auth.qtest checks that the
      // Qore port sorts them the same way, through every path of zend_sort() (insertion sort, quick sort, and the
      // median of 5 from 1024 keys)
      let state = 2463534242;
      const next = (): number => {
        state = (state ^ (state << 13)) >>> 0;
        state = (state ^ (state >>> 17)) >>> 0;
        state = (state ^ (state << 5)) >>> 0;
        return state;
      };
      const makeKey = (): string => {
        const form = next() % 12;
        const n = next() % 1000;
        switch (form) {
          case 0:
            return `${n}`;
          case 1:
            return `0${n}`;
          case 2:
            return `${n}.${next() % 10}`;
          case 3:
            return `${n % 10}e${next() % 3}`;
          case 4:
            return ` ${n}`;
          case 5:
            return `${n} `;
          case 6:
            return `-${n}`;
          case 7:
            return `${n}a`;
          case 8:
            return `k${n}`;
          case 9:
            return `\u{1F600}${n}`;
          case 10:
            return `\uFF01${n}`;
          default:
            return `${n}e`;
        }
      };
      let out = '';
      for (const size of [3, 4, 5, 6, 10, 16, 17, 40, 200, 1100]) {
        const keys = new Set<string>();
        while (keys.size < size) {
          keys.add(makeKey());
        }
        out += `${phpKsortKeys(Array.from(keys)).join('\n')}\n\n`;
      }
      expect(crypto.createHash('sha256').update(out, 'utf8').digest('hex')).toBe(
        '8b12f265ef4b5a606b329e1779a602829b52eff8705b8c73dc183d00a72bcd2e'
      );
    });

    it('signs numeric-string keys in ksort() order', () => {
      // "9.5" < "1e1" < "10.5" as numbers, but "10.5" < "1e1" < "9.5" as bytes
      const base = buildOAuth1SignatureBaseString(
        'GET',
        'https://store.example.com/rest/V1/orders',
        [
          ['oauth_consumer_key', 'ck'],
          ['1e1', 'b'],
          ['10.5', 'c'],
          ['9.5', 'a'],
        ]
      );
      expect(base).toBe(
        'GET&https%3A%2F%2Fstore.example.com%2Frest%2FV1%2Forders&' +
          '9.5%3Da%261e1%3Db%2610.5%3Dc%26oauth_consumer_key%3Dck'
      );
    });

    it('sorts with oauth_signature in place and signs without it', () => {
      // with the cycle "9.0" < "1e1" < "5a" < "9.0", the comparisons that zend_sort_4() makes with oauth_signature
      // change the order: without it, zend_sort_3() of "9.0", "5a", "1e1" gives "1e1", "5a", "9.0"
      const base = buildOAuth1SignatureBaseString('GET', 'https://h/p', [
        ['9.0', '1'],
        ['5a', '2'],
        ['oauth_signature', 'ignored'],
        ['1e1', '3'],
      ]);
      expect(base).toBe('GET&https%3A%2F%2Fh%2Fp&5a%3D2%269.0%3D1%261e1%3D3');
      expect(
        buildOAuth1SignatureBaseString('GET', 'https://h/p', [
          ['9.0', '1'],
          ['5a', '2'],
          ['1e1', '3'],
        ])
      ).toBe('GET&https%3A%2F%2Fh%2Fp&1e1%3D3%265a%3D2%269.0%3D1');
    });

    it('signs a request with the header oauth_signature taking part in the sort', () => {
      // Magento's array: the header's OAuth parameters with oauth_signature last, then the query (no "." in the keys:
      // parse_str() would add a "9_0"); "9e0" < "1e1" < "5a" < "9e0" is a cycle, and zend_insert_sort() of these 10
      // keys gives "1e1", "5a", "9e0" (without oauth_signature it would give "5a", "9e0", "1e1")
      const creds = {
        consumerKey: 'ck',
        consumerSecret: 'cs',
        accessToken: 'at',
        accessTokenSecret: 'ats',
      };
      const hdr = buildOAuth1AuthorizationHeader({
        method: 'GET',
        url: 'https://h/p?9e0=1&5a=2&1e1=3',
        credentials: creds,
        timestamp: '1700000000',
        nonce: 'n',
      });
      const base =
        'GET&https%3A%2F%2Fh%2Fp&' +
        rfc5849PercentEncode(
          '1e1=3&5a=2&9e0=1&oauth_consumer_key=ck&oauth_nonce=n&oauth_signature_method=HMAC-SHA256&' +
            'oauth_timestamp=1700000000&oauth_token=at&oauth_version=1.0'
        );
      const sig = computeOAuth1Signature(base, 'cs', 'ats');
      expect(hdr).toContain(`oauth_signature="${rfc5849PercentEncode(sig)}"`);
    });

    it('rejects unsupported signature_method instead of signing with SHA-256 (qore#8738)', () => {
      for (const badMethod of ['PLAINTEXT', 'RSA-SHA1', 'MD5', 'hmac-sha256']) {
        expect(() =>
          computeOAuth1Signature('GET&https%3A%2F%2Fh%2Fp&a%3D1', 'cs', 'ats', badMethod as any)
        ).toThrow(/Unsupported OAuth 1\.0a signature_method/);
      }
      const longMethod = 'X'.repeat(64) + 'TAIL_OMITTED';
      let longErr = '';
      try {
        computeOAuth1Signature('GET&https%3A%2F%2Fh%2Fp&a%3D1', 'cs', 'ats', longMethod as any);
      } catch (e: any) {
        longErr = String(e.message ?? e);
      }
      expect(longErr).toContain('X'.repeat(64) + '...');
      expect(longErr).not.toContain('TAIL_OMITTED');

      const sigDefault = computeOAuth1Signature('GET&https%3A%2F%2Fh%2Fp&a%3D1', 'cs', 'ats');
      const sigEmpty = computeOAuth1Signature('GET&https%3A%2F%2Fh%2Fp&a%3D1', 'cs', 'ats', '' as any);
      const sigSha1 = computeOAuth1Signature('GET&https%3A%2F%2Fh%2Fp&a%3D1', 'cs', 'ats', 'HMAC-SHA1');
      const sigSha256 = computeOAuth1Signature('GET&https%3A%2F%2Fh%2Fp&a%3D1', 'cs', 'ats', 'HMAC-SHA256');
      expect(sigEmpty).toEqual(sigDefault);
      expect(sigSha1).not.toEqual(sigSha256);
    });
  });

  describe('error mapping', () => {
    it('maps Magento 2FA refusal only in admin_password mode', () => {
      const msg = 'You need to configure Two-Factor Authorization in order to perform this action.';
      expect(isMagento2FAError(msg)).toBe(true);

      const errPwd = formatMagentoAuthError(
        { response: { status: 401, data: { message: msg } } },
        'admin_password'
      );
      expect(errPwd.message).toMatch(/Two-Factor Authentication \(2FA\)/);
      expect(errPwd.message).toMatch(/access_token/);
      expect(errPwd.message).toMatch(/OAuth 1\.0a/);

      // In integration_token mode, a data error mentioning 2FA must NOT claim password login was refused
      const errTok = formatMagentoAuthError(
        { response: { status: 400, data: { message: msg } } },
        'integration_token'
      );
      expect(errTok.message).not.toMatch(/refused admin username\/password login/);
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
