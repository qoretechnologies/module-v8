// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import axios from 'axios';
import { Page } from 'facebook-nodejs-business-sdk';
import { ActionsCatalogue, CATALOGUE_PROTOCOL_VERSION } from '../ActionsCatalogue';
import * as activeDirectory from '../apps/active-directory/helpers/constants';
import * as googleSheets from '../apps/google-sheets/helpers/constants';
import * as polling from '../global/helpers/event-triggers';

// A trigger that uses a polling helper delivers each item as an event of its own: the fields that it declares are the
// fields of one item, and not of the list that the service answers with

jest.mock('../global/helpers/event-triggers', () => ({
  ...jest.requireActual('../global/helpers/event-triggers'),
  pollCreatedItemsForTrigger: jest.fn(async () => undefined),
  pollUpdatedItemsForTrigger: jest.fn(async () => undefined),
}));

type TValues = Record<string, any>;

/** The triggers with a polling loop of their own, see single-poll-triggers.test.ts */
const OWN_LOOPS = [
  'Mailchimp.email_opened',
  'Mailchimp.new_subscriber',
  'Mailchimp.new_unsubscriber',
  'OpenWeatherMap.temperature_threshold',
  'OpenWeatherMap.weather_condition_change',
  'Slack.app_mention',
  'Slack.new_message',
];

/** The keys of items that have the event beside the key: the helper reads the key, and the event does not have it */
const OUTSIDE_OF_EVENT = ['Slack.channel_created: uniqueField id'];

/** The triggers whose fields depend on their options, or whose declaration names no fields */
const WITHOUT_FIELDS = [
  'Airtable.new_record',
  'Airtable.updated_record',
  'BigMl.new_resource',
  'Todoist.new_completed_task',
];

const triggers: TValues[] = [];
const { pollCreatedItemsForTrigger, pollUpdatedItemsForTrigger } = polling as unknown as Record<
  string,
  jest.Mock
>;

beforeAll(() => {
  const catalogue = new ActionsCatalogue();
  catalogue.initializeCatalogue();
  catalogue.loadAllNewApps();
  catalogue.registerAppActions({
    getCatalogueProtocolVersion: () => CATALOGUE_PROTOCOL_VERSION,
    registerDiscoveryInventory: () => undefined,
    registerApp: () => undefined,
    registerExistingApp: () => undefined,
    registerOrSkipApp: (_folder: string, register: () => void) => register(),
    registerOrSkipExistingApp: (_name: string, register: () => void) => register(),
    registerAction: (action: TValues) => {
      if (action.event_function) {
        triggers.push(action);
      }
    },
  });
  // Google's libraries use the fetch function of a window, if there is one
  (global as TValues).window = { fetch: (...args: Parameters<typeof fetch>) => fetch(...args) };
});
afterAll(() => {
  delete (global as TValues).window;
});

beforeEach(() => {
  pollCreatedItemsForTrigger.mockReset();
  pollUpdatedItemsForTrigger.mockReset();
});
afterEach(() => jest.restoreAllMocks());

const nameOf = ({ app, action }: TValues) => `${app}.${action}`;
const getTrigger = (name: string) => triggers.find((trigger) => nameOf(trigger) === name)!;

/** Answers of the services that a trigger asks before its first poll */
const ANSWERS: [RegExp, TValues][] = [
  [/api\.calendly\.com\/users\/me/, { resource: { current_organization: 'organization' } }],
  [/forms\.googleapis\.com/, {}],
  [/api\.notion\.com/, { object: 'data_source', properties: {} }],
  [/slack\.com\/api\/auth\.test/, { ok: true, user_id: 'U1' }],
  [
    /youtube\.googleapis\.com/,
    { items: [{ contentDetails: { relatedPlaylists: { uploads: 'uploads' } } }] },
  ],
];

/** Values that have to have a form of their own; all others are a text */
const VALUES: Record<string, { conn_opts?: TValues; opts?: TValues }> = {
  'Brevo.new_company': { opts: { linkedContactsId: 7 } },
  'Brevo.new_contact': { opts: { listIds: [7] } },
  'Brevo.new_deal': { opts: { linkedContactsId: [7] } },
  'GoogleAds.new_lead_form_submission': {
    conn_opts: { login_customer_id: '1234567890' },
    opts: {
      customer_id: '1234567890',
      campaign_id: '1',
      ad_group_id: '2',
      ad_id: '3',
      criterion_id: '4',
      budget_id: '5',
      strategy_id: '6',
      conversion_action_id: '7',
      user_list_id: '8',
    },
  },
  'GoogleChat.new_message': { opts: { spaceId: 'spaces/fixture' } },
  'Notion.new_database_item': { opts: { filter_properties: {} } },
  'Notion.updated_database_item': { opts: { filter_properties: {} } },
  'Odoo.new_lead': { opts: { user_id: 8, tag_ids: [9] } },
  'Odoo.new_purchase_order': { opts: { partner_id: 7 } },
  'Odoo.new_sale_order': { opts: { partner_id: 7 } },
  'Odoo.new_transfer': { opts: { partner_id: 7 } },
  'Odoo.updated_lead': { opts: { user_id: 8, tag_ids: [9] } },
  'Odoo.updated_purchase_order': { opts: { partner_id: 7 } },
  'Odoo.updated_sale_order': { opts: { partner_id: 7 } },
  'Odoo.updated_transfer': { opts: { partner_id: 7 } },
  'Slack.new_reaction': { conn_opts: { authed_user: { access_token: 'fixture' } } },
};

/** An object that has every property, with a text as its value unless another one is given */
const anyValues = (values: TValues = {}): TValues =>
  new Proxy(values, {
    get: (target, key) => (key in target ? target[key as string] : 'fixture'),
    has: () => true,
  });

/** Runs the event function of a trigger up to its polling helper, and returns what the helper gets */
const getPolls = async (trigger: TValues, opts: TValues = {}) => {
  const { conn_opts, opts: values } = VALUES[nameOf(trigger)] ?? {};
  await trigger.event_function(
    {
      conn_name: 'fixture',
      conn_opts:
        trigger.app === 'Magento'
          ? { url: 'https://magento.invalid', token: 'fixture' }
          : anyValues(conn_opts),
      opts: anyValues({ ...values, ...opts }),
    },
    () => undefined,
    () => true
  );
  return [...pollCreatedItemsForTrigger.mock.calls, ...pollUpdatedItemsForTrigger.mock.calls].map(
    ([poll]) => poll as TValues
  );
};

describe('fields of the events of polling triggers', () => {
  it('declares the fields that the helpers read from each item', async () => {
    jest.spyOn(global, 'fetch').mockImplementation(async (input: any) => {
      const url = String(input?.url ?? input);
      const answer = ANSWERS.find(([address]) => address.test(url));
      if (!answer) {
        throw new Error(`no request is expected: ${url}`);
      }
      return new Response(JSON.stringify(answer[1]), {
        headers: { 'content-type': 'application/json' },
      });
    });
    jest.spyOn(Page.prototype, 'read').mockResolvedValue({ _data: { access_token: 'fixture' } });

    const faults: string[] = [];
    const withoutFields = new Set<string>();
    let polls = 0;
    for (const trigger of triggers) {
      const name = nameOf(trigger);
      if (OWN_LOOPS.includes(name)) {
        continue;
      }
      // the triggers of QuickBooks have both kinds
      for (const action of trigger.app === 'Quickbooks' ? ['created', 'updated'] : [undefined]) {
        pollCreatedItemsForTrigger.mockClear();
        pollUpdatedItemsForTrigger.mockClear();
        const [poll] = await getPolls(trigger, action ? { action } : {}).catch((error) => {
          faults.push(`${name}: ${error.message}`);
          return [undefined];
        });
        if (!poll) {
          faults.push(`${name}: does not poll`);
          continue;
        }
        ++polls;
        const { fields } = trigger.event_info.type;
        if (!fields) {
          withoutFields.add(name);
          continue;
        }
        for (const key of ['uniqueField', 'createdDateField', 'updatedDateField']) {
          const field = poll[key];
          // the helpers take a path for the date
          if (
            typeof field === 'string' &&
            !(field.split('.')[0] in fields) &&
            !OUTSIDE_OF_EVENT.includes(`${name}: ${key} ${field}`)
          ) {
            faults.push(`${name}: ${key} ${field} is not declared`);
          }
        }
      }
    }

    expect(faults).toEqual([]);
    expect([...withoutFields].sort()).toEqual(WITHOUT_FIELDS);
    expect(polls).toBeGreaterThan(150);
  });

  describe('events and example data', () => {
    /** Lists the fields of an event that are not declared, or that have another type */
    const differences = (value: TValues, fields: TValues, path = ''): string[] =>
      Object.entries(value).flatMap(([key, entry]) => {
        const declared = fields[key]?.type;
        const type = declared?.type ?? declared;
        const is = Array.isArray(entry)
          ? 'list'
          : typeof entry === 'object'
            ? 'hash'
            : typeof entry;
        const expected = { boolean: ['bool'], number: ['number', 'integer'] }[is as string] ?? [is];
        if (!type || (entry !== null && type !== 'any' && !expected.includes(type))) {
          return [`${path}${key}: ${is}, declared as ${type}`];
        }
        return is === 'hash' && entry && declared.fields
          ? differences(entry, declared.fields, `${path}${key}.`)
          : [];
      });

    const issue = {
      id: '2',
      shortId: 'SHOP-2',
      title: 'TypeError',
      culprit: 'checkout',
      permalink: 'https://sentry.invalid/issues/2/',
      logger: null,
      level: 'error',
      status: 'unresolved',
      statusDetails: {},
      isPublic: false,
      platform: 'node',
      project: { id: '1', name: 'Shop', slug: 'shop', platform: 'node' },
      type: 'error',
      metadata: { value: 'x is undefined' },
      numComments: 0,
      assignedTo: null,
      isBookmarked: false,
      isSubscribed: true,
      hasSeen: false,
      annotations: [],
      isUnhandled: true,
      count: '3',
      userCount: 1,
      firstSeen: '2026-01-31T10:00:00Z',
      lastSeen: '2026-01-31T11:00:00Z',
      stats: { '24h': [[1769850000, 3]] },
    };
    const user = {
      businessPhones: ['+420 000 000 000'],
      displayName: 'Jan Novák',
      givenName: 'Jan',
      jobTitle: null,
      mail: 'jan@example.com',
      mobilePhone: null,
      officeLocation: null,
      preferredLanguage: null,
      surname: 'Novák',
      userPrincipalName: 'jan@example.com',
      id: '48d31887',
    };

    it.each([
      ['Sentry.new_organization_issue', '/organizations/fixture/issues/', issue],
      ['Sentry.new_project_issue', '/projects/fixture/fixture/issues/', issue],
      ['AzureActiveDirectory.new_user', '/groups/fixture/members/microsoft.graph.user', user],
      [
        'GoogleSheets.new_spreadsheet_row',
        "'Orders'",
        { row_index: 2, Order: 'PO-1', Qty: 5, Paid: true },
      ],
    ])('%s delivers what it declares', async (name, path, event) => {
      const paths: string[] = [];
      jest.spyOn(axios, 'get').mockImplementation(async (url) => {
        paths.push(url);
        return { headers: {}, data: [issue] };
      });
      jest.spyOn(activeDirectory, 'createActiveDirectoryClient').mockReturnValue({
        api: (url: string) => {
          paths.push(url);
          const request: TValues = { get: async () => ({ value: [user] }) };
          for (const method of ['select', 'top', 'orderby', 'headers', 'count', 'filter']) {
            request[method] = () => request;
          }
          return request;
        },
      } as any);
      jest.spyOn(googleSheets, 'createGoogleSheetsClient').mockReturnValue({
        spreadsheets: {
          get: async () => ({
            data: { sheets: [{ properties: { sheetId: 'fixture', title: 'Orders' } }] },
          }),
          values: {
            get: async ({ range }: { range: string }) => {
              paths.push(range);
              const rows = [
                // a column without a name has no field
                ['Order', 'Qty', 'Paid', ''],
                ['PO-1', 5, true, 'x'],
              ];
              return {
                data: {
                  values: range.endsWith('!1:1')
                    ? rows.slice(0, 1)
                    : range.endsWith('!A:A')
                      ? rows.map(([first]) => [first])
                      : rows.slice(1),
                },
              };
            },
          },
        },
      } as any);

      const trigger = getTrigger(name);
      const context = { conn_opts: anyValues(), opts: anyValues({ filter: undefined }) };
      const [poll] = await getPolls(trigger, { filter: undefined });
      const [delivered] = await poll.getItems();
      expect(delivered).toEqual(event);
      expect(await trigger.get_example_event_data(context)).toEqual(event);
      expect(paths.every((url) => url.includes(path))).toBe(true);

      const { fields } = (await trigger.get_dynamic_type?.(context)) ?? trigger.event_info.type;
      expect(differences(delivered, fields)).toEqual([]);
      if (trigger.get_dynamic_type) {
        expect(Object.keys(fields)).toEqual(Object.keys(event));
      }
    });

    it('says why the columns of a sheet cannot be read', async () => {
      jest.spyOn(googleSheets, 'createGoogleSheetsClient').mockReturnValue({
        spreadsheets: { get: async () => ({ data: { sheets: [] } }) },
      } as any);
      await expect(
        getTrigger('GoogleSheets.new_spreadsheet_row').get_dynamic_type({
          conn_opts: { token: 'fixture' },
          opts: { spreadsheet_id: 'fixture', sheet_id: '7' },
        })
      ).rejects.toThrow('Failed to fetch the columns of the sheet: Sheet with ID 7 not found');
    });
  });
});
