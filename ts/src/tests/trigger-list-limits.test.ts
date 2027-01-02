// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * Every polling trigger states how many items it lists (`listLimit`). Without it, an old item that moves up into the
 * list when another one is deleted counts as new. Each trigger runs up to its polling helper, and then lists its items
 * once; its requests are recorded, and nothing is sent.
 */

import { EventEmitter } from 'events';
import { Page } from 'facebook-nodejs-business-sdk';
import http from 'http';
import https from 'https';
import { ActionsCatalogue, CATALOGUE_PROTOCOL_VERSION } from '../ActionsCatalogue';
import {
  DEFAULT_TRIGGER_FILTERED_LIST_LIMIT,
  DEFAULT_TRIGGER_LIST_LIMIT,
} from '../global/constants';
import * as polling from '../global/helpers/event-triggers';

jest.mock('../global/helpers/event-triggers', () => ({
  ...jest.requireActual('../global/helpers/event-triggers'),
  pollCreatedItemsForTrigger: jest.fn(async () => undefined),
  pollUpdatedItemsForTrigger: jest.fn(async () => undefined),
}));

type TValues = Record<string, any>;

/** One use of a polling helper: its `listLimit`, and the page sizes that the trigger asked its service for. */
interface IPoll {
  name: string;
  listLimit?: number;
  sizes: number[];
}

/** The triggers with a polling loop of their own, which compare values and not lists of items. */
const OWN_LOOPS = [
  'Mailchimp.email_opened',
  'Mailchimp.new_subscriber',
  'Mailchimp.new_unsubscriber',
  'OpenWeatherMap.temperature_threshold',
  'OpenWeatherMap.weather_condition_change',
];

/** The options that choose another way of polling, and their values. */
const VARIANTS: [RegExp, string, string[]][] = [
  [/^Quickbooks\./, 'action', ['created', 'updated']],
  [/^Hubspot\..*_created_or_updated_/, 'activationCriteria', ['created', 'updated']],
  [/^Magento\..*-created-or-updated$/, 'activationCriteria', ['created', 'updated']],
];

/**
 * The triggers without a limit that ask for a small page all the same. An unknown item at the end of their list can be
 * a new one: the service has a queue, it does not list the newest items first, or the trigger asks for all changes
 * after the last one.
 */
const SMALL_PAGES_WITHOUT_LIMIT = [
  'AmazonSQS.new_json_message',
  'AmazonSQS.new_message',
  'Calendly.event_canceled',
  'Firestore.new_document',
  'GoogleMeet.conference_ended',
  'Odoo.updated_lead',
  'Odoo.updated_partner',
  'Odoo.updated_purchase_order',
  'Odoo.updated_sale_order',
  'Odoo.updated_transfer',
  'Telegram.new_message',
];

/** The triggers that read more items than they look at, or several pages, and cut the list themselves. */
const CUT_BY_THE_TRIGGER = [
  'BambooHR.new_employee',
  'Front.new_comment',
  'Front.new_contact',
  'Front.new_conversation',
  'GoogleSheets.new_spreadsheet_row',
  'Hubspot.hubspot_form_submitted_trigger',
  'Serenity.new-conversation-message',
];

/** Answers that a trigger needs before it asks for a page. */
const ANSWERS: [RegExp, unknown][] = [
  [/api\.calendly\.com\/users\/me/, { resource: { current_organization: 'organization' } }],
  [/\/count\//, { count: 7 }],
  [/app-access-token/, { access_token: 'fixture', dtable_uuid: 'fixture' }],
  [
    /sheets\.googleapis\.com.*fields=/,
    { sheets: [{ properties: { sheetId: 7, title: 'Sheet' } }] },
  ],
  [/api\.notion\.com/, { object: 'data_source', properties: {} }],
  [/slack\.com\/api\/auth\.test/, { ok: true, user_id: 'U1' }],
  [/slack\.com\/api\//, { ok: true, messages: [], items: [], channels: [] }],
  [
    /youtube\.googleapis\.com.*\/channels/,
    { items: [{ contentDetails: { relatedPlaylists: { uploads: 'uploads' } } }] },
  ],
  [/bamboohr\.com.*time_off|api\.trello\.com\/1\/boards\/[^/]*\/|\/lists/, []],
];

/** Values that need a form of their own; all others are a text. */
const VALUES: Record<string, { conn_opts?: TValues; opts?: TValues }> = {
  'BigMl.new_resource': { opts: { tags: ['a'] } },
  'Brevo.new_deal': { opts: { linkedCompaniesId: ['a'], linkedContactsId: [7] } },
  'FacebookPages.new_post': { opts: { fields: ['id'] } },
  'FacebookPages.new_post_comment': { opts: { fields: ['id'] } },
  'Firestore.new_document': { opts: { filters: undefined, order_by: undefined } },
  'GoogleAds.new_lead_form_submission': {
    conn_opts: { login_customer_id: '1234567890' },
    // each ID is checked before a request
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
  'GoogleSheets.new_spreadsheet_row': { opts: { sheet_id: '7', sheetId: '7' } },
  'Notion.new_database_item': { opts: { filter_properties: {} } },
  'Notion.updated_database_item': { opts: { filter_properties: {} } },
  'Odoo.updated_partner': { opts: { role: undefined } },
  'Shopify.shopify-abandoned-cart-trigger': { opts: { abandonedHours: 1 } },
  'Slack.new_reaction': { conn_opts: { authed_user: { access_token: 'fixture' } } },
};
const APP_VALUES: Record<string, { conn_opts?: TValues; opts?: TValues }> = {
  AmazonSQS: { opts: { max_messages: 10, wait_time_seconds: 1 } },
  Brevo: { opts: { linkedContactsId: 7, listIds: [7] } },
  Odoo: { opts: { partner_id: 7, user_id: 8, tag_ids: [9] } },
  Quickbooks: { conn_opts: { instance_type: 'quickbooks' } },
  Shopify: { conn_opts: { shop: 'fixture.myshopify.com' } },
  Twilio: { conn_opts: { username: 'ACfixture', account_sid: 'ACfixture' } },
};

/** An object that has every property, with a text as its value unless another one is given. */
const anyValues = (values: TValues = {}): TValues =>
  new Proxy(values, {
    get: (target, key) => (key in target ? target[key as string] : 'fixture'),
    has: () => true,
  });

const SIZE =
  /(?:^|[^a-z])(?:limit|\$top|%24top|page_?size|per_page|page_size|size|count|max_?results|max_?records|max_?items|maxnumberofmessages|first)["'\]]*(?:=|:|%3d|\s)\s*["']?(\d+)/gi;

const polls: IPoll[] = [];

beforeAll(async () => {
  const triggers: TValues[] = [];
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

  let requests: string[] = [];
  const answerTo = (url: string) => ANSWERS.find(([address]) => address.test(url))?.[1] ?? {};

  jest.spyOn(global, 'fetch').mockImplementation(async (input: any, init: any) => {
    const url = String(input?.url ?? input);
    const body = init?.body ?? (input instanceof Request ? await input.text() : '');
    requests.push(`${decodeURIComponent(url)} ${body}`);
    return Response.json(answerTo(url));
  });
  for (const library of [http, https]) {
    const request = (...args: any[]) => {
      const options =
        args.find((arg) => arg && typeof arg === 'object' && !(arg instanceof URL)) ?? {};
      const url =
        typeof args[0] === 'string' || args[0] instanceof URL
          ? String(args[0])
          : `${options.hostname ?? options.host}${options.path}`;
      const body: string[] = [];
      const done = () => undefined;
      return Object.assign(new EventEmitter(), {
        ...{ setHeader: done, getHeader: done, removeHeader: done, setTimeout: done },
        ...{
          setNoDelay: done,
          setSocketKeepAlive: done,
          flushHeaders: done,
          destroy: done,
          abort: done,
        },
        write: (data: unknown) => !!body.push(String(data)),
        end(this: EventEmitter, data: unknown) {
          if (data && typeof data !== 'function') {
            body.push(String(data));
          }
          requests.push(`${decodeURIComponent(url)} ${body.join('')}`);
          setImmediate(() => this.emit('error', new Error('No network in this test')));
        },
      });
    };
    jest.spyOn(library, 'request').mockImplementation(request as never);
    jest.spyOn(library, 'get').mockImplementation(request as never);
  }
  jest
    .spyOn(Page.prototype, 'read')
    .mockResolvedValue({ _data: { access_token: 'fixture' } } as never);

  for (const trigger of triggers) {
    const name = `${trigger.app}.${trigger.action}`;
    if (OWN_LOOPS.includes(name)) {
      continue;
    }
    // Google's libraries use the fetch function of a window, if there is one; the client of Shopify refuses to start then
    Object.assign(global, {
      window: trigger.app === 'Shopify' ? undefined : { fetch: global.fetch },
    });
    const [, option, values] = VARIANTS.find(([names]) => names.test(name)) ?? [];

    for (const value of values ?? [undefined]) {
      const mocks = [
        polling.pollCreatedItemsForTrigger,
        polling.pollUpdatedItemsForTrigger,
      ] as unknown as jest.Mock[];
      mocks.forEach((mock) => mock.mockClear());
      const given = [APP_VALUES[trigger.app], VALUES[name]];
      const all = (part: 'conn_opts' | 'opts') =>
        anyValues(Object.assign({}, ...given.map((values) => values?.[part])));
      const opts = all('opts');
      if (option) {
        opts[option] = value;
      }

      await trigger.event_function(
        {
          conn_name: 'fixture',
          // Magento refuses the login data of more than one kind
          conn_opts:
            trigger.app === 'Magento'
              ? { url: 'https://magento.invalid', token: 'fixture' }
              : all('conn_opts'),
          opts,
        },
        () => undefined,
        () => true
      );

      for (const [poll] of mocks.flatMap((mock) => mock.mock.calls)) {
        requests = [];
        // most answers have no items in the form of the service: only the request matters here
        await Promise.race([
          Promise.resolve(poll.getItems({ sinceMs: 1.75e12, seenEditsInWindow: [] })).catch(
            () => undefined
          ),
          new Promise((resolve) => setTimeout(resolve, 3000)),
        ]);
        polls.push({
          name: value ? `${name} (${value})` : name,
          listLimit: poll.listLimit,
          sizes: requests.flatMap((request) =>
            Array.from(request.matchAll(SIZE), ([, size]) => Number(size))
          ),
        });
      }
    }
  }
}, 300_000);

afterAll(() => {
  jest.restoreAllMocks();
  delete (global as TValues).window;
});

const names = (which: (poll: IPoll) => boolean) => polls.filter(which).map(({ name }) => name);

it('finds the polling triggers', () => {
  expect(polls.length).toBeGreaterThan(170);
  expect(new Set(polls.map(({ name }) => name)).size).toBe(polls.length);
});

it('each trigger states how many items it lists', () => {
  expect(names(({ listLimit }) => typeof listLimit !== 'number' || !(listLimit > 0))).toEqual([]);
});

it('a trigger that reads one page asks for as many items as it states, or cuts the list', () => {
  const onePage = polls.filter(
    ({ listLimit = 0 }) =>
      listLimit > DEFAULT_TRIGGER_FILTERED_LIST_LIMIT && listLimit < DEFAULT_TRIGGER_LIST_LIMIT
  );
  expect(onePage.length).toBeGreaterThan(100);
  expect(
    onePage
      .filter(({ listLimit = 0, sizes }) => !sizes.includes(listLimit))
      .map(({ name }) => name)
      .sort()
  ).toEqual(CUT_BY_THE_TRIGGER);
});

it('a trigger without a limit reads large pages, or a list whose last item can be a new one', () => {
  expect(
    names(
      ({ listLimit, sizes }) => listLimit === Infinity && sizes.some((size) => size <= 50)
    ).sort()
  ).toEqual(SMALL_PAGES_WITHOUT_LIMIT);
});
