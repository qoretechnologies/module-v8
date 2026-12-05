// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import crypto from 'crypto';
import { TCustomConnOptions } from '@qoretechnologies/ts-toolkit';
import { ConnectionOptionError } from '../../../global/helpers/connection-option-error';

export const MAGENTO_CONN_OPTIONS = {
  access_token: {
    display_name: 'Integration access token',
    short_desc: 'Magento integration access token (recommended)',
    desc:
      'An integration access token created in Magento under Admin > System > Integrations. ' +
      'Works with admin two-factor authentication (2FA) enabled. On Magento 2.4.4+, standalone ' +
      'bearer tokens require "Allow OAuth Access Tokens to be used as standalone Bearer tokens" ' +
      '(oauth/consumer/enable_integration_as_bearer = 1); alternatively, also provide the OAuth 1.0a ' +
      'consumer key, consumer secret, and access token secret.',
    type: 'string',
    sensitive: true,
  },
  consumer_key: {
    display_name: 'OAuth 1.0a consumer key',
    short_desc: 'OAuth 1.0a consumer key from the Magento integration',
    desc:
      'The Consumer Key from Admin > System > Integrations. Provide together with consumer_secret, ' +
      'access_token, and access_token_secret to authenticate with OAuth 1.0a (HMAC-SHA256), which ' +
      'works with admin 2FA enabled and without enabling standalone bearer tokens.',
    type: 'string',
    sensitive: true,
  },
  consumer_secret: {
    display_name: 'OAuth 1.0a consumer secret',
    short_desc: 'OAuth 1.0a consumer secret from the Magento integration',
    desc:
      'The Consumer Secret from Admin > System > Integrations. Used with consumer_key, ' +
      'access_token, and access_token_secret for OAuth 1.0a request signing.',
    type: 'string',
    sensitive: true,
  },
  access_token_secret: {
    display_name: 'OAuth 1.0a access token secret',
    short_desc: 'OAuth 1.0a access token secret from the Magento integration',
    desc:
      'The Access Token Secret from Admin > System > Integrations. Used with consumer_key, ' +
      'consumer_secret, and access_token for OAuth 1.0a request signing.',
    type: 'string',
    sensitive: true,
  },
  username: {
    display_name: 'Admin username',
    short_desc: 'Magento admin username (only for stores with admin 2FA disabled)',
    desc:
      'The Magento admin username, used with password to request a short-lived admin token via ' +
      'POST /rest/V1/integration/admin/token. Magento 2.4 enables admin 2FA by default, which ' +
      'refuses this endpoint; use an integration access token or OAuth 1.0a instead when 2FA is enabled.',
    type: 'string',
  },
  password: {
    display_name: 'Admin password',
    short_desc: 'Magento admin password (only for stores with admin 2FA disabled)',
    desc:
      'The Magento admin password, used with username when admin two-factor authentication (2FA) ' +
      'is disabled on the store.',
    type: 'string',
    sensitive: true,
  },
} satisfies TCustomConnOptions;

export type TMagentoAuthMode = 'integration_token' | 'oauth1' | 'admin_password';
export type TOAuth1SignatureMethod = 'HMAC-SHA256' | 'HMAC-SHA1';

export type TMagentoOAuth1Credentials = {
  consumerKey: string;
  consumerSecret: string;
  accessToken: string;
  accessTokenSecret: string;
  signatureMethod?: TOAuth1SignatureMethod;
};

export type TMagentoAuthConfig =
  | {
      mode: 'integration_token';
      accessToken: string;
    }
  | {
      mode: 'oauth1';
      oauth1: TMagentoOAuth1Credentials;
    }
  | {
      mode: 'admin_password';
      username: string;
      password: string;
    };

export type TMagentoRequestAuth =
  | {
      mode: 'integration_token';
      token: string;
    }
  | {
      mode: 'oauth1';
      oauth1: TMagentoOAuth1Credentials;
    }
  | {
      mode: 'admin_password';
      token: string;
    };

export type TMagentoConnOptsInput = {
  url?: string;
  token?: string;
  access_token?: string;
  consumer_key?: string;
  consumer_secret?: string;
  access_token_secret?: string;
  oauth1_consumer_key?: string;
  oauth1_consumer_secret?: string;
  oauth1_access_token?: string;
  oauth1_access_token_secret?: string;
  oauth1_signature_method?: TOAuth1SignatureMethod;
  username?: string;
  password?: string;
};

export type TMagentoRestConnectionOptions = {
  url?: string;
  token?: string;
  token_type?: string;
  oauth1_consumer_key?: string;
  oauth1_consumer_secret?: string;
  oauth1_access_token?: string;
  oauth1_access_token_secret?: string;
  oauth1_signature_method?: TOAuth1SignatureMethod;
  username?: string;
  password?: string;
  custom_token_auth?: string;
  custom_token_location?: string;
  custom_token_method?: string;
  custom_token_path?: string;
  oauth2_token_expiry_hint?: number;
};

const nonEmpty = (val?: string): string | undefined => {
  if (typeof val !== 'string') {
    return undefined;
  }
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

/**
 * RFC 5849 Section 3.6 percent-encoding: encodes all characters except
 * ALPHA / DIGIT / "-" / "." / "_" / "~" using uppercase hex.
 */
export const rfc5849PercentEncode = (value: string): string =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );

/**
 * Normalizes the base URL per RFC 5849 Section 3.4.1.2 (lowercase scheme and host,
 * omits default ports 80 for http and 443 for https, strips query and fragment).
 */
export const normalizeOAuth1BaseUrl = (rawUrl: string): { baseUrl: string; queryParams: [string, string][] } => {
  const parsed = new URL(rawUrl);
  const scheme = parsed.protocol.slice(0, -1).toLowerCase();
  const host = parsed.hostname.toLowerCase();
  const isDefaultPort =
    !parsed.port ||
    (scheme === 'http' && parsed.port === '80') ||
    (scheme === 'https' && parsed.port === '443');
  const authority = isDefaultPort ? host : `${host}:${parsed.port}`;
  const pathname = parsed.pathname || '/';
  const queryParams: [string, string][] = [];
  parsed.searchParams.forEach((value, key) => {
    queryParams.push([key, value]);
  });
  return {
    baseUrl: `${scheme}://${authority}${pathname}`,
    queryParams,
  };
};

/**
 * Builds the RFC 5849 Section 3.4.1 signature base string.
 */
export const buildOAuth1SignatureBaseString = (
  method: string,
  baseUrl: string,
  params: [string, string][]
): string => {
  const encodedPairs = params
    .map(([k, v]): [string, string] => [rfc5849PercentEncode(k), rfc5849PercentEncode(v)])
    .sort(([k1, v1], [k2, v2]) => {
      if (k1 < k2) return -1;
      if (k1 > k2) return 1;
      if (v1 < v2) return -1;
      if (v1 > v2) return 1;
      return 0;
    });

  const normalizedParams = encodedPairs.map(([k, v]) => `${k}=${v}`).join('&');
  return [
    method.toUpperCase(),
    rfc5849PercentEncode(baseUrl),
    rfc5849PercentEncode(normalizedParams),
  ].join('&');
};

/**
 * Computes the OAuth 1.0a HMAC signature (HMAC-SHA256 by default for Magento 2.4+,
 * or HMAC-SHA1 for RFC 5849 compatibility).
 */
export const computeOAuth1Signature = (
  baseString: string,
  consumerSecret: string,
  tokenSecret: string,
  signatureMethod: TOAuth1SignatureMethod = 'HMAC-SHA256'
): string => {
  const algorithm = signatureMethod === 'HMAC-SHA1' ? 'sha1' : 'sha256';
  const signingKey = `${rfc5849PercentEncode(consumerSecret)}&${rfc5849PercentEncode(tokenSecret)}`;
  return crypto.createHmac(algorithm, signingKey).update(baseString, 'utf8').digest('base64');
};

export type TBuildOAuth1HeaderOptions = {
  method: string;
  url: string;
  queryParams?: Record<string, string>;
  credentials: TMagentoOAuth1Credentials;
  timestamp?: string;
  nonce?: string;
};

/**
 * Builds an RFC 5849 OAuth 1.0a Authorization header value.
 */
export const buildOAuth1AuthorizationHeader = (options: TBuildOAuth1HeaderOptions): string => {
  const {
    method,
    url,
    queryParams,
    credentials,
    timestamp = Math.floor(Date.now() / 1000).toString(),
    nonce = crypto.randomBytes(16).toString('hex'),
  } = options;

  const signatureMethod: TOAuth1SignatureMethod = credentials.signatureMethod ?? 'HMAC-SHA256';
  const { baseUrl, queryParams: urlQueryParams } = normalizeOAuth1BaseUrl(url);

  const oauthParams: [string, string][] = [
    ['oauth_consumer_key', credentials.consumerKey],
    ['oauth_nonce', nonce],
    ['oauth_signature_method', signatureMethod],
    ['oauth_timestamp', timestamp],
    ['oauth_token', credentials.accessToken],
    ['oauth_version', '1.0'],
  ];

  const allParams: [string, string][] = [...urlQueryParams, ...oauthParams];
  if (queryParams) {
    for (const [k, v] of Object.entries(queryParams)) {
      allParams.push([k, v]);
    }
  }

  const baseString = buildOAuth1SignatureBaseString(method, baseUrl, allParams);
  const signature = computeOAuth1Signature(
    baseString,
    credentials.consumerSecret,
    credentials.accessTokenSecret,
    signatureMethod
  );

  const headerParams: [string, string][] = [...oauthParams, ['oauth_signature', signature]];
  const headerValue = headerParams
    .map(([k, v]) => `${rfc5849PercentEncode(k)}="${rfc5849PercentEncode(v)}"`)
    .join(', ');

  return `OAuth ${headerValue}`;
};

/**
 * Resolves and validates Magento authentication options.
 *
 * Precedence:
 * 1. OAuth 1.0a if any of consumer_key, consumer_secret, or access_token_secret is set
 *    (requires all four: consumer_key, consumer_secret, access_token, access_token_secret).
 * 2. Integration access token (Bearer) if access_token (or token) is set.
 * 3. Legacy admin username/password if username or password is set (requires both).
 *
 * @throws ConnectionOptionError naming the specific missing option(s)
 */
export const resolveMagentoAuth = (connOpts?: TMagentoConnOptsInput): TMagentoAuthConfig => {
  const consumerKey = nonEmpty(connOpts?.consumer_key ?? connOpts?.oauth1_consumer_key);
  const consumerSecret = nonEmpty(connOpts?.consumer_secret ?? connOpts?.oauth1_consumer_secret);
  const accessToken = nonEmpty(
    connOpts?.access_token ?? connOpts?.oauth1_access_token ?? connOpts?.token
  );
  const accessTokenSecret = nonEmpty(
    connOpts?.access_token_secret ?? connOpts?.oauth1_access_token_secret
  );
  const username = nonEmpty(connOpts?.username);
  const password = nonEmpty(connOpts?.password);

  const hasAnyOAuth1 = Boolean(consumerKey || consumerSecret || accessTokenSecret);
  if (hasAnyOAuth1) {
    const missing: string[] = [];
    if (!consumerKey) missing.push('consumer_key');
    if (!consumerSecret) missing.push('consumer_secret');
    if (!accessToken) missing.push('access_token');
    if (!accessTokenSecret) missing.push('access_token_secret');

    if (missing.length > 0) {
      throw new ConnectionOptionError(
        `OAuth 1.0a authentication requires all four integration credentials; missing: ${missing
          .map((opt) => `"${opt}"`)
          .join(', ')}. Copy them from Magento Admin > System > Integrations`,
        missing[0]
      );
    }

    return {
      mode: 'oauth1',
      oauth1: {
        consumerKey: consumerKey!,
        consumerSecret: consumerSecret!,
        accessToken: accessToken!,
        accessTokenSecret: accessTokenSecret!,
        signatureMethod: connOpts?.oauth1_signature_method ?? 'HMAC-SHA256',
      },
    };
  }

  if (accessToken) {
    return {
      mode: 'integration_token',
      accessToken,
    };
  }

  if (username || password) {
    if (!username) {
      throw new ConnectionOptionError(
        'connection option "username" is required when authenticating with an admin password; ' +
          'for stores with admin 2FA enabled, use "access_token" (integration token) or OAuth 1.0a instead',
        'username'
      );
    }
    if (!password) {
      throw new ConnectionOptionError(
        'connection option "password" is required when authenticating with an admin username; ' +
          'for stores with admin 2FA enabled, use "access_token" (integration token) or OAuth 1.0a instead',
        'password'
      );
    }

    return {
      mode: 'admin_password',
      username,
      password,
    };
  }

  throw new ConnectionOptionError(
    'Magento authentication credentials are required: provide "access_token" (recommended integration ' +
      'access token from Admin > System > Integrations), OAuth 1.0a credentials ("consumer_key", ' +
      '"consumer_secret", "access_token", "access_token_secret"), or "username" and "password" ' +
      '(only for stores with admin 2FA disabled)',
    'access_token'
  );
};

/**
 * Derives Qore REST connection options for set_options_post_auth from the user's Magento options.
 */
export const getMagentoConnectionOptions = (
  connOpts?: TMagentoConnOptsInput
): TMagentoRestConnectionOptions => {
  const auth = resolveMagentoAuth(connOpts);
  const url = nonEmpty(connOpts?.url)?.replace(/\/+$/, '');

  if (auth.mode === 'oauth1') {
    return {
      ...(url ? { url } : {}),
      oauth1_consumer_key: auth.oauth1.consumerKey,
      oauth1_consumer_secret: auth.oauth1.consumerSecret,
      oauth1_access_token: auth.oauth1.accessToken,
      oauth1_access_token_secret: auth.oauth1.accessTokenSecret,
      oauth1_signature_method: auth.oauth1.signatureMethod ?? 'HMAC-SHA256',
    };
  }

  if (auth.mode === 'integration_token') {
    return {
      ...(url ? { url } : {}),
      token: auth.accessToken,
      token_type: 'Bearer',
    };
  }

  return {
    ...(url ? { url } : {}),
    username: auth.username,
    password: auth.password,
    custom_token_auth: 'body-user-pass',
    custom_token_location: 'body-direct',
    custom_token_method: 'POST',
    custom_token_path: '/rest/V1/integration/admin/token',
    oauth2_token_expiry_hint: 60,
  };
};

/**
 * Extracts request-ready auth credentials from action/trigger context.conn_opts.
 */
export const getMagentoRequestAuth = (
  connOpts?: TMagentoConnOptsInput
): { url: string; auth: TMagentoRequestAuth } => {
  const url = nonEmpty(connOpts?.url)?.replace(/\/+$/, '');
  if (!url) {
    throw new ConnectionOptionError(
      'connection option "url" is required to connect to Magento',
      'url'
    );
  }

  const consumerKey = nonEmpty(connOpts?.oauth1_consumer_key ?? connOpts?.consumer_key);
  const consumerSecret = nonEmpty(connOpts?.oauth1_consumer_secret ?? connOpts?.consumer_secret);
  const accessToken = nonEmpty(
    connOpts?.oauth1_access_token ?? connOpts?.access_token ?? connOpts?.token
  );
  const accessTokenSecret = nonEmpty(
    connOpts?.oauth1_access_token_secret ?? connOpts?.access_token_secret
  );

  if (consumerKey || consumerSecret || accessTokenSecret) {
    const missing: string[] = [];
    if (!consumerKey) missing.push('consumer_key');
    if (!consumerSecret) missing.push('consumer_secret');
    if (!accessToken) missing.push('access_token');
    if (!accessTokenSecret) missing.push('access_token_secret');
    if (missing.length > 0) {
      throw new ConnectionOptionError(
        `OAuth 1.0a authentication requires all four integration credentials; missing: ${missing
          .map((opt) => `"${opt}"`)
          .join(', ')}`,
        missing[0]
      );
    }
    return {
      url,
      auth: {
        mode: 'oauth1',
        oauth1: {
          consumerKey: consumerKey!,
          consumerSecret: consumerSecret!,
          accessToken: accessToken!,
          accessTokenSecret: accessTokenSecret!,
          signatureMethod: connOpts?.oauth1_signature_method ?? 'HMAC-SHA256',
        },
      },
    };
  }

  if (accessToken) {
    return {
      url,
      auth: {
        mode: connOpts?.username ? 'admin_password' : 'integration_token',
        token: accessToken,
      },
    };
  }

  throw new ConnectionOptionError(
    'Magento authentication credentials are missing: configure "access_token" (integration token) ' +
      'or OAuth 1.0a credentials ("consumer_key", "consumer_secret", "access_token", "access_token_secret")',
    'access_token'
  );
};

/**
 * Builds the HTTP Authorization header for a Magento API request.
 */
export const buildMagentoAuthHeader = (
  auth: TMagentoRequestAuth,
  method: string,
  fullUrl: string,
  queryParams?: Record<string, string>,
  oauth1Overrides?: { timestamp?: string; nonce?: string }
): string => {
  if (auth.mode === 'oauth1') {
    return buildOAuth1AuthorizationHeader({
      method,
      url: fullUrl,
      queryParams,
      credentials: auth.oauth1,
      timestamp: oauth1Overrides?.timestamp,
      nonce: oauth1Overrides?.nonce,
    });
  }
  return `Bearer ${auth.token}`;
};

type TErrorShape = {
  message?: string;
  status?: number;
  statusCode?: number;
  response?: {
    status?: number;
    data?:
      | {
          message?: string;
          parameters?: Record<string, string> | string[];
        }
      | string;
  };
};

const formatMagentoBodyMessage = (
  raw: string,
  parameters?: Record<string, string> | string[]
): string => {
  let msg = raw;
  if (parameters && typeof parameters === 'object' && !Array.isArray(parameters)) {
    for (const [k, v] of Object.entries(parameters)) {
      msg = msg.replace(new RegExp(`%${k}`, 'g'), String(v));
    }
  }
  return msg;
};

const extractErrorDetails = (
  error: unknown
): { status?: number; message: string; resources?: string } => {
  if (!error || typeof error !== 'object') {
    return { message: String(error ?? '') };
  }
  const err = error as TErrorShape;
  const status = err.response?.status ?? err.status ?? err.statusCode;
  let bodyMessage = '';
  let resources: string | undefined;

  const parseJsonPayload = (raw: string): void => {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('{')) {
      return;
    }
    try {
      const parsed = JSON.parse(trimmed) as {
        message?: string;
        parameters?: Record<string, string> | string[];
      };
      if (typeof parsed.message === 'string') {
        if (
          parsed.parameters &&
          !Array.isArray(parsed.parameters) &&
          typeof parsed.parameters.resources === 'string'
        ) {
          resources = parsed.parameters.resources;
        }
        bodyMessage = formatMagentoBodyMessage(parsed.message, parsed.parameters);
      }
    } catch {
      // keep raw message
    }
  };

  if (typeof err.response?.data === 'string') {
    parseJsonPayload(err.response.data);
    if (!bodyMessage) {
      bodyMessage = err.response.data;
    }
  } else if (err.response?.data && typeof err.response.data.message === 'string') {
    if (
      err.response.data.parameters &&
      !Array.isArray(err.response.data.parameters) &&
      typeof err.response.data.parameters.resources === 'string'
    ) {
      resources = err.response.data.parameters.resources;
    }
    bodyMessage = formatMagentoBodyMessage(
      err.response.data.message,
      err.response.data.parameters
    );
  } else if (typeof err.message === 'string') {
    parseJsonPayload(err.message);
  }

  const message = bodyMessage || err.message || String(error);
  return { status, message, resources };
};

/**
 * Detects Magento's admin 2FA refusal message on /rest/V1/integration/admin/token.
 */
export const isMagento2FAError = (message: string): boolean =>
  /two[- ]factor|2fa|\btfa\b|\/V1\/tfa\//i.test(message);

/**
 * Maps Magento HTTP/auth errors to clear, actionable messages.
 */
export const formatMagentoAuthError = (
  error: unknown,
  authMode?: TMagentoAuthMode
): Error => {
  const { status, message, resources } = extractErrorDetails(error);

  if (isMagento2FAError(message)) {
    return new Error(
      `Magento refused admin username/password login because Two-Factor Authentication (2FA) is ` +
        `enabled on this store (${message}). Configure an integration access token ("access_token") ` +
        `or OAuth 1.0a credentials ("consumer_key", "consumer_secret", "access_token", ` +
        `"access_token_secret") from Magento Admin > System > Integrations instead.`
    );
  }

  if (status === 403) {
    return new Error(
      `Magento denied access to the requested resource (HTTP 403: ${message}). Ensure the ` +
        `integration has been granted the required API resource permissions (for example, Sales) ` +
        `under Magento Admin > System > Integrations > API.`
    );
  }

  const isAuthFailure =
    status === 401 ||
    (status === undefined &&
      /invalid or revoked|invalid oauth|unauthorized|sign-in was incorrect/i.test(message));

  if (isAuthFailure) {
    if (authMode === 'oauth1') {
      return new Error(
        `Magento rejected OAuth 1.0a authentication (HTTP 401: ${message}). Verify that the ` +
          `integration is active in Admin > System > Integrations and that "consumer_key", ` +
          `"consumer_secret", "access_token", and "access_token_secret" are valid and not revoked.`
      );
    }
    if (authMode === 'integration_token') {
      return new Error(
        `Magento rejected the integration access token (HTTP 401: ${message}). Verify that the ` +
          `token is valid and not revoked. On Magento 2.4.4+, standalone bearer tokens also require ` +
          `"Allow OAuth Access Tokens to be used as standalone Bearer tokens" ` +
          `(bin/magento config:set oauth/consumer/enable_integration_as_bearer 1), or use OAuth 1.0a ` +
          `credentials instead.`
      );
    }
    return new Error(
      `Magento authentication failed (HTTP 401: ${message}). Check your credentials or use an ` +
        `integration access token from Magento Admin > System > Integrations.`
    );
  }

  const isMissingResource =
    Boolean(resources && resources !== 'self' && resources !== 'anonymous') ||
    /(?:isn't|is not) authorized to access Magento_/i.test(message);

  if (isMissingResource) {
    return new Error(
      `Magento denied access to the requested resource (HTTP 403: ${message}). Ensure the ` +
        `integration has been granted the required API resource permissions (for example, Sales) ` +
        `under Magento Admin > System > Integrations > API.`
    );
  }

  return new Error(`Failed to fetch data from Magento: ${message}`);
};
