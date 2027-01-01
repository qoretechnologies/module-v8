// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { existsSync, readdirSync } from 'fs';
import http, { Server } from 'http';
import https from 'https';
import { AddressInfo } from 'net';
import { join } from 'path';

// Example data is asked for with the login of the connection, so its requests go to the service itself. The requests
// of every app are answered by a server on the loopback interface, and their hosts are compared with a list.

/** The service of an app, where the connection does not name its address */
const HOSTS: Record<string, string> = {
  'active-directory': 'graph.microsoft.com',
  airtable: 'api.airtable.com',
  asana: 'app.asana.com',
  attio: 'api.attio.com',
  bamboohr: 'api.bamboohr.com',
  bigml: 'bigml.io',
  brevo: 'api.brevo.com',
  'browse-ai': 'api.browse.ai',
  'business-central': 'api.businesscentral.dynamics.com',
  calendly: 'api.calendly.com',
  canva: 'api.canva.com',
  clickup: 'api.clickup.com',
  coppercrm: 'api.copper.com',
  'facebook-pages': 'graph.facebook.com',
  figma: 'api.figma.com',
  firebase: 'identitytoolkit.googleapis.com',
  firestore: 'firestore.googleapis.com',
  freshdesk: 's.freshdesk.com',
  front: 'api2.frontapp.com',
  helpscout: 'api.helpscout.net',
  hubspot: 'api.hubapi.com',
  jira: 'api.atlassian.com',
  mailchimp: 'us1.api.mailchimp.com',
  monday: 'api.monday.com',
  netsuite: 'a.suitetalk.api.netsuite.com',
  notion: 'api.notion.com',
  odoo: 's.odoo.com',
  'open-weather-map': 'api.openweathermap.org',
  outlook: 'graph.microsoft.com',
  patreon: 'www.patreon.com',
  paypal: 'sandbox.paypal.com',
  pipedrive: 'api.pipedrive.com',
  quickbooks: 'sandbox-quickbooks.api.intuit.com',
  sentry: 'sentry.io',
  serenity: 'api.serenitystar.ai',
  shopify: 's.myshopify.com',
  slack: 'slack.com',
  supabase: 'p.supabase.co',
  'survey-monkey': 'api.surveymonkey.com',
  teams: 'graph.microsoft.com',
  telegram: 'api.telegram.org',
  todoist: 'api.todoist.com',
  trello: 'api.trello.com',
  twilio: 'api.twilio.com',
  webflow: 'api.webflow.com',
  zoom: 'api.zoom.us',
};
const CONNECTION_HOST = 'service.example.com';
const isOwnHost = (app: string, host: string) =>
  host === CONNECTION_HOST ||
  host === HOSTS[app] ||
  (app.startsWith('amazon-') && host.endsWith('.amazonaws.com')) ||
  (app.startsWith('google-') && host.endsWith('.googleapis.com')) ||
  (app === 'youtube' && host.endsWith('.googleapis.com'));

/** The triggers whose example data is static; a function that fails before its request does not belong here */
const STATIC = [
  'amazon-sns: new_message',
  'azure-devops: new_work_item',
  'azure-devops: updated_work_item',
  'contentful: watch_event',
  'esignature: envelope_status_updated',
  'esignature: template_updated',
  'messenger360: new_message',
  'survey-monkey: response_disqualified',
  'typeform: new_form_response',
];

let server: Server;
let port: number;
let hosts: Set<string>;
let count: number;
let accepted: number;
const realFetch = global.fetch;
const realRequest = http.request;

const ANSWER = {
  resource: { uri: 'user', current_organization: 'organization' },
  id: '1',
  data: [],
  items: [],
  results: [],
  records: [],
  value: [],
  fields: {},
  properties: {},
  ok: true,
};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    req.resume().on('end', () => {
      res.statusCode = ++count > accepted ? 403 : 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(ANSWER));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

beforeEach(() => {
  hosts = new Set();
  jest.spyOn(global, 'fetch').mockImplementation((input: any, init?: any) => {
    const url = new URL(input.url ?? input);
    hosts.add(url.host);
    const { agent, dispatcher, ...rest } = init ?? {};
    return realFetch(`http://127.0.0.1:${port}/`, { method: input.method, ...rest });
  });
  for (const client of [http, https]) {
    const request = (...args: any[]) => {
      const { method, hostname, host } = Object.assign(
        {},
        ...args
          .filter((arg) => arg && typeof arg !== 'function')
          .map((arg) => {
            const url = typeof arg === 'string' || arg instanceof URL ? new URL(arg) : undefined;
            return url ? { hostname: url.hostname } : arg;
          })
      );
      hosts.add(hostname ?? host);
      const callback = args.find((arg) => typeof arg === 'function');
      return realRequest({ method, host: '127.0.0.1', port, path: '/' }, callback);
    };
    jest.spyOn(client, 'request').mockImplementation(request as any);
    jest
      .spyOn(client, 'get')
      .mockImplementation(((...args: any[]) => request(...args).end()) as any);
  }
});
afterEach(() => jest.restoreAllMocks());

const OWN = `https://${CONNECTION_HOST}`;
const conn_opts = {
  token: 't',
  key: 'k',
  url: OWN,
  instance_url: OWN,
  username: 'AC1',
  password: 'p',
  subdomain: 's',
  company_domain: 's',
  companyDomain: 's',
  accountSid: 'AC1',
  account_sid: 'AC1',
  authToken: 't',
  spaceId: 's',
  space_id: 's',
  organization: 'o',
  access_key_id: 'k',
  secret_access_key: 's',
  region: 'us-east-1',
  developer_token: 'd',
  oauth2_client_id: 'i',
  oauth2_client_secret: 's',
  oauth2_refresh_token: 'r',
  instance_type: 'sandbox-quickbooks',
  environment: 'sandbox',
  cloud_id: 'c',
  account_id: 'a',
  realm_id: 'r',
  shop: 's',
  projectId: 'p',
  datacenter: 'us1',
  authed_user: { access_token: 't' },
};

/** The options that need a particular value */
const OPTIONS = {
  accountSid: 'AC1',
  city: 'x',
  city_name: 'x',
  cityName: 'x',
  spaceId: 'spaces/x',
};

/** Makes a value for an option */
const value = (option: any): any => {
  if (Array.isArray(option?.allowed_values) && option.allowed_values.length) {
    return option.allowed_values[0].value;
  }
  const type = option?.type;
  const name = String(Array.isArray(type) ? type[0] : (type?.type ?? type)).replace('*', '');
  if (name === 'list') {
    return [type.element_type ? value({ type: type.element_type }) : 'x'];
  }
  if (name === 'hash') {
    return Object.fromEntries(
      Object.entries<any>(type.fields ?? {}).map(([key, field]) => [key, value(field)])
    );
  }
  return /^bool/.test(name) ? true : /^(int|number|float)/.test(name) ? 5 : '7';
};

const apps = readdirSync(join(__dirname, '../apps'), { withFileTypes: true })
  .filter((entry) => existsSync(join(entry.parentPath, entry.name, 'index.ts')))
  .map((entry) => entry.name);
const withoutRequest: string[] = [];

afterEach(() => {
  delete (globalThis as any).window;
});

it.each(apps)(
  '%s asks only its own service for example data',
  async (app) => {
    if (app === 'youtube' || app.startsWith('google-')) {
      // Google's client takes fetch() from a window, if there is one; it cannot load its own in Jest
      (globalThis as any).window = { fetch: (...args: Parameters<typeof fetch>) => fetch(...args) };
    }
    const { default: createApp } = await import(`../apps/${app}`);
    for (const entry of createApp('en').actions) {
      if (typeof entry.get_example_event_data !== 'function') {
        continue;
      }
      const opts = {
        ...Object.fromEntries(
          Object.entries<any>(entry.options ?? {}).map(([key, option]) => [key, value(option)])
        ),
        ...OPTIONS,
      };
      let requests = 0;
      // the service accepts every request, none, or only the first one
      for (accepted of [Infinity, 0, 1]) {
        count = 0;
        await Promise.resolve()
          .then(() => entry.get_example_event_data({ conn_opts, opts }))
          .catch(() => undefined);
        requests += count;
      }
      if (!requests) {
        withoutRequest.push(`${app}: ${entry.action}`);
      }
    }

    expect([...hosts].filter((host) => !isOwnHost(app, host))).toEqual([]);
  },
  15_000
);

it('reached the request of every trigger whose example data is not static', () => {
  expect(withoutRequest.sort()).toEqual(STATIC);
});
