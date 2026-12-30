// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { actionsCatalogue } from '../ActionsCatalogue';
import { getOauth2ClientSecret } from '../utils/oauth2-client-secret';

/** Invented names and values only: no variable here is one that a server has */
const INVENTED_NAME = 'QoreInventedNotAnApp';
const INVENTED_VARIABLE = `${INVENTED_NAME.toUpperCase()}_CLIENT_SECRET`;
const INVENTED_VALUE = 'invented-value-of-no-server';
const PLATFORM_APPS = ['DocusignESignature', 'Hubspot', 'Jira', 'NetSuite', 'Pipedrive', 'Zoom'];
const RESTRICTED_CONTROL = Symbol.for('qore.restricted.control');

const lookups: [string, (name: string) => string][] = [
  ['utils/oauth2-client-secret.ts', getOauth2ClientSecret],
  ['ActionsCatalogue.getOauth2ClientSecret()', (name) => actionsCatalogue.getOauth2ClientSecret(name)],
];

describe('the operator client secrets are only read by the host', () => {
  const saved: Record<string, string | undefined> = {};
  const variables = [INVENTED_VARIABLE, ...PLATFORM_APPS.map((app) => `${app.toUpperCase()}_CLIENT_SECRET`)];

  beforeEach(() => {
    for (const variable of variables) {
      saved[variable] = process.env[variable];
      process.env[variable] = `${INVENTED_VALUE}-${variable}`;
    }
  });

  afterEach(() => {
    for (const variable of variables) {
      if (saved[variable] === undefined) {
        delete process.env[variable];
      } else {
        process.env[variable] = saved[variable];
      }
    }
    delete (globalThis as Record<symbol, unknown>)[RESTRICTED_CONTROL];
  });

  describe.each(lookups)('%s', (_label, lookup) => {
    it('gives "auto" for a name that is no app with a platform secret', () => {
      expect(lookup(INVENTED_NAME)).toBe('auto');
    });

    it.each([
      // another spelling of a platform app's name reads the same variable
      'HUBSPOT',
      'hubspot',
      // the name of a variable, or a part of one
      'HUBSPOT_CLIENT_SECRET',
      'Hubspot ',
      '',
    ])('gives "auto" for the name %j', (name) => {
      expect(lookup(name)).toBe('auto');
    });

    it.each(PLATFORM_APPS)('reads the operator setting of %s in the host', (app) => {
      expect(lookup(app)).toBe(`${INVENTED_VALUE}-${app.toUpperCase()}_CLIENT_SECRET`);
    });

    it.each(PLATFORM_APPS)('gives "auto" for %s without the setting', (app) => {
      delete process.env[`${app.toUpperCase()}_CLIENT_SECRET`];
      expect(lookup(app)).toBe('auto');
    });

    it.each([INVENTED_NAME, ...PLATFORM_APPS])('gives "auto" for %s in a restricted program', (name) => {
      (globalThis as Record<symbol, unknown>)[RESTRICTED_CONTROL] = {};
      expect(lookup(name)).toBe('auto');
    });
  });
});
