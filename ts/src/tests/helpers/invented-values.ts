// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

const SECRET = 'invented-login';
const URL_VALUE = 'https://service.example.com';

/** Connection options that satisfy every app; no service is asked with them */
export const inventedConnection: Record<string, any> = {
  ...Object.fromEntries(
    [
      'token',
      'key',
      'password',
      'authToken',
      'auth_token',
      'api_key',
      'apiKey',
      'api_token',
      'access_token',
      'secret',
    ].map((name) => [name, SECRET])
  ),
  url: URL_VALUE,
  instance_url: URL_VALUE,
  base_uri: URL_VALUE,
  accounts: [{ account_id: '1', base_uri: URL_VALUE, is_default: true }],
  access_key_id: 'INVENTED',
  secret_access_key: SECRET,
  region: 'eu-west-1',
  username: `AC${'0'.repeat(32)}`,
  email: 'a@example.com',
  subdomain: 's',
  company_domain: 's',
  companyDomain: 's',
  company: 'c',
  accountSid: `AC${'0'.repeat(32)}`,
  account_sid: `AC${'0'.repeat(32)}`,
  account_id: '1',
  account: 'a',
  organization: 'o',
  realm: 'r',
  realm_id: '1',
  realmId: '1',
  instance_type: 'sandbox-quickbooks',
  user: 'u',
  authed_user: { access_token: SECRET },
  database: 'd',
  environment: 'production',
  cloud_id: 'c',
  datacenter: 'us1',
  shop: 's',
  projectId: 'p',
  location: 'us',
};

const inventedValue = (option: any, name: string): any => {
  const type = option?.type?.type ?? option?.type;
  if (type !== 'list' && option?.allowed_values?.[0]?.value !== undefined) {
    return option.allowed_values[0].value;
  }
  if (option?.type?.type === 'list') {
    return [inventedValue({ type: option.type.element_type }, name)];
  }
  if (option?.type?.fields) {
    return inventedOptions(option.type.fields);
  }
  switch (String(Array.isArray(type) ? type[0] : type).replace('*', '')) {
    case 'bool':
    case 'boolean':
      return true;
    case 'int':
    case 'integer':
    case 'number':
    case 'float':
      return 5;
    case 'list':
      return ['7'];
    case 'hash':
      return { k1: '7' };
    case 'file':
      return {
        name: 'a.txt',
        mime_type: 'text/plain',
        content: Buffer.from('a').toString('base64'),
      };
    case 'date':
      return '2026-12-24T10:00:00Z';
  }
  if (/email/i.test(name)) {
    return 'a@example.com';
  }
  if (/arn/i.test(name)) {
    return 'arn:aws:sns:eu-west-1:1:t';
  }

  return /url|uri/i.test(name) ? `${URL_VALUE}/x` : '7';
};

/** A value for every option, made from its declaration, or only for the required ones */
export const inventedOptions = (
  options: Record<string, any> = {},
  requiredOnly = false
): Record<string, any> =>
  Object.fromEntries(
    Object.entries(options)
      .filter(([, option]) => !requiredOnly || option.required)
      .map(([name, option]) => [name, inventedValue(option, name)])
  );
