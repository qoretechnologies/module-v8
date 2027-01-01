// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import http, { Server } from 'node:http';
import https from 'node:https';
import { AddressInfo } from 'node:net';
import { checkPathId, encodePathId, idNumber } from '../global/helpers/path-id';
import { appsOfThisFile, eachOf } from './helpers/test-parts';

// The address of every request that deletes, removes, archives, cancels, disables or unpublishes by an ID, and of
// changes through a client library that does not encode an ID, as a server on the loopback interface gets it: an ID is
// one name in it, and an ID that would lead to another address is refused before any request.
// The files delete-path-ids-<number>.test.ts run these tests, each for its share of the apps (see
// helpers/test-parts.ts)

let server: Server;
let liked = false;
let published = false;
// the members of a channel that Microsoft Teams answers with; if not given, the one with the user ID of the filter
let members: unknown;
// the transaction that QuickBooks answers with
let transaction: Record<string, unknown> | undefined;
// its answer to the request that voids the transaction, if that is another one
let voided: unknown;
let port: number;
let requests: string[];
let bodies: string[];

const answer = (method: string, target: string): any => {
  if (/^\/v4\/spreadsheets/.test(target)) {
    return { sheets: [{ properties: { sheetId: 7, title: 'S' } }], values: [['a']], replies: [] };
  }
  if (method === 'GET' && /\/channels\/[^/]*\/members/.test(target)) {
    const user = /eq '(.*)'$/.exec(new URL(target, 'http://x').searchParams.get('$filter') ?? '');
    return members !== undefined
      ? { value: members }
      : { value: [{ id: 'member=1', userId: user?.[1].replace(/''/g, "'") }] };
  }
  if (method === 'GET' && /\/channels\//.test(target)) {
    return { id: 'c', displayName: 'C', membershipType: 'private' };
  }
  if (method === 'POST' && voided !== undefined) {
    return voided;
  }
  if (transaction !== undefined) {
    return transaction;
  }
  if (method === 'POST' && target === '/v1/pages') {
    return { id: 'i', properties: {} };
  }
  if (/^\/v1\/data_sources\//.test(target)) {
    return { properties: { Name: { type: 'title' } } };
  }
  if (/^\/v[\d.]+\/[^/]*\?/.test(target) && /access_token|user_likes/.test(target)) {
    return { id: '1', name: 'P', access_token: 't', user_likes: liked };
  }
  if (/\/records\/query$/.test(target)) {
    return { data: [{ id: { record_id: 'r1' } }] };
  }
  if (method === 'GET' && /\/v1\.0\/users\//.test(target)) {
    return { id: 'u', accountEnabled: true };
  }
  if (/\/_apis\//.test(target)) {
    // Azure DevOps: where the client library finds the list of areas, which is empty, and the work items
    const place = (id: string, area: string, resourceName: string, routeTemplate: string) => ({
      id,
      area,
      resourceName,
      routeTemplate,
      resourceVersion: 3,
      minVersion: '1.0',
      maxVersion: '7.2',
      releasedVersion: '7.1',
    });
    const places = [
      place(
        'e81700f7-3be2-46de-8624-2eb35882fcaa',
        'Location',
        'ResourceAreas',
        '_apis/{resource}'
      ),
      place(
        '72c7ddf8-2cdc-4f60-90cd-ab71c14a399b',
        'wit',
        'workItems',
        '{project}/_apis/{area}/{resource}/{id}'
      ),
    ];
    return method === 'OPTIONS' ? { count: 2, value: places } : { count: 0, value: [] };
  }
  if (published && method === 'GET' && /\/(assets|entries)\//.test(target)) {
    return { sys: { version: 1, publishedVersion: 1 } };
  }
  if (method === 'GET' && /\/assets\//.test(target)) {
    return { sys: { version: 1 }, fields: { file: { 'en-US': { url: '//x' } } } };
  }
  return { sys: { version: 1 }, items: [], data: [], id: '1' };
};

const realFetch = global.fetch;
const realRequest = http.request;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    const parts: Buffer[] = [];
    req.on('data', (part) => parts.push(part));
    req.on('end', () => {
      bodies.push(Buffer.concat(parts).toString());
      // no connection is used again: loading an app can block this process for longer than the server keeps an idle
      // connection, and the next request on it would fail
      res.setHeader('Connection', 'close');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(answer(req.method!, req.url!)));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

beforeEach(() => {
  requests = [];
  bodies = [];
  // every request goes to the server above, whichever client makes it
  jest.spyOn(global, 'fetch').mockImplementation((input: any, init?: any) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const { agent, dispatcher, ...rest } = init ?? {};
    return realFetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, {
      method: input.method,
      ...rest,
    });
  });
  jest.spyOn(https, 'request').mockImplementation(((options: any, callback: any) =>
    realRequest(
      {
        method: options.method,
        path: options.path,
        headers: Object.fromEntries(
          Object.entries(options.headers ?? {}).filter(([name]) => name.toLowerCase() !== 'host')
        ) as any,
        host: '127.0.0.1',
        port,
      },
      callback
    )) as any);
});
afterEach(() => jest.restoreAllMocks());

const conn = {
  token: 't',
  developer_token: 'd',
  key: 'k',
  url: 'https://service.example.com',
  instance_url: 'https://service.example.com',
  username: 'AC1',
  password: 'p',
  realm_id: 'R',
  instance_type: 'quickbooks',
  subdomain: 's',
  company_domain: 's',
  companyDomain: 's',
  access_key_id: 'k',
  secret_access_key: 's',
  accountSid: 'AC1',
  account_sid: 'AC1',
  authToken: 't',
  spaceId: 'sp',
  space_id: 'sp',
  organization: 'o',
};

const run = async (app: string, action: string, opts: Record<string, any>) => {
  const { default: createApp } = await import(`../apps/${app}`);
  const found = createApp('en').actions.find((entry: any) => entry.action === action);
  if (!found) {
    throw new Error(`the app ${app} has no action ${action}`);
  }
  // Google's client takes fetch() from a window, if there is one; it cannot load its own in Jest
  const isGoogle = app.startsWith('google-');
  if (isGoogle) {
    (globalThis as any).window = { fetch: (...args: Parameters<typeof fetch>) => fetch(...args) };
  }
  try {
    return await found.api_function({ space_id: 'sp', ...opts }, {}, { conn_opts: conn, opts });
  } finally {
    if (isGoogle) {
      delete (globalThis as any).window;
    }
  }
};

/** The last request with the method of the expected one: an action can read before or after the change */
const last = (target: string) =>
  requests.filter((request) => request.split(' ')[0] === target.split(' ')[0]).pop();

// an ID, and what it is in the address
const IDS: [string, string][] = [
  ['abc-1_2.x', 'abc-1_2.x'],
  ['anna@example.com:1', 'anna@example.com:1'],
  ['a+b=,;$&c', 'a+b=,;$&c'],
  ['a b', 'a%20b'],
  [' abc ', 'abc'],
  ['a/b', 'a%2Fb'],
  ['a%2Fb', 'a%2Fb'],
  ['a%23b', 'a%23b'],
  ['a?', 'a%3F'],
  ['a#', 'a%23'],
  ['group%2Fproject', 'group%2Fproject'],
  ['a%252Fb', 'a%252Fb'],
  ['a/..b', 'a%2F..b'],
  ['a;..', 'a;..'],
  ['..a;b', '..a;b'],
  ['50%', '50%25'],
  ['a\\b', 'a%5Cb'],
];
// for clients that encode an ID themselves
const LITERAL_IDS: [string, string][] = [
  ['abc-1', 'abc-1'],
  ['a/b', 'a%2Fb'],
  ['a%2Fb', 'a%252Fb'],
  ['a?', 'a%3F'],
  ['a#', 'a%23'],
];
const NUMBER_IDS: [any, string][] = [
  [5, '5'],
  ['12', '12'],
  [' 7 ', '7'],
];
const REFUSED = [
  '',
  '   ',
  '\n',
  '.',
  '..',
  ' .. ',
  // a server or a proxy that decodes these before it resolves "." and ".." gets another address
  '../b',
  '..%2F..%2Fadmin',
  'a%2F..%2Fb',
  'a%2f%2e%2E',
  '..%5Cx',
  'a\\..\\b',
  'a/./b',
  '..;',
  '..;x',
  'a/..%3Bx',
  '..%20',
  '..%09',
];
const REFUSED_NUMBERS = [...REFUSED, 0, -1, 1.5, '0', '-1', '1.5', '1e3', '0x1', 'a', '1/2'];

type TRow = [
  app: string,
  action: string,
  opts: (id: any) => Record<string, any>,
  target: (id: string) => string,
];

const row = (
  app: string,
  action: string,
  opts: (id: any) => Record<string, any>,
  target: (id: string) => string
): TRow => [app, action, opts, target];

// every action that deletes or removes with an ID in the address
const ROWS: TRow[] = [
  row(
    'airtable',
    'delete_record',
    (id) => ({ base_id: 'b', table_id: 't', record_id: id }),
    (id) => `DELETE /v0/b/t/${id}`
  ),
  row(
    'airtable',
    'delete_record',
    (id) => ({ base_id: id, table_id: 't', record_id: 'r' }),
    (id) => `DELETE /v0/${id}/t/r`
  ),
  row(
    'active-campaign',
    'remove_tag_from_contact',
    (id) => ({ contact: '1', tag: id }),
    (id) => `DELETE /api/3/contactTags/${id}`
  ),
  row(
    'active-directory',
    'delete_group',
    (id) => ({ group_id: id }),
    (id) => `DELETE /v1.0/groups/${id}`
  ),
  row(
    'active-directory',
    'delete_user',
    (id) => ({ user_id: id }),
    (id) => `DELETE /v1.0/users/${id}`
  ),
  row(
    'active-directory',
    'remove_user_from_group',
    (id) => ({ group_id: 'g', user_id: id }),
    (id) => `DELETE /v1.0/groups/g/members/${id}/$ref`
  ),
  row(
    'active-directory',
    'remove_user_from_group',
    (id) => ({ group_id: id, user_id: 'u' }),
    (id) => `DELETE /v1.0/groups/${id}/members/u/$ref`
  ),
  row(
    'bamboohr',
    'delete_company_file',
    (id) => ({ file_id: id }),
    (id) => `DELETE /api/gateway.php/s/v1/files/${id}`
  ),
  row(
    'bamboohr',
    'delete_employee_file',
    (id) => ({ employee_id: '1', file_id: id }),
    (id) => `DELETE /api/gateway.php/s/v1/employees/1/files/${id}`
  ),
  row(
    'bamboohr',
    'delete_employee_file',
    (id) => ({ employee_id: id, file_id: '1' }),
    (id) => `DELETE /api/gateway.php/s/v1/employees/${id}/files/1`
  ),
  row(
    'baserow',
    'delete_row',
    (id) => ({ table: id, row: 1 }),
    (id) => `DELETE /api/database/rows/table/${id}/1/`
  ),
  row(
    'canva',
    'delete_image',
    (id) => ({ id }),
    (id) => `DELETE /rest/v1/assets/${id}`
  ),
  row(
    'clickup',
    'delete_task',
    (id) => ({ task: id }),
    (id) => `DELETE /api/v2/task/${id}`
  ),
  row(
    'contentful',
    'delete_asset',
    (id) => ({ asset_id: id }),
    (id) => `DELETE /spaces/sp/environments/master/assets/${id}`
  ),
  row(
    'contentful',
    'delete_entry',
    (id) => ({ entry_id: id }),
    (id) => `DELETE /spaces/sp/environments/master/entries/${id}`
  ),
  row(
    'contentful',
    'delete_content_type',
    (id) => ({ content_type_id: id }),
    (id) => `DELETE /spaces/sp/environments/master/content_types/${id}`
  ),
  row(
    'contentful',
    'archive_asset',
    (id) => ({ asset_id: id, archive: true }),
    (id) => `PUT /spaces/sp/environments/master/assets/${id}/archived`
  ),
  row(
    'contentful',
    'archive_entry',
    (id) => ({ entry_id: id, archive: true }),
    (id) => `PUT /spaces/sp/environments/master/entries/${id}/archived`
  ),
  row(
    'craft',
    'delete_collection_items',
    (id) => ({ collectionId: id, itemIds: ['i'] }),
    (id) => `DELETE /collections/${id}/items`
  ),
  row(
    'firebase',
    'delete_file',
    (id) => ({ project_id: 'p', bucket: id, file_path: 'a/b c' }),
    (id) => `DELETE /storage/v1/b/${id}/o/a%2Fb%20c`
  ),
  row(
    'front',
    'delete_account',
    (id) => ({ accountId: id }),
    (id) => `DELETE /accounts/${id}`
  ),
  row(
    'front',
    'delete_contact',
    (id) => ({ contactId: id }),
    (id) => `DELETE /contacts/${id}`
  ),
  row(
    'front',
    'delete_contact_list',
    (id) => ({ contactListId: id }),
    (id) => `DELETE /contact_lists/${id}`
  ),
  row(
    'front',
    'remove_contact_from_account',
    (id) => ({ accountId: id, contactIds: ['c'] }),
    (id) => `DELETE /accounts/${id}/contacts`
  ),
  row(
    'front',
    'remove_contacts_from_contact_list',
    (id) => ({ contactListId: id, contactIds: ['c'] }),
    (id) => `DELETE /contact_lists/${id}/contacts`
  ),
  row(
    'front',
    'remove_conversation_tag',
    (id) => ({ conversationId: id, tagIds: ['c'] }),
    (id) => `DELETE /conversations/${id}/tags`
  ),
  row(
    'outlook',
    'delete-contact',
    (id) => ({ contactId: id }),
    (id) => `DELETE /v1.0/me/contacts/${id}`
  ),
  row(
    'outlook',
    'delete-event',
    (id) => ({ calendarId: 'c', eventId: id }),
    (id) => `DELETE /v1.0/me/calendars/c/events/${id}`
  ),
  row(
    'outlook',
    'delete-event',
    (id) => ({ calendarId: id, eventId: 'e' }),
    (id) => `DELETE /v1.0/me/calendars/${id}/events/e`
  ),
  row(
    'outlook',
    'manage-email',
    (id) => ({ messageId: id, action: 'delete' }),
    (id) => `DELETE /v1.0/me/messages/${id}`
  ),
  row(
    'outlook',
    'manage-email',
    (id) => ({ messageId: id, action: 'move', targetFolderId: 'f' }),
    (id) => `POST /v1.0/me/messages/${id}/move`
  ),
  row(
    'sendgrid',
    'delete_global_suppression',
    (id) => ({ email: id }),
    (id) => `DELETE /v3/asm/suppressions/global/${id}`
  ),
  row(
    'sendgrid',
    'delete_list',
    (id) => ({ listId: id }),
    (id) => `DELETE /v3/contactdb/lists/${id}`
  ),
  row(
    'sendgrid',
    'remove_contacts_from_list',
    (id) => ({ listId: id, contactIds: ['c'] }),
    (id) => `DELETE /v3/contactdb/lists/${id}/recipients/c`
  ),
  row(
    'sendgrid',
    'remove_contacts_from_list',
    (id) => ({ listId: 'l', contactIds: ['c', id] }),
    (id) => `DELETE /v3/contactdb/lists/l/recipients/${id}`
  ),
  row(
    'survey-monkey',
    'delete_collector',
    (id) => ({ survey_id: 's', collector_id: id }),
    (id) => `DELETE /v3/collectors/${id}`
  ),
  row(
    'survey-monkey',
    'delete_contact',
    (id) => ({ contact_id: id }),
    (id) => `DELETE /v3/contacts/${id}`
  ),
  row(
    'teams',
    'delete-meeting',
    (id) => ({ meetingSource: 'personal', meetingId: id }),
    (id) => `DELETE /v1.0/me/events/${id}`
  ),
  row(
    'teams',
    'delete-meeting',
    (id) => ({ meetingSource: 'team', teamId: id, meetingId: 'm' }),
    (id) => `DELETE /v1.0/groups/${id}/events/m`
  ),
  row(
    'teams',
    'update-channel',
    (id) => ({ teamId: id, channelId: 'c', removeMembers: ['u'] }),
    (id) => `DELETE /v1.0/teams/${id}/channels/c/members/member=1`
  ),
  row(
    'teams',
    'update-channel',
    (id) => ({ teamId: 't', channelId: id, removeMembers: ['u'] }),
    (id) => `DELETE /v1.0/teams/t/channels/${id}/members/member=1`
  ),
  row(
    'todoist',
    'delete_task',
    (id) => ({ task_id: id }),
    (id) => `DELETE /api/v1/tasks/${id}`
  ),
  row(
    'twilio',
    'delete_call',
    (id) => ({ callSid: id }),
    (id) => `DELETE /2010-04-01/Accounts/AC1/Calls/${id}.json`
  ),
  row(
    'twilio',
    'delete_message',
    (id) => ({ messageSid: id }),
    (id) => `DELETE /2010-04-01/Accounts/AC1/Messages/${id}.json`
  ),
  row(
    'twilio',
    'delete_execution',
    (id) => ({ flowSid: id, executionSid: 'e' }),
    (id) => `DELETE /v2/Flows/${id}/Executions/e`
  ),
  row(
    'twilio',
    'delete_execution',
    (id) => ({ flowSid: 'f', executionSid: id }),
    (id) => `DELETE /v2/Flows/f/Executions/${id}`
  ),
  row(
    'typeform',
    'delete_form',
    (id) => ({ form_id: id }),
    (id) => `DELETE /forms/${id}`
  ),
  row(
    'typeform',
    'delete_image',
    (id) => ({ image_id: id }),
    (id) => `DELETE /images/${id}`
  ),
  row(
    'zohocrm',
    'create_record',
    (id) => ({ module: id, properties: { a: 'b' } }),
    (id) => `POST /crm/v8/${id}`
  ),
  row(
    'browse-ai',
    'run_task',
    (id) => ({ robot: id }),
    (id) => `POST /v2/robots/${id}/tasks`
  ),
  row(
    'browse-ai',
    'run_bulk_task',
    (id) => ({ robot: id, title: 't' }),
    (id) => `POST /v2/robots/${id}/bulk-runs`
  ),
  row(
    'zohocrm',
    'delete_record',
    (id) => ({ module: id, record_id: 'r' }),
    (id) => `DELETE /crm/v8/${id}/r`
  ),
  row(
    'zohocrm',
    'delete_record',
    (id) => ({ module: 'Leads', record_id: id }),
    (id) => `DELETE /crm/v8/Leads/${id}`
  ),
  row(
    'active-directory',
    'disable_user',
    (id) => ({ user_id: id }),
    (id) => `PATCH /v1.0/users/${id}`
  ),
  row(
    'active-directory',
    'update_user',
    (id) => ({ user_id: id, accountEnabled: false }),
    (id) => `PATCH /v1.0/users/${id}`
  ),
  row(
    'calendly',
    'cancel_event',
    (id) => ({ event_id: id }),
    (id) => `POST /scheduled_events/${id}/cancellation`
  ),
  row(
    'clickup',
    'update_task',
    (id) => ({ task: id, archived: true }),
    (id) => `PUT /api/v2/task/${id}`
  ),
  row(
    'front',
    'update_conversation',
    (id) => ({ conversationId: id, status: 'deleted' }),
    (id) => `PATCH /conversations/${id}`
  ),
  row(
    'survey-monkey',
    'update_collector',
    (id) => ({ survey_id: 's', collector_id: id, status: 'closed' }),
    (id) => `PATCH /v3/collectors/${id}`
  ),
  row(
    'nocodb',
    'unlink_records',
    (id) => ({ baseId: id, table: 't', linkField: 'f', recordId: 'r', linkedRecordIds: ['1'] }),
    (id) => `DELETE /api/v3/data/${id}/t/links/f/r`
  ),
  row(
    'nocodb',
    'unlink_records',
    (id) => ({ baseId: 'b', table: id, linkField: 'f', recordId: 'r', linkedRecordIds: ['1'] }),
    (id) => `DELETE /api/v3/data/b/${id}/links/f/r`
  ),
  row(
    'nocodb',
    'unlink_records',
    (id) => ({ baseId: 'b', table: 't', linkField: id, recordId: 'r', linkedRecordIds: ['1'] }),
    (id) => `DELETE /api/v3/data/b/t/links/${id}/r`
  ),
  row(
    'nocodb',
    'unlink_records',
    (id) => ({ baseId: 'b', table: 't', linkField: 'f', recordId: id, linkedRecordIds: ['1'] }),
    (id) => `DELETE /api/v3/data/b/t/links/f/${id}`
  ),
];

// the IDs of these apps are whole numbers
const NUMBER_ROWS: TRow[] = [
  row(
    'baserow',
    'delete_row',
    (id) => ({ table: 1, row: id }),
    (id) => `DELETE /api/database/rows/table/1/${id}/`
  ),
  row(
    'helpscout',
    'delete_conversation',
    (id) => ({ conversationId: id }),
    (id) => `DELETE /v2/conversations/${id}`
  ),
  row(
    'helpscout',
    'delete_customer',
    (id) => ({ customerId: id }),
    (id) => `DELETE /v2/customers/${id}`
  ),
  row(
    'coppercrm',
    'delete_company',
    (id) => ({ company_id: id }),
    (id) => `DELETE /developer_api/v1/companies/${id}`
  ),
  row(
    'coppercrm',
    'delete_lead',
    (id) => ({ lead_id: id }),
    (id) => `DELETE /developer_api/v1/leads/${id}`
  ),
  row(
    'coppercrm',
    'delete_opportunity',
    (id) => ({ opportunity_id: id }),
    (id) => `DELETE /developer_api/v1/opportunities/${id}`
  ),
  row(
    'coppercrm',
    'delete_person',
    (id) => ({ person_id: id }),
    (id) => `DELETE /developer_api/v1/people/${id}`
  ),
  row(
    'coppercrm',
    'delete_task',
    (id) => ({ task_id: id }),
    (id) => `DELETE /developer_api/v1/tasks/${id}`
  ),
  row(
    'mautic',
    'delete_company',
    (id) => ({ company: id }),
    (id) => `DELETE /api/companies/${id}/delete`
  ),
  row(
    'mautic',
    'delete_contact',
    (id) => ({ contact: id }),
    (id) => `DELETE /api/contacts/${id}/delete`
  ),
  row(
    'mautic',
    'remove_contact_from_company',
    (id) => ({ company: 1, contact: id }),
    (id) => `POST /api/companies/1/contact/${id}/remove`
  ),
  row(
    'mautic',
    'remove_contact_from_company',
    (id) => ({ company: id, contact: 1 }),
    (id) => `POST /api/companies/${id}/contact/1/remove`
  ),
  row(
    'mautic',
    'remove_contact_from_campaign',
    (id) => ({ campaign: 1, contact: id }),
    (id) => `POST /api/campaigns/1/contact/${id}/remove`
  ),
  row(
    'mautic',
    'remove_contact_from_segment',
    (id) => ({ segment: 1, contact: id }),
    (id) => `POST /api/segments/1/contact/${id}/remove`
  ),
  row(
    'mautic',
    'remove_contact_from_campaign',
    (id) => ({ campaign: id, contact: 1 }),
    (id) => `POST /api/campaigns/${id}/contact/1/remove`
  ),
  row(
    'mautic',
    'remove_contact_from_segment',
    (id) => ({ segment: id, contact: 1 }),
    (id) => `POST /api/segments/${id}/contact/1/remove`
  ),
];

// a slash separates the names in the name of a message
const MESSAGE_ROWS: TRow[] = [
  row(
    'google-chat',
    'delete_message',
    (id) => ({ messageId: `spaces/A/messages/${id}` }),
    (id) => `DELETE /v1/spaces/A/messages/${id}`
  ),
];

const QUICKBOOKS_VOID = ['Invoice', 'Payment', 'SalesReceipt', 'BillPayment'];

// actions that change something through a client library that does not encode an ID; the ID of the last request
const CLIENT_ROWS: TRow[] = [
  row(
    'airtable',
    'create_record',
    (id) => ({ base_id: id, table_id: 't', a: 'b' }),
    (id) => `POST /v0/${id}/t/`
  ),
  row(
    'contentful',
    'publish_asset',
    (id) => ({ asset_id: id, version: 1 }),
    (id) => `PUT /spaces/sp/environments/master/assets/${id}/published`
  ),
  row(
    'contentful',
    'unpublish_asset',
    (id) => ({ asset_id: id }),
    (id) => `DELETE /spaces/sp/environments/master/assets/${id}/published`
  ),
  row(
    'contentful',
    'update_asset',
    (id) => ({ asset_id: id, title: 'a', fields: { a: 'b' } }),
    (id) => `PUT /spaces/sp/environments/master/assets/${id}`
  ),
  row(
    'contentful',
    'publish_entry',
    (id) => ({ entry_id: id }),
    (id) => `PUT /spaces/sp/environments/master/entries/${id}/published`
  ),
  row(
    'contentful',
    'unpublish_entry',
    (id) => ({ entry_id: id }),
    (id) => `DELETE /spaces/sp/environments/master/entries/${id}/published`
  ),
  row(
    'contentful',
    'update_entry',
    (id) => ({ entry_id: id, fields: { a: 'b' } }),
    (id) => `PUT /spaces/sp/environments/master/entries/${id}`
  ),
  row(
    'contentful',
    'update_content_type',
    (id) => ({ content_type_id: id, name: 'a' }),
    (id) => `PUT /spaces/sp/environments/master/content_types/${id}`
  ),
  row(
    'contentful',
    'activate_content_type',
    (id) => ({ content_type_id: id }),
    (id) => `PUT /spaces/sp/environments/master/content_types/${id}/published`
  ),
  row(
    'contentful',
    'deactivate_content_type',
    (id) => ({ content_type_id: id }),
    (id) => `DELETE /spaces/sp/environments/master/content_types/${id}/published`
  ),
  row(
    'contentful',
    'unpublish_entry',
    (id) => ({ entry_id: 'e', space_id: id }),
    (id) => `DELETE /spaces/${id}/environments/master/entries/e/published`
  ),
  row(
    'contentful',
    'delete_asset',
    (id) => ({ asset_id: 'a', space_id: id }),
    (id) => `DELETE /spaces/${id}/environments/master/assets/a`
  ),
  row(
    'contentful',
    'delete_entry',
    (id) => ({ entry_id: 'e', space_id: id }),
    (id) => `DELETE /spaces/${id}/environments/master/entries/e`
  ),
  row(
    'contentful',
    'unpublish_asset',
    (id) => ({ asset_id: 'a', space_id: id }),
    (id) => `DELETE /spaces/${id}/environments/master/assets/a/published`
  ),
  row(
    'contentful',
    'deactivate_content_type',
    (id) => ({ content_type_id: 'c', space_id: id }),
    (id) => `DELETE /spaces/${id}/environments/master/content_types/c/published`
  ),
  row(
    'contentful',
    'delete_field_from_content_type',
    (id) => ({ content_type_id: id, field_id: 'f' }),
    (id) => `GET /spaces/sp/environments/master/content_types/${id}`
  ),
  row(
    'quickbooks',
    'create_invoice_from_estimate',
    (id) => ({ estimate_id: id }),
    (id) => `GET /v3/company/R/estimate/${id}?`
  ),
  ...QUICKBOOKS_VOID.map((type) =>
    row(
      'quickbooks',
      'void_transaction',
      (id) => ({ transaction_type: type, transaction_id: id }),
      // the client voids the transaction that it reads by this address
      (id) => `GET /v3/company/R/${type.toLowerCase()}/${id}?`
    )
  ),
  row(
    'twilio',
    'create_execution',
    (id) => ({ flowSid: id, to: '+1', from: '+2' }),
    (id) => `POST /v2/Flows/${id}/Executions`
  ),
  row(
    'twilio',
    'update_execution',
    (id) => ({ flowSid: 'f', executionSid: id, status: 'ended' }),
    (id) => `POST /v2/Flows/f/Executions/${id}`
  ),
  row(
    'twilio',
    'update_execution',
    (id) => ({ flowSid: id, executionSid: 'e', status: 'ended' }),
    (id) => `POST /v2/Flows/${id}/Executions/e`
  ),
];

// the client refuses ".." in an address, also when it is encoded
const NOTION_ROWS: TRow[] = [
  row(
    'notion',
    'append_to_page',
    (id) => ({ page_id: id, content: 'a' }),
    (id) => `PATCH /v1/blocks/${id}/children`
  ),
  row(
    'notion',
    'update_database_item',
    (id) => ({ data_source_id: 'd', item_id: id, properties: { Name: 'a' } }),
    (id) => `PATCH /v1/pages/${id}`
  ),
];

// the client libraries of these apps encode an ID themselves
const LITERAL_ROWS: TRow[] = [
  row(
    'airtable',
    'create_record',
    (id) => ({ base_id: 'b', table_id: id, a: 'b' }),
    (id) => `POST /v0/b/${id}/`
  ),
  row(
    'airtable',
    'delete_record',
    (id) => ({ base_id: 'b', table_id: id, record_id: 'r' }),
    (id) => `DELETE /v0/b/${id}/r`
  ),
  row(
    'brevo',
    'delete_contact',
    (id) => ({ identifier: id }),
    (id) => `DELETE /v3/contacts/${id}`
  ),
  row(
    'brevo',
    'delete_company',
    (id) => ({ companyId: id }),
    (id) => `DELETE /v3/companies/${id}`
  ),
  row(
    'brevo',
    'delete_deal',
    (id) => ({ dealId: id }),
    (id) => `DELETE /v3/crm/deals/${id}`
  ),
  row(
    'azure-devops',
    'delete_work_item',
    (id) => ({ id }),
    (id) => `DELETE /o/_apis/wit/workItems/${id}`
  ),
  row(
    'firebase',
    'delete_file',
    (id) => ({ project_id: 'p', bucket: 'b', file_path: id }),
    (id) => `DELETE /storage/v1/b/b/o/${id}`
  ),
  row(
    'google-tasks',
    'delete_task_list',
    (id) => ({ id }),
    (id) => `DELETE /tasks/v1/users/@me/lists/${id}`
  ),
  row(
    'google-tasks',
    'delete_task',
    (id) => ({ taskList: 'l', task: id }),
    (id) => `DELETE /tasks/v1/lists/l/tasks/${id}`
  ),
  row(
    'google-tasks',
    'clear_completed_tasks',
    (id) => ({ taskList: id }),
    (id) => `POST /tasks/v1/lists/${id}/clear`
  ),
  row(
    'webflow',
    'delete_item',
    (id) => ({ site: 's', collection: id, item: 'i' }),
    (id) => `DELETE /v2/collections/${id}/items/i`
  ),
  row(
    'webflow',
    'delete_item',
    (id) => ({ site: 's', collection: 'c', item: id }),
    (id) => `DELETE /v2/collections/c/items/${id}`
  ),
  row(
    'amazon-cloudfront',
    'update_distribution_status',
    (id) => ({ distribution_id: id, enabled: false }),
    (id) => `GET /2020-05-31/distribution/${id}/config`
  ),
  row(
    'webflow',
    'update_item',
    (id) => ({ site: 's', collection: id, item: 'i', isArchived: true }),
    (id) => `PATCH /v2/collections/${id}/items/i`
  ),
  row(
    'webflow',
    'update_item',
    (id) => ({ site: 's', collection: 'c', item: id, isArchived: true }),
    (id) => `PATCH /v2/collections/c/items/${id}`
  ),
];

/** The tests that need no app */
const NO_APP = '';
const ALL_ROWS = [ROWS, CLIENT_ROWS, NOTION_ROWS, MESSAGE_ROWS, LITERAL_ROWS, NUMBER_ROWS].flat();
const OTHER_APPS = ['facebook-pages', 'google-sheets', NO_APP];
// an app takes time to load, and then for each of its rows
const mine = appsOfThisFile(
  Object.fromEntries(
    [...ALL_ROWS.map(([app]) => app), ...OTHER_APPS].map((app) => [
      app,
      3 + ALL_ROWS.filter((entry) => entry[0] === app).length,
    ])
  )
);
const none = Object.assign(() => undefined, { each: () => () => undefined });
/** describe() for the tests of an app, if this file has them */
const testsOf = (
  app: string
): Pick<jest.Describe, 'each'> & ((name: string, body: () => void) => void) => {
  if (!ALL_ROWS.some(([name]) => name === app) && !OTHER_APPS.includes(app)) {
    throw new Error(`OTHER_APPS needs the app ${app}: no file has its tests`);
  }
  return mine.has(app) ? describe : (none as unknown as jest.Describe);
};

testsOf(NO_APP)('encodePathId()', () => {
  it.each(IDS)('%j is %j', (id, expected) => expect(encodePathId(id, 'id')).toBe(expected));

  it.each([
    [5, '5'],
    [0, '0'],
    [10n, '10'],
  ])('takes the number %s', (id, expected) => expect(encodePathId(id, 'id')).toBe(expected));

  it.each([
    ...REFUSED,
    '%2e',
    '%2E%2e',
    '.%2E',
    undefined,
    null,
    {},
    [],
    ['a'],
    true,
    NaN,
    Infinity,
    '\ud800',
  ])('refuses %j', (id) => {
    class OwnError extends Error {}
    expect(() => encodePathId(id, 'the_id', OwnError)).toThrow(OwnError);
    expect(() => encodePathId(id, 'the_id', OwnError)).toThrow(/"the_id"/);
  });

  it('is not applied twice to different effect', () => {
    for (const [id] of IDS) {
      const once = encodePathId(id, 'id');
      expect(encodePathId(once, 'id')).toBe(once);
    }
  });

  it('checkPathId() returns the ID as it is', () => {
    expect(checkPathId(' a/b ', 'id')).toBe(' a/b ');
    for (const id of REFUSED) {
      expect(() => checkPathId(id, 'id')).toThrow(/"id"/);
    }
  });
});

testsOf(NO_APP)('idNumber()', () => {
  it.each([
    [5, 5],
    ['5', 5],
    [' 12 ', 12],
    ['007', 7],
    [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
  ])('%j is %j', (id, expected) => expect(idNumber(id, 'id')).toBe(expected));

  it.each([
    ...REFUSED_NUMBERS,
    undefined,
    null,
    {},
    [],
    [5],
    true,
    NaN,
    Infinity,
    // these are not exact: the request would have another number
    '9007199254740993',
    Number.MAX_SAFE_INTEGER + 1,
  ])('refuses %j', (id) => {
    class OwnError extends Error {}
    expect(() => idNumber(id, 'the_id', OwnError)).toThrow(OwnError);
    expect(() => idNumber(id, 'the_id', OwnError)).toThrow(/"the_id" needs an ID, a whole number/);
  });
});

testsOf('brevo').each([
  ['delete_list', 'DELETE /v3/contacts/lists/7'],
  ['remove_contacts_from_list', 'POST /v3/contacts/lists/7/contacts/remove'],
])('Brevo: %s', (action, target) => {
  const change = (listId: unknown) => run('brevo', action, { listId, emails: ['a@example.com'] });

  it('sends the request for a list', async () => {
    // an answer that the action cannot use does not matter here
    await change(7).catch(() => undefined);
    expect(requests).toEqual([target]);
  });

  it.each(REFUSED)('refuses the list %j before any request', async (listId) => {
    await expect(change(listId)).rejects.toThrow();
    expect(requests).toEqual([]);
  });
});

testsOf('azure-devops')('Azure DevOps: the project of a work item', () => {
  const remove = (project?: string) =>
    run('azure-devops', 'delete_work_item', { id: 5, project }).catch((error) => ({ error }));

  it.each([
    [undefined, ''],
    ['', ''],
    ['My project', '/My%20project'],
    ['a/b', '/a%2Fb'],
  ])('%j', async (project, name) => {
    await remove(project);
    expect(last('DELETE')).toBe(`DELETE /o${name}/_apis/wit/workItems/5`);
  });

  it.each(['  ', '.', '..'])('refuses %j before any request', async (project) => {
    expect(await remove(project)).toHaveProperty('error');
    expect(requests).toEqual([]);
  });
});

describe.each([
  ['an ID', ROWS, IDS, REFUSED],
  ['an ID that the client does not encode', CLIENT_ROWS, IDS, REFUSED],
  ['an ID for Notion', NOTION_ROWS, IDS.filter(([id]) => !id.includes('..')), REFUSED],
  ['a message ID', MESSAGE_ROWS, IDS.filter(([id]) => !id.includes('/')), REFUSED],
  ['an ID that the client encodes', LITERAL_ROWS, LITERAL_IDS, REFUSED],
  ['an ID that is a number', NUMBER_ROWS, NUMBER_IDS, REFUSED_NUMBERS],
])('the address with %s', (_kind, rows, ids, refused) => {
  eachOf(
    describe,
    rows.filter(([app]) => mine.has(app))
  )('%s %s', (app, action, opts, target) => {
    it(`${target('<id>')}: the ID is one name`, async () => {
      const got: Record<string, string | undefined> = {};
      for (const [id] of ids) {
        requests = [];
        // an answer that the action cannot use does not matter here
        await run(app, action, opts(id)).catch(() => undefined);
        got[id] = last(target(id));
      }
      expect(got).toEqual(Object.fromEntries(ids.map(([id, name]) => [id, target(name)])));
    });

    it(`${target('<id>')}: refuses what is no ID before any request`, async () => {
      for (const id of refused) {
        const result = await run(app, action, opts(id)).catch((error) => ({
          error: String(error),
        }));
        // not because there is no such action
        expect(String(result?.error)).not.toMatch(/has no action/);
        expect({ id, requests, error: !!result?.error }).toEqual({ id, requests: [], error: true });
      }
    });
  });
});

testsOf('google-chat')('Google Chat: the name of a message', () => {
  it.each([
    'spaces/A',
    'B',
    'spaces/A/messages',
    'spaces/A/messages/',
    'spaces/../messages/B',
    'spaces/A/members/B',
    'spaces/A/messages/B/x',
    'spaces/A/messages/../B',
  ])('refuses %j before any request', async (messageId) => {
    for (const action of ['get_message', 'delete_message']) {
      await expect(run('google-chat', action, { messageId })).rejects.toThrow(
        /messageId|full name/
      );
    }
    expect(requests).toEqual([]);
  });
});

testsOf('teams')('Microsoft Teams: the member that is removed from a channel', () => {
  const FIELD = 'microsoft.graph.aadUserConversationMember/userId eq ';
  const remove = (...removeMembers: string[]) =>
    run('teams', 'update-channel', { teamId: 't', channelId: 'c', removeMembers });
  const deletes = () => requests.filter((request) => request.startsWith('DELETE'));

  afterEach(() => {
    members = undefined;
  });

  // the text that the server gets, and what it reads in it
  it.each([
    ["x' or 'a' eq 'a", "x''%20or%20''a''%20eq%20''a", "x'' or ''a'' eq ''a"],
    [
      'x%27 or %27a%27 eq %27a',
      'x%2527%20or%20%2527a%2527%20eq%20%2527a',
      'x%27 or %27a%27 eq %27a',
    ],
    ['x&$top=1', 'x%26%24top%3D1', 'x&$top=1'],
    ['x#y+z', 'x%23y%2Bz', 'x#y+z'],
    ['x%2527', 'x%252527', 'x%2527'],
    [' 0f0a1b2c-1111-4222-8333-444455556666 ', '0f0a1b2c-1111-4222-8333-444455556666', undefined],
  ])('%j is looked up as one text', async (id, sent, read) => {
    members = [];
    await remove(id);
    const query = requests[1].slice(requests[1].indexOf('?') + 1);
    expect(query.replaceAll('%27', "'")).toBe(`$filter=${FIELD.replaceAll(' ', '%20')}'${sent}'`);
    expect([...new URLSearchParams(query)]).toEqual([['$filter', `${FIELD}'${read ?? sent}'`]]);
    expect(deletes()).toEqual([]);
  });

  it('is the one with the given user ID', async () => {
    members = [{ id: 'M1', userId: 'ABC-1' }];
    expect(await remove('abc-1')).toMatchObject({ removedMembers: ['abc-1'] });
    expect(deletes()).toEqual(['DELETE /v1.0/teams/t/channels/c/members/M1']);
  });

  it('is left out if the service finds none', async () => {
    members = [];
    expect(await remove('u')).toMatchObject({ success: true, removedMembers: [] });
    expect(deletes()).toEqual([]);
  });

  it.each([
    ['another member', [{ id: 'M1', userId: 'other' }]],
    ['a member without a user ID', [{ id: 'M1' }]],
    [
      'the member twice',
      [
        { id: 'M1', userId: 'u' },
        { id: 'M2', userId: 'u' },
      ],
    ],
  ])('nobody is removed if the service answers with %s', async (_name, answered) => {
    members = answered;
    await expect(remove('u', 'v')).rejects.toThrow(
      /search for the member u .* not removed \(members added: 0, members removed: 0\)/
    );
    expect(requests).toHaveLength(2);
  });

  it('an answer without a user ID is not the member "undefined"', async () => {
    members = [{ id: 'M1' }];
    await expect(remove('undefined')).rejects.toThrow('1 members, 0 of them with this user ID');
    expect(deletes()).toEqual([]);
  });

  it.each([null, {}, 'u'])('nobody is removed if the list of members is %j', async (answered) => {
    members = answered;
    await expect(remove('u', 'v')).rejects.toThrow(
      /search for the member u without a list of members; .* \(members added: 0, members removed: 0\)/
    );
    expect(requests).toHaveLength(2);
  });

  it('is found among others', async () => {
    members = [
      { id: 'M1', userId: 'other' },
      { id: 'M2', userId: 'u' },
    ];
    await remove('u');
    expect(deletes()).toEqual(['DELETE /v1.0/teams/t/channels/c/members/M2']);
  });
});

testsOf('quickbooks')('QuickBooks: the transaction that is voided', () => {
  const voidOne = (transaction_type: string) =>
    run('quickbooks', 'void_transaction', { transaction_type, transaction_id: ' 7 ' });
  // the random ID of a request is left out
  const sent = () => requests.map((request) => request.replace(/&?requestid=[^&]*/, ''));

  afterEach(() => {
    transaction = undefined;
    voided = undefined;
  });

  // the answer has no certain mark of a voided transaction, so its record is the result, whatever it says
  it.each(['Payment', 'SalesReceipt'])(
    'a %s is read, and then updated with "include=void"',
    async (type) => {
      transaction = { [type]: { Id: '7', SyncToken: '0', TotalAmt: 5 } };
      expect(await voidOne(type)).toEqual({ Id: '7', SyncToken: '0', TotalAmt: 5 });
      const address = `/v3/company/R/${type.toLowerCase()}`;
      expect(sent()).toEqual([
        `GET ${address}/7?`,
        `POST ${address}?operation=update&include=void`,
      ]);
      expect(bodies.map((body) => body && JSON.parse(body))).toEqual([
        '',
        { Id: '7', SyncToken: '0', sparse: true },
      ]);
    }
  );

  it.each(['Invoice', 'BillPayment'])(
    'a %s is read and sent back with "operation=void"',
    async (type) => {
      transaction = { [type]: { Id: '7', SyncToken: '0', TotalAmt: 5 } };
      expect(await voidOne(type)).toEqual({ Id: '7', SyncToken: '0', TotalAmt: 5 });
      const address = `/v3/company/R/${type.toLowerCase()}`;
      expect(sent()).toEqual([`GET ${address}/7?`, `POST ${address}?operation=void`]);
      // the client library sends the whole answer, with the headers that it adds
      expect(JSON.parse(bodies[1])).toEqual({
        ...transaction,
        specialHeaders: expect.any(Object),
      });
    }
  );

  it.each(['Invoice', 'Payment', 'SalesReceipt', 'BillPayment'])(
    'a %s is voided with a request that has an ID',
    async (type) => {
      transaction = { [type]: { Id: '7', SyncToken: '0' } };
      await voidOne(type);
      expect(requests[1]).toMatch(
        /^POST .*[?&]requestid=[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
      );
    }
  );

  it.each(
    ['Invoice', 'Payment', 'SalesReceipt', 'BillPayment'].flatMap((type) => [
      [type, {}],
      [type, { [type]: null }],
    ])
  )('a %s is not reported as voided after the answer %j', async (type, answered) => {
    transaction = { [type as string]: { Id: '7', SyncToken: '0' } };
    voided = answered;
    await expect(voidOne(type as string)).rejects.toThrow(
      new RegExp(`^QuickBooks did not confirm that the ${type} was voided; check it in QuickBooks`)
    );
    expect(requests).toHaveLength(2);
  });

  it.each(['Invoice', 'Payment', 'SalesReceipt', 'BillPayment'])(
    'a %s is not reported as voided after an answer that has no data',
    async (type) => {
      transaction = { [type]: { Id: '7', SyncToken: '0' } };
      voided = null;
      await expect(voidOne(type)).rejects.toThrow(
        `Failed to void ${type}: The service didn't confirm the request. It may have been carried out`
      );
      expect(requests).toHaveLength(2);
    }
  );

  it.each([{}, { Payment: null }, { Payment: { Id: '7' } }, { Payment: { SyncToken: '0' } }])(
    'nothing is voided if the service answers the read with %j',
    async (answered) => {
      transaction = answered;
      await expect(voidOne('Payment')).rejects.toThrow(
        /^Failed to void Payment: .*without the ID and the version/
      );
      expect(sent()).toEqual(['GET /v3/company/R/payment/7?']);
    }
  );
});

testsOf('active-directory')('Active Directory: the user that is added to a group', () => {
  // the body names the user by an address, in which the ID is one name
  it.each([
    ['0f0a1b2c-1111-4222-8333-444455556666', '0f0a1b2c-1111-4222-8333-444455556666'],
    ['anna@example.com', 'anna@example.com'],
    ['a/b?c', 'a%2Fb%3Fc'],
  ])('%s', async (userId, name) => {
    await run('active-directory', 'add_user_to_group', { group_id: 'g', user_id: userId });
    const [, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(requests).toEqual(['POST /v1.0/groups/g/members/$ref']);
    expect(JSON.parse(init.body)).toEqual({
      '@odata.id': `https://graph.microsoft.com/v1.0/users/${name}`,
    });
  });
});

testsOf('contentful')('Contentful: a published item is unpublished before it is deleted', () => {
  beforeEach(() => {
    published = true;
  });
  afterEach(() => {
    published = false;
  });

  it.each([
    ['delete_asset', 'asset_id', 'assets'],
    ['delete_entry', 'entry_id', 'entries'],
  ])('%s: the ID is one name in every request', async (action, option, items) => {
    for (const [id, name] of IDS) {
      requests = [];
      await run('contentful', action, { [option]: id });
      const address = `/spaces/sp/environments/master/${items}/${name}`;
      expect(requests).toEqual([
        `GET ${address}`,
        `DELETE ${address}/published`,
        `DELETE ${address}`,
      ]);
    }
  });
});

testsOf('contentful')('Contentful: the environment', () => {
  const unpublish = (environment_id?: string) =>
    run('contentful', 'unpublish_entry', { entry_id: 'e', environment_id });

  it.each([
    [undefined, 'master'],
    ['dev', 'dev'],
    ['a/b', 'a%2Fb'],
  ])('%j is %s', async (environment, name) => {
    await unpublish(environment);
    expect(requests).toEqual([`DELETE /spaces/sp/environments/${name}/entries/e/published`]);
  });

  it('is one name for a delete too', async () => {
    await run('contentful', 'delete_asset', { asset_id: 'a', environment_id: 'master#' });
    expect(requests.at(-1)).toBe('DELETE /spaces/sp/environments/master%23/assets/a');
  });

  it.each(['', '  ', '.', '..', '../../b'])(
    'refuses %j before any request',
    async (environment) => {
      await expect(unpublish(environment)).rejects.toThrow(/"environment_id"/);
      expect(requests).toEqual([]);
    }
  );
});

testsOf('facebook-pages').each([
  ['like_comment', 'like'],
  ['like_comment', 'unlike'],
  ['reply_to_comment', undefined],
])('Facebook: %s, %s', (name, action) => {
  const act = (comment_id: string, page_id = 'p') =>
    run('facebook-pages', name, {
      page_id,
      post_id: 'o',
      comment_id,
      ...(action ? { action } : { message: 'a' }),
    });
  const paths = () => requests.map((r) => r.split(' ')[1].replace(/^\/v[\d.]+\/|\?.*$/g, ''));

  afterEach(() => {
    liked = false;
  });

  it('the comment and the page are one name each', async () => {
    // only a comment that is liked can be unliked
    liked = action === 'unlike';
    await act('a/c', 'p?').catch(() => undefined);
    expect(paths().slice(0, 2)).toEqual(['p%3F', 'a%2Fc']);
    // the client takes the ID for the change from the answer
    expect(paths()[2]).toMatch(/^1\/(likes|comments)$/);
  });

  it.each(REFUSED)('refuses the comment %j before any request', async (comment) => {
    await expect(act(comment)).rejects.toThrow();
    expect(requests).toEqual([]);
  });
});

testsOf('facebook-pages')('Facebook: create a post', () => {
  const post = (page_id: string) =>
    run('facebook-pages', 'create_page_post', { page_id, message: 'm' });

  it('the page is one name in every request', async () => {
    await post('a/p?').catch(() => undefined);
    const paths = requests.map((r) => r.replace(/\/v[\d.]+\/|\?.*$/g, ''));
    expect(paths.slice(0, 2)).toEqual(['GET a%2Fp%3F', 'POST a%2Fp%3F/feed']);
  });

  it.each(REFUSED)('refuses the page %j before any request', async (page) => {
    await expect(post(page)).rejects.toThrow();
    expect(requests).toEqual([]);
  });
});

testsOf('notion')('Notion: create a database item', () => {
  const create = (data_source_id: string) =>
    run('notion', 'create_database_item', { data_source_id, properties: { Name: 'a' } });

  it.each(IDS.filter(([id]) => !id.includes('..')))(
    'reads the data source %j as %j',
    async (id, expected) => {
      await create(id);
      expect(requests).toEqual([`GET /v1/data_sources/${expected}`, 'POST /v1/pages']);
    }
  );

  it('sends nothing for a data source with two dots, which the client library refuses', async () => {
    await expect(create('a..b')).rejects.toThrow('path traversal');
    expect(requests).toEqual([]);
  });

  it.each(REFUSED)('refuses the data source %j before any request', async (id) => {
    await expect(create(id)).rejects.toThrow();
    expect(requests).toEqual([]);
  });
});

testsOf('google-sheets')('Google Sheets: the rows and the sheet', () => {
  const sheet = { spreadsheet_id: 'D', sheet_id: '7' };
  const changes = () => requests.filter((request) => request.startsWith('POST'));

  it('delete_row has no default for the row', async () => {
    const { default: createApp } = await import('../apps/google-sheets');
    const found: any = createApp('en').actions.find((entry: any) => entry.action === 'delete_row');
    expect(found.options.row_index).toMatchObject({ type: 'integer', required: true });
    expect(found.options.row_index).not.toHaveProperty('default_value');
  });

  it.each([undefined, null, '', 'abc', '5', {}, 0, -1, 1.5, NaN])(
    'refuses the row %j',
    async (row) => {
      await expect(
        run('google-sheets', 'delete_row', { ...sheet, row_index: row })
      ).rejects.toThrow(/row/);
      for (const action of ['clear_spreadsheet_rows', 'format_spreadsheet_rows']) {
        await expect(
          run('google-sheets', action, { ...sheet, rows: [5, row], bold: true })
        ).rejects.toThrow(/A row number/);
      }
      expect(requests).toEqual([]);
    }
  );

  it.each(['abc', '   ', '7abc', '8'])('changes nothing for the sheet %j', async (sheet_id) => {
    const opts = { ...sheet, sheet_id, row_index: 5, rows: [5], bold: true };
    for (const action of ['delete_row', 'clear_spreadsheet_rows', 'format_spreadsheet_rows']) {
      await expect(run('google-sheets', action, opts)).rejects.toThrow(/sheet with ID/i);
    }
    expect(requests.length).toBe(3);
    expect(changes()).toEqual([]);
  });

  it('changes the row that is given', async () => {
    const opts = { ...sheet, row_index: 5, rows: [1, 5], bold: true };
    await expect(run('google-sheets', 'delete_row', opts)).resolves.toMatchObject({
      success: true,
      sheet_title: 'S',
      deleted_row_index: 5,
    });
    await run('google-sheets', 'clear_spreadsheet_rows', opts);
    await run('google-sheets', 'format_spreadsheet_rows', opts);
    expect(changes().length).toBe(3);
  });
});
