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
  token?: string;
  token_type?: string;
  custom_token_auth?: string;
  custom_token_location?: string;
  custom_token_method?: string;
  custom_token_path?: string;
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

const safeDecodeURIComponent = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/**
 * Applies PHP `parse_str()` + Magento 2.4.9 `Hmac::removeNestedArrays()` / `isValidValue()`
 * semantics to `target`:
 * - decoded keys are truncated at their first NUL byte before bracket/normalization checks, as PHP
 *   `parse_str()` does (qore#8677);
 * - simple keys decode '+' as space and translate '.', ' ', and '[' to '_';
 * - bracketed keys (containing '[' followed by ']') turn their normalized PHP base key into an
 *   array, overwriting any earlier scalar at that base key, which Magento then drops because
 *   `isValidValue()` skips non-bracketed array entries (qore#8668).
 */
const applyPhpParseStrParams = (
  target: Map<string, string>,
  raw: string,
  filterProtocol: boolean
): void => {
  if (!raw) {
    return;
  }
  for (const part of raw.split('&')) {
    if (!part) {
      continue;
    }
    const eq = part.indexOf('=');
    const rawK = (eq >= 0 ? part.slice(0, eq) : part).replace(/\+/g, ' ');
    const rawV = (eq >= 0 ? part.slice(eq + 1) : '').replace(/\+/g, ' ');
    let k = safeDecodeURIComponent(rawK);
    const v = safeDecodeURIComponent(rawV);
    // PHP parse_str() (php_register_variable_ex) treats the key name as a C-string and truncates
    // at the first NUL byte before checking for '['/']' or translating '.', ' ', '[' to '_' (qore#8677).
    const nul = k.indexOf('\0');
    if (nul >= 0) {
      k = k.slice(0, nul);
    }
    const lb = k.indexOf('[');
    if (lb >= 0 && k.indexOf(']', lb + 1) > lb) {
      const baseKey = k.slice(0, lb).replace(/^ +/, '').replace(/[ .[]/g, '_');
      if (baseKey && (!filterProtocol || !/oauth_[a-z_-]+/.test(baseKey))) {
        target.delete(baseKey);
      }
      continue;
    }
    const phpKey = k.replace(/^ +/, '').replace(/[ .[]/g, '_');
    if (phpKey && (!filterProtocol || !/oauth_[a-z_-]+/.test(phpKey))) {
      target.set(phpKey, v);
    }
  }
};

/**
 * Applies a raw query string to `target` using Magento 2.4.9's exact two-pass semantics:
 * 1. `Request::_extractQueryStringParams()` splits on '&' and '=', keeping only parts with
 *    `count === 2` whose raw key does not match `_isProtocolParameter()` (`/oauth_[a-z_-]+/`),
 *    then calls `rawurldecode()` (preserving literal '+' and '.' in keys).
 * 2. `Hmac::buildRequestParams()` merges `parse_str($query)` and drops nested array entries via
 *    `removeNestedArrays()` / `isValidValue()`.
 */
const applyMagentoQueryString = (target: Map<string, string>, rawQuery: string): void => {
  if (!rawQuery) {
    return;
  }
  const parts = rawQuery.split('&');
  // Pass 1: explode('&') + explode('=') keeping only count === 2 and !_isProtocolParameter(rawKey), then rawurldecode
  for (const part of parts) {
    if (!part) {
      continue;
    }
    const kv = part.split('=');
    if (kv.length === 2 && !/oauth_[a-z_-]+/.test(kv[0])) {
      target.set(safeDecodeURIComponent(kv[0]), safeDecodeURIComponent(kv[1]));
    }
  }
  // Pass 2: removeNestedArrays(parse_str($query)) + isValidValue() array filtering
  applyPhpParseStrParams(target, rawQuery, false);
};

const parseMagentoQueryString = (rawQuery: string): [string, string][] => {
  const params = new Map<string, string>();
  applyMagentoQueryString(params, rawQuery);
  return Array.from(params.entries());
};

const extractBaseUrlAndQuery = (rawUrl: string): { baseUrl: string; rawQuery: string } => {
  const parsed = new URL(rawUrl);
  const scheme = parsed.protocol.slice(0, -1).toLowerCase();
  const host = parsed.hostname.toLowerCase();
  const isDefaultPort =
    !parsed.port ||
    (scheme === 'http' && parsed.port === '80') ||
    (scheme === 'https' && parsed.port === '443');
  const authority = isDefaultPort ? host : `${host}:${parsed.port}`;
  const pathname = parsed.pathname || '/';
  const rawQuery = parsed.search.startsWith('?') ? parsed.search.slice(1) : parsed.search;
  return {
    baseUrl: `${scheme}://${authority}${pathname}`,
    rawQuery,
  };
};

/**
 * Normalizes the base URL per RFC 5849 Section 3.4.1.2 (lowercase scheme and host,
 * omits default ports 80 for http and 443 for https, strips query and fragment).
 */
export const normalizeOAuth1BaseUrl = (rawUrl: string): { baseUrl: string; queryParams: [string, string][] } => {
  const { baseUrl, rawQuery } = extractBaseUrlAndQuery(rawUrl);
  const queryParams = parseMagentoQueryString(rawQuery);
  return {
    baseUrl,
    queryParams,
  };
};

// PHP 8 ksort() (SORT_REGULAR) of the string keys of Magento's parameter array (qore#8681): a port of
// is_numeric_string_ex(), zendi_smart_strcmp(), the stable fallback of php_array_key_compare_i() and zend_sort()
// (Zend/zend_operators.c, ext/standard/array.c, Zend/zend_sort.c of PHP 8.4).  Two numeric strings compare as
// numbers, any other pair by its UTF-8 bytes; keys that compare equal keep their order in the array.  The comparison
// is not transitive for mixed keys (ex: "9.0" < "1e1" numerically, "1e1" < "5a" < "9.0" by bytes), so the order then
// depends on the sort algorithm, which is why zend_sort() itself is ported.

/** PHP's whitespace for numeric strings: ' ', '\t', '\n', '\r', '\v', '\f' */
const isPhpNumericWhitespace = (c: number | undefined): boolean =>
  c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x0b || c === 0x0c;

const isAsciiDigit = (c: number | undefined): boolean => c !== undefined && c >= 0x30 && c <= 0x39;

/** The decimal digits of -LONG_MIN (64-bit zend_long), as in _is_numeric_string_ex() */
const PHP_LONG_MIN_DIGITS = Buffer.from('9223372036854775808', 'latin1');
/** MAX_LENGTH_OF_LONG for a 64-bit zend_long */
const PHP_MAX_LENGTH_OF_LONG = 20;

type TPhpNumeric =
  | { type: 'long'; lval: bigint; oflow: 0 }
  | { type: 'double'; dval: number; oflow: -1 | 0 | 1 };

/**
 * zend_strtod() from position `start`: the longest prefix of the form [+-]digits[.digits][e[+-]digits] or
 * [+-].digits[e[+-]digits]; returns the value and the index after it (`start` if there is no number)
 */
const phpStrtod = (b: Buffer, start: number): { value: number; end: number } => {
  let p = start;
  if (b[p] === 0x2d || b[p] === 0x2b) {
    p++;
  }
  let mantissaDigits = 0;
  while (isAsciiDigit(b[p])) {
    p++;
    mantissaDigits++;
  }
  if (b[p] === 0x2e) {
    p++;
    while (isAsciiDigit(b[p])) {
      p++;
      mantissaDigits++;
    }
  }
  if (!mantissaDigits) {
    return { value: 0, end: start };
  }
  if (b[p] === 0x65 || b[p] === 0x45) {
    let e = p + 1;
    if (b[e] === 0x2d || b[e] === 0x2b) {
      e++;
    }
    if (isAsciiDigit(b[e])) {
      while (isAsciiDigit(b[e])) {
        e++;
      }
      p = e;
    }
  }
  // the text is ASCII digits, signs, '.' and 'e' only: Number() rounds it correctly, as zend_strtod() does
  return { value: Number(b.toString('latin1', start, p)), end: p };
};

/** _is_numeric_string_ex() with a dval and allow_errors = false; undefined for a string that is not numeric */
const phpNumericString = (b: Buffer): TPhpNumeric | undefined => {
  const length = b.length;
  // is_numeric_string_ex(): a first char above '9' (a signed char: ASCII only) is not numeric
  if (!length || (b[0] > 0x39 && b[0] < 0x80)) {
    return undefined;
  }
  let str = 0;
  while (isPhpNumericWhitespace(b[str])) {
    str++;
  }
  let ptr = str;
  let neg = false;
  if (b[ptr] === 0x2d) {
    neg = true;
    ptr++;
  } else if (b[ptr] === 0x2b) {
    ptr++;
  }
  let isDouble = false;
  let oflow: -1 | 0 | 1 = 0;
  let digits = 0;
  if (isAsciiDigit(b[ptr])) {
    while (b[ptr] === 0x30) {
      ptr++;
    }
    for (; digits < PHP_MAX_LENGTH_OF_LONG; digits++, ptr++) {
      if (isAsciiDigit(b[ptr])) {
        continue;
      }
      if (b[ptr] === 0x2e) {
        isDouble = true;
      } else if (b[ptr] === 0x65 || b[ptr] === 0x45) {
        let e = ptr + 1;
        if (b[e] === 0x2d || b[e] === 0x2b) {
          ptr = e++;
        }
        if (isAsciiDigit(b[e])) {
          isDouble = true;
        }
      }
      break;
    }
    if (!isDouble && digits >= PHP_MAX_LENGTH_OF_LONG) {
      oflow = b[str] === 0x2d ? -1 : 1;
      isDouble = true;
    }
  } else if (b[ptr] === 0x2e && isAsciiDigit(b[ptr + 1])) {
    isDouble = true;
  } else {
    return undefined;
  }
  let dval = 0;
  if (isDouble) {
    const { value, end } = phpStrtod(b, str);
    dval = value;
    ptr = end;
  }
  if (ptr !== length) {
    let endptr = ptr;
    while (isPhpNumericWhitespace(b[endptr])) {
      endptr++;
    }
    if (endptr !== length) {
      return undefined;
    }
  }
  if (!isDouble) {
    if (digits === PHP_MAX_LENGTH_OF_LONG - 1) {
      // strcmp(&ptr[-digits], long_min_digits): the digits and any trailing whitespace after them
      const cmp = Buffer.compare(b.subarray(ptr - digits), PHP_LONG_MIN_DIGITS);
      if (!(cmp < 0 || (cmp === 0 && b[str] === 0x2d))) {
        return { type: 'double', dval: phpStrtod(b, str).value, oflow: b[str] === 0x2d ? -1 : 1 };
      }
    }
    const magnitude = digits ? BigInt(b.toString('latin1', ptr - digits, ptr)) : 0n;
    return { type: 'long', lval: neg ? -magnitude : magnitude, oflow: 0 };
  }
  return { type: 'double', dval, oflow };
};

const normalizeCompare = (n: number): number => (n > 0 ? 1 : n < 0 ? -1 : 0);

/** zendi_smart_strcmp(): two numeric strings compare as numbers, other pairs by bytes (zend_binary_strcmp()) */
export const phpSmartStrcmp = (s1: Buffer, s2: Buffer): number => {
  const n1 = phpNumericString(s1);
  const n2 = n1 ? phpNumericString(s2) : undefined;
  if (n1 && n2) {
    const d1 = n1.type === 'double' ? n1.dval : 0;
    const d2 = n2.type === 'double' ? n2.dval : 0;
    if (!(n1.oflow !== 0 && n1.oflow === n2.oflow && d1 - d2 === 0)) {
      if (n1.type === 'double' || n2.type === 'double') {
        if (n1.type === 'long') {
          if (n2.oflow) {
            return -1 * n2.oflow;
          }
          return normalizeCompare(Number(n1.lval) - d2);
        }
        if (n2.type === 'long') {
          if (n1.oflow) {
            return n1.oflow;
          }
          return normalizeCompare(d1 - Number(n2.lval));
        }
        if (!(d1 === d2 && !Number.isFinite(d1))) {
          return normalizeCompare(d1 - d2);
        }
      } else {
        return n1.lval > n2.lval ? 1 : n1.lval < n2.lval ? -1 : 0;
      }
    }
  }
  return normalizeCompare(Buffer.compare(s1, s2));
};

const swapEntries = <T>(arr: T[], a: number, b: number): void => {
  const t = arr[a];
  arr[a] = arr[b];
  arr[b] = t;
};

type TCompare<T> = (a: T, b: T) => number;

const zendSort3 = <T>(arr: T[], a: number, b: number, c: number, cmp: TCompare<T>): void => {
  if (!(cmp(arr[a], arr[b]) > 0)) {
    if (!(cmp(arr[b], arr[c]) > 0)) {
      return;
    }
    swapEntries(arr, b, c);
    if (cmp(arr[a], arr[b]) > 0) {
      swapEntries(arr, a, b);
    }
    return;
  }
  if (!(cmp(arr[c], arr[b]) > 0)) {
    swapEntries(arr, a, c);
    return;
  }
  swapEntries(arr, a, b);
  if (cmp(arr[b], arr[c]) > 0) {
    swapEntries(arr, b, c);
  }
};

const zendSort4 = <T>(
  arr: T[],
  a: number,
  b: number,
  c: number,
  d: number,
  cmp: TCompare<T>
): void => {
  zendSort3(arr, a, b, c, cmp);
  if (cmp(arr[c], arr[d]) > 0) {
    swapEntries(arr, c, d);
    if (cmp(arr[b], arr[c]) > 0) {
      swapEntries(arr, b, c);
      if (cmp(arr[a], arr[b]) > 0) {
        swapEntries(arr, a, b);
      }
    }
  }
};

const zendSort5 = <T>(
  arr: T[],
  a: number,
  b: number,
  c: number,
  d: number,
  e: number,
  cmp: TCompare<T>
): void => {
  zendSort4(arr, a, b, c, d, cmp);
  if (cmp(arr[d], arr[e]) > 0) {
    swapEntries(arr, d, e);
    if (cmp(arr[c], arr[d]) > 0) {
      swapEntries(arr, c, d);
      if (cmp(arr[b], arr[c]) > 0) {
        swapEntries(arr, b, c);
        if (cmp(arr[a], arr[b]) > 0) {
          swapEntries(arr, a, b);
        }
      }
    }
  }
};

/** zend_insert_sort() of the `nmemb` entries from `start` */
const zendInsertSort = <T>(arr: T[], start: number, nmemb: number, cmp: TCompare<T>): void => {
  switch (nmemb) {
    case 0:
    case 1:
      return;
    case 2:
      if (cmp(arr[start], arr[start + 1]) > 0) {
        swapEntries(arr, start, start + 1);
      }
      return;
    case 3:
      zendSort3(arr, start, start + 1, start + 2, cmp);
      return;
    case 4:
      zendSort4(arr, start, start + 1, start + 2, start + 3, cmp);
      return;
    case 5:
      zendSort5(arr, start, start + 1, start + 2, start + 3, start + 4, cmp);
      return;
  }
  const end = start + nmemb;
  const sentry = start + 6;
  for (let i = start + 1; i < sentry; i++) {
    let j = i - 1;
    if (!(cmp(arr[j], arr[i]) > 0)) {
      continue;
    }
    while (j !== start) {
      j--;
      if (!(cmp(arr[j], arr[i]) > 0)) {
        j++;
        break;
      }
    }
    for (let k = i; k > j; k--) {
      swapEntries(arr, k, k - 1);
    }
  }
  for (let i = sentry; i < end; i++) {
    let j = i - 1;
    if (!(cmp(arr[j], arr[i]) > 0)) {
      continue;
    }
    for (;;) {
      j -= 2;
      if (!(cmp(arr[j], arr[i]) > 0)) {
        j++;
        if (!(cmp(arr[j], arr[i]) > 0)) {
          j++;
        }
        break;
      }
      if (j === start) {
        break;
      }
      if (j === start + 1) {
        j--;
        if (cmp(arr[i], arr[j]) > 0) {
          j++;
        }
        break;
      }
    }
    for (let k = i; k > j; k--) {
      swapEntries(arr, k, k - 1);
    }
  }
};

/** zend_sort() (a hybrid insertion sort and quick sort) of the `nmemb` entries from `base` */
const zendSort = <T>(arr: T[], base: number, nmemb: number, cmp: TCompare<T>): void => {
  for (;;) {
    if (nmemb <= 16) {
      zendInsertSort(arr, base, nmemb, cmp);
      return;
    }
    const start = base;
    const end = start + nmemb;
    const offset = nmemb >> 1;
    let pivot = start + offset;
    if (nmemb >> 10) {
      const delta = offset >> 1;
      zendSort5(arr, start, start + delta, pivot, pivot + delta, end - 1, cmp);
    } else {
      zendSort3(arr, start, pivot, end - 1, cmp);
    }
    swapEntries(arr, start + 1, pivot);
    pivot = start + 1;
    let i = pivot + 1;
    let j = end - 1;
    partition: for (;;) {
      while (cmp(arr[pivot], arr[i]) > 0) {
        i++;
        if (i === j) {
          break partition;
        }
      }
      j--;
      if (j === i) {
        break partition;
      }
      while (cmp(arr[j], arr[pivot]) > 0) {
        j--;
        if (j === i) {
          break partition;
        }
      }
      swapEntries(arr, i, j);
      i++;
      if (i === j) {
        break partition;
      }
    }
    swapEntries(arr, pivot, i - 1);
    if (i - 1 - start < end - i) {
      zendSort(arr, start, i - start - 1, cmp);
      base = i;
      nmemb = end - i;
    } else {
      zendSort(arr, i, end - i, cmp);
      nmemb = i - start - 1;
    }
  }
};

/**
 * Returns `keys` in the order of PHP 8 ksort() (SORT_REGULAR) of an array with these string keys in this order
 * (qore#8681); the keys are compared by their UTF-8 bytes
 */
export const phpKsortKeys = (keys: string[]): string[] => {
  const entries = keys.map((key, index) => ({ key, bytes: Buffer.from(key, 'utf8'), index }));
  // php_array_key_compare_i(): keys that compare equal keep their order (the stable sort of PHP 8)
  zendSort(
    entries,
    0,
    entries.length,
    (a, b) => phpSmartStrcmp(a.bytes, b.bytes) || (a.index > b.index ? 1 : -1)
  );
  return entries.map((e) => e.key);
};

/**
 * Builds the OAuth 1.0a signature base string matching Magento 2.4.9's verifier
 * (`Magento\Framework\Oauth\Helper\Request::_processRequest` and
 * `Magento\Framework\Oauth\Helper\Signature\Hmac::normalizeParameters`).
 *
 * Intentional deviations from strict RFC 5849 Section 3.4.1.3.2 to match Magento 2.4.9:
 * 1. Duplicate keys keep only the LAST value (Magento stores parameters in a PHP associative array).
 * 2. Parameters are sorted by RAW, DECODED key as PHP 8 `ksort($params)` sorts them (phpKsortKeys()):
 *    two numeric strings (ex: `1e1`, `010`, `9.5`) compare as numbers, any other pair by its UTF-8
 *    bytes, before percent-encoding, rather than sorting the percent-encoded keys (qore#8681). This
 *    matters for array indexes >= 10 (e.g. `filter_groups[10]` sorts before `filter_groups[1]` in raw
 *    bytes because `'0'` (0x30) < `']'` (0x5D), whereas `%5B1%5D` would sort before `%5B10%5D` when
 *    encoded).
 * 3. Magento sorts with `oauth_signature` in the array and skips it afterwards; a parameter list that
 *    contains it (buildOAuth1AuthorizationHeader() adds an empty one where the header puts it) is sorted
 *    with it, which matters only for keys whose comparison is not transitive, and it is left out.
 */
export const buildOAuth1SignatureBaseString = (
  method: string,
  baseUrl: string,
  params: [string, string][]
): string => {
  const deduped = new Map<string, string>();
  for (const [k, v] of params) {
    deduped.set(k, v);
  }

  const sortedRawKeys = phpKsortKeys(Array.from(deduped.keys())).filter(
    (k) => k !== 'oauth_signature'
  );
  const normalizedParams = sortedRawKeys
    .map((k) => `${rfc5849PercentEncode(k)}=${rfc5849PercentEncode(deduped.get(k) ?? '')}`)
    .join('&');

  return [
    method.toUpperCase(),
    rfc5849PercentEncode(baseUrl),
    rfc5849PercentEncode(normalizedParams),
  ].join('&');
};

/**
 * Computes the OAuth 1.0a HMAC signature (HMAC-SHA256 by default for Magento 2.4+,
 * or HMAC-SHA1 for compatibility).
 */
export const computeOAuth1Signature = (
  baseString: string,
  consumerSecret: string,
  tokenSecret: string,
  signatureMethod: TOAuth1SignatureMethod = 'HMAC-SHA256'
): string => {
  const effective = (signatureMethod as string) === '' ? 'HMAC-SHA256' : signatureMethod;
  let algorithm: string;
  if (effective === 'HMAC-SHA256') {
    algorithm = 'sha256';
  } else if (effective === 'HMAC-SHA1') {
    algorithm = 'sha1';
  } else {
    const raw = String(effective);
    const shown = raw.length > 64 ? `${raw.slice(0, 64)}...` : raw;
    throw new Error(
      `Unsupported OAuth 1.0a signature_method: ${shown}; supported methods: HMAC-SHA256, HMAC-SHA1`
    );
  }
  const signingKey = `${rfc5849PercentEncode(consumerSecret)}&${rfc5849PercentEncode(tokenSecret)}`;
  return crypto.createHmac(algorithm, signingKey).update(baseString, 'utf8').digest('base64');
};

export type TBuildOAuth1HeaderOptions = {
  method: string;
  url: string;
  queryParams?: Record<string, string>;
  formBody?: string;
  credentials: TMagentoOAuth1Credentials;
  timestamp?: string;
  nonce?: string;
};

/**
 * Builds an OAuth 1.0a Authorization header value compatible with Magento 2.4.9's verifier.
 */
export const buildOAuth1AuthorizationHeader = (options: TBuildOAuth1HeaderOptions): string => {
  const {
    method,
    url,
    queryParams,
    formBody,
    credentials,
    timestamp = Math.floor(Date.now() / 1000).toString(),
    nonce = crypto.randomBytes(16).toString('hex'),
  } = options;

  const signatureMethod: TOAuth1SignatureMethod = credentials.signatureMethod ?? 'HMAC-SHA256';
  const { baseUrl, rawQuery } = extractBaseUrlAndQuery(url);

  const oauthParams: [string, string][] = [
    ['oauth_consumer_key', credentials.consumerKey],
    ['oauth_nonce', nonce],
    ['oauth_signature_method', signatureMethod],
    ['oauth_timestamp', timestamp],
    ['oauth_token', credentials.accessToken],
    ['oauth_version', '1.0'],
  ];

  // Match Magento\Framework\Oauth\Helper\Request::_processRequest() + Hmac::buildRequestParams() merge order:
  // OAuth header params -> form-encoded body params (non-oauth_*, unanchored as in _isProtocolParameter) ->
  // query string Pass 1 + Pass 2 (where a bracketed key overwrites and drops any earlier scalar at its base key).
  const paramsMap = new Map<string, string>(oauthParams);
  // Magento's array has the header's oauth_signature after the other OAuth parameters while it is sorted (qore#8681)
  paramsMap.set('oauth_signature', '');
  if (formBody) {
    applyPhpParseStrParams(paramsMap, formBody, true);
  }
  applyMagentoQueryString(paramsMap, rawQuery);
  if (queryParams) {
    // encodeURIComponent throws URIError on lone surrogates, matching rfc5849PercentEncode() above.
    const extraQuery = Object.entries(queryParams)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
    applyMagentoQueryString(paramsMap, extraQuery);
  }
  const allParams: [string, string][] = Array.from(paramsMap.entries());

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
 * Refuses ambiguous combinations (e.g. setting both username/password and an integration token
 * or OAuth 1.0a credentials) with ConnectionOptionError so credentials are never silently ignored.
 *
 * @throws ConnectionOptionError naming the specific missing or conflicting option(s)
 */
export const resolveMagentoAuth = (connOpts?: TMagentoConnOptsInput): TMagentoAuthConfig => {
  const consumerKey = nonEmpty(connOpts?.consumer_key ?? connOpts?.oauth1_consumer_key);
  const consumerSecret = nonEmpty(connOpts?.consumer_secret ?? connOpts?.oauth1_consumer_secret);
  const explicitAccessToken = nonEmpty(connOpts?.access_token ?? connOpts?.oauth1_access_token);
  const accessToken = explicitAccessToken ?? nonEmpty(connOpts?.token);
  const accessTokenSecret = nonEmpty(
    connOpts?.access_token_secret ?? connOpts?.oauth1_access_token_secret
  );
  const username = nonEmpty(connOpts?.username);
  const password = nonEmpty(connOpts?.password);

  const hasAnyOAuth1 = Boolean(consumerKey || consumerSecret || accessTokenSecret);
  const hasAnyPassword = Boolean(username || password);

  if (hasAnyOAuth1 && hasAnyPassword) {
    throw new ConnectionOptionError(
      'conflicting Magento authentication options: do not combine OAuth 1.0a credentials ' +
        '("consumer_key", "consumer_secret", "access_token_secret") with "username"/"password"; ' +
        'remove "username" and "password" to use OAuth 1.0a',
      username ? 'username' : 'password'
    );
  }

  if (explicitAccessToken && !hasAnyOAuth1 && hasAnyPassword) {
    throw new ConnectionOptionError(
      'conflicting Magento authentication options: do not combine "access_token" with ' +
        '"username"/"password"; remove "username" and "password" to use the integration access token',
      username ? 'username' : 'password'
    );
  }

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

  if (accessToken && !hasAnyPassword) {
    return {
      mode: 'integration_token',
      accessToken,
    };
  }

  if (hasAnyPassword) {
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
 *
 * Returns only options declared in RestConnection / MAGENTO_CONN_OPTIONS (never returns `url`,
 * undeclared `oauth1_*` keys, or non-string/mismatched types).
 */
export const getMagentoConnectionOptions = (
  connOpts?: TMagentoConnOptsInput
): TMagentoRestConnectionOptions => {
  const auth = resolveMagentoAuth(connOpts);

  if (auth.mode === 'oauth1') {
    // consumer_key, consumer_secret, access_token, and access_token_secret are already declared
    // (and marked sensitive: true) in MAGENTO_CONN_OPTIONS; TypeScriptAppRestClient and
    // TypeScriptAppRestClientIo sign requests directly from those options.
    return {};
  }

  if (auth.mode === 'integration_token') {
    return {
      token: auth.accessToken,
      token_type: 'Bearer',
    };
  }

  return {
    custom_token_auth: 'body-user-pass',
    custom_token_location: 'body-direct',
    custom_token_method: 'POST',
    custom_token_path: '/rest/V1/integration/admin/token',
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
  const explicitAccessToken = nonEmpty(connOpts?.oauth1_access_token ?? connOpts?.access_token);
  const runtimeToken = nonEmpty(connOpts?.token);
  const accessToken = explicitAccessToken ?? runtimeToken;
  const accessTokenSecret = nonEmpty(
    connOpts?.oauth1_access_token_secret ?? connOpts?.access_token_secret
  );
  const hasAnyPassword = Boolean(nonEmpty(connOpts?.username) || nonEmpty(connOpts?.password));

  const hasAnyOAuth1 = Boolean(consumerKey || consumerSecret || accessTokenSecret);
  if (hasAnyOAuth1 && hasAnyPassword) {
    throw new ConnectionOptionError(
      'conflicting Magento authentication options: do not combine OAuth 1.0a credentials with "username"/"password"',
      nonEmpty(connOpts?.username) ? 'username' : 'password'
    );
  }
  if (explicitAccessToken && !hasAnyOAuth1 && hasAnyPassword) {
    throw new ConnectionOptionError(
      'conflicting Magento authentication options: do not combine "access_token" with "username"/"password"',
      nonEmpty(connOpts?.username) ? 'username' : 'password'
    );
  }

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

  if (explicitAccessToken) {
    return {
      url,
      auth: {
        mode: 'integration_token',
        token: explicitAccessToken,
      },
    };
  }

  if (runtimeToken) {
    return {
      url,
      auth: {
        mode: hasAnyPassword ? 'admin_password' : 'integration_token',
        token: runtimeToken,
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
  oauth1Overrides?: { timestamp?: string; nonce?: string; formBody?: string }
): string => {
  if (auth.mode === 'oauth1') {
    return buildOAuth1AuthorizationHeader({
      method,
      url: fullUrl,
      queryParams,
      formBody: oauth1Overrides?.formBody,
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

  if (authMode === 'admin_password' && isMagento2FAError(message)) {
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
