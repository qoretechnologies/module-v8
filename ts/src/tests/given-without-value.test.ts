// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { getGivenOption } from '../global/helpers/given-option';
import { inventedConnection, inventedOptions } from './helpers/invented-values';
import { StandInService } from './helpers/stand-in-service';
import { answerOf, VALUES } from './helpers/writing-calls';

// An option that chooses what an action changes keeps its documented meaning when it is left out.  When it is given
// without a value, the action ends with an error that names the option, before it sends any request

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

const find = (app: string, name: string): any => {
  const found = require(`../apps/${app}`)
    .default('en')
    .actions.find((entry: any) => entry.action === name);
  if (!found) {
    throw new Error(`the app ${app} has no action ${name}`);
  }
  return found;
};

const MORE_VALUES: Record<string, Record<string, any>> = {
  'amazon-ses/send_email': { body_text: 'b' },
  // a row names the list itself, or that all of them are meant
  'brevo/remove_contacts_from_list': { emails: undefined },
  'sendgrid/delete_blocks': { emails: undefined },
  'sendgrid/delete_bounces': { emails: undefined },
};

const answers = (app: string) =>
  app === 'telegram' ? () => ({ ok: true, result: true }) : answerOf(app);

const run = (app: string, action: string, opts: Record<string, any>) => {
  const found = find(app, action);
  const all = {
    ...inventedOptions(found.options, true),
    ...VALUES[`${app}/${action}`],
    ...MORE_VALUES[`${app}/${action}`],
    ...opts,
  };
  return service.run({ headers: { etag: 'E1' }, answer: answers(app) }, () =>
    found.api_function(all, {}, { conn_opts: inventedConnection, opts: all })
  );
};

const READS = /^(get|list|find|search|describe|query)_/;
/** The actions of an app that change something and have this option */
const changing = (app: string, option: string): [string, string, string][] =>
  require(`../apps/${app}`)
    .default('en')
    .actions.filter(
      ({ action, options, api_function }: any) =>
        api_function && options?.[option] && !options[option].required && !READS.test(action)
    )
    .map(({ action }: any) => [app, action, option]);

const ENVIRONMENTS = changing('contentful', 'environment_id');

/** null is the declared default there, which is what the service does without the option */
const DEFAULT_FOR_NULL = ['shopify create-blog-entry published'];

const ROWS: [app: string, action: string, option: string][] = [
  ...ENVIRONMENTS,
  ['active-directory', 'create_group', 'visibility'],
  ['amazon-lambda', 'invoke_function', 'qualifier'],
  ['clickup', 'create_document', 'visibility'],
  ['firestore', 'backup_to_google_cloud_storage', 'collection_ids'],
  ['firestore', 'restore_from_google_cloud_storage', 'collection_ids'],
  ['messenger360', 'send_group_text_message', 'delay'],
  ['messenger360', 'send_text_message', 'delay'],
  ['nocodb', 'trigger_button', 'preview'],
  ['paypal', 'refund_payment', 'amount'],
  ['pushover', 'push_emergency_notification', 'device'],
  ['pushover', 'push_notification', 'device'],
  ['quickbooks', 'create_payment', 'invoice_ids'],
  ['shopify', 'create-blog-entry', 'published'],
  ['shopify', 'create-gift-card', 'expiresOn'],
  ['slack', 'create_channel', 'isPrivate'],
  ['slack', 'update_profile', 'userId'],
  ['telegram', 'unpin_chat_message', 'message_id'],
  ['twilio', 'create_message', 'scheduleType'],
  ['twilio', 'create_message', 'sendAt'],
  ['webflow', 'create_item', 'cmsLocaleId'],
  ['webflow', 'update_item', 'cmsLocaleId'],
];

it('covers every changing action with an environment', () => {
  expect(ENVIRONMENTS).toHaveLength(20);
});

describe.each(ROWS)('%s %s: %s', (app, action, option) => {
  const empty = DEFAULT_FOR_NULL.includes(`${app} ${action} ${option}`)
    ? ['', '  ', [], {}]
    : [null, '', '  ', [], {}];

  it.each(empty)('given as %j: an error before any request', async (value) => {
    const { error, reads, writes } = await run(app, action, { [option]: value });
    expect({ error: error?.message, requests: [...reads, ...writes] }).toEqual({
      error: expect.stringContaining(
        `The option "${option}" is given without a value; remove the option to `
      ),
      requests: [],
    });
  });

  it('left out: the request is sent', async () => {
    const { writes } = await run(app, action, {});
    expect(writes.length).toBeGreaterThan(0);
  });
});

/** The actions whose code calls getGivenOption(), and the options that they name */
const GIVEN_OPTIONS = (() => {
  const apps = join(__dirname, '../apps');
  const files = (readdirSync(apps, { recursive: true }) as string[])
    .filter((name) => name.endsWith('.ts'))
    .sort();

  return files.flatMap((name): [app: string, action: string, option: string][] => {
    const text = readFileSync(join(apps, name), 'utf8');
    const calls = text.split('getGivenOption(').length - 1;
    if (!calls) {
      return [];
    }
    const action = /^(?:const action = |  action: )'([^']+)'/m.exec(text)?.[1];
    const options = [...text.matchAll(/getGivenOption\(\s*(?:obj|data),\s*'(\w+)'/g)].map(
      ([, option]) => option
    );
    // a call in another form would not be checked here
    if (!action || options.length !== calls) {
      throw new Error(`${name}: a call of getGivenOption() that this test cannot read`);
    }
    return options.map((option) => [name.split(/[\\/]/)[0], action, option]);
  });
})();

describe('an option that is an error without a value', () => {
  it('has a row above, but for Google Ads', () => {
    const key = (row: string[]) => row.join(' ');
    expect(
      GIVEN_OPTIONS.filter(([app]) => app !== 'google-ads')
        .map(key)
        .sort()
    ).toEqual(ROWS.map(key).sort());
  });

  // a form adds such an option by itself, so it would give it without a value if nobody touches it
  it.each(GIVEN_OPTIONS)(
    '%s %s: %s is not added by a form without a value',
    (app, name, option) => {
      const declared = find(app, name).options[option];
      expect(declared).toBeDefined();
      const { preselected, required, required_groups, default_value } = declared;
      expect(!!(preselected || required || required_groups) && default_value === undefined).toBe(
        false
      );
    }
  );
});

describe('getGivenOption()', () => {
  it.each([false, 0, 'a', [0], { a: null }, new Date(0)])('returns %j', (value) => {
    expect(getGivenOption({ a: value }, 'a', 'do more')).toEqual(value);
  });

  it('returns undefined for an option that is left out', () => {
    expect(getGivenOption({ a: undefined }, 'a', 'do more')).toBeUndefined();
    expect(getGivenOption(undefined as { a?: string } | undefined, 'a', 'do more')).toBeUndefined();
  });

  it('throws the error of the app', () => {
    class AppError extends Error {}
    expect(() => getGivenOption({ a: '' }, 'a', 'do more', AppError)).toThrow(AppError);
  });
});

describe('what is sent with a value and without the option', () => {
  const REFUND = { capture_id: 'c' };
  const RESTORE = { project_id: 'p', input_uri_prefix: 'gs://b' };

  it.each<[string, string, Record<string, any>, RegExp]>([
    [
      'paypal',
      'refund_payment',
      { ...REFUND, amount: { currency_code: 'EUR', value: '1.00' } },
      /^POST \/v2\/payments\/captures\/c\/refund \{"amount":\{"currency_code":"EUR","value":"1.00"\}\}$/,
    ],
    ['paypal', 'refund_payment', REFUND, /^POST \/v2\/payments\/captures\/c\/refund\s*$/],
    [
      'telegram',
      'unpin_chat_message',
      { chat: 1, message_id: 5 },
      /\/unpinChatMessage .*message_id=5/,
    ],
    ['telegram', 'unpin_chat_message', { chat: 1 }, /\/unpinAllChatMessages /],
    [
      'firestore',
      'restore_from_google_cloud_storage',
      { ...RESTORE, collection_ids: ['a'] },
      /"collectionIds":\["a"\]/,
    ],
    [
      'firestore',
      'restore_from_google_cloud_storage',
      RESTORE,
      /:importDocuments \{"inputUriPrefix":"gs:\/\/b"\}$/,
    ],
    ['nocodb', 'trigger_button', { preview: false }, /"preview":false/],
    ['nocodb', 'trigger_button', { preview: true }, /"preview":true/],
  ])('%s %s %j', async (app, action, opts, request) => {
    const { error, writes } = await run(app, action, opts);
    expect(error).toBeUndefined();
    expect(writes).toEqual([expect.stringMatching(request)]);
  });

  const AT = '2030-01-02T03:04:05Z';
  const MESSAGE = { to: '+1', from: '+2', body: 'b' };

  // a date comes as a text or as a Date; the answers have no values, so only the request is checked
  it.each<[string, string, Record<string, any>, RegExp[], string[]]>([
    [
      'quickbooks',
      'create_payment',
      { invoice_ids: ['8', '9'] },
      [/"TxnId":"8"/, /"TxnId":"9"/],
      [],
    ],
    ['quickbooks', 'create_payment', {}, [], ['LinkedTxn', '"Line"']],
    ['messenger360', 'send_text_message', { delay: AT }, [/"delay":"01-0\d-2030 \d\d:04"/], []],
    [
      'messenger360',
      'send_text_message',
      { delay: new Date(AT) },
      [/"delay":"01-0\d-2030 \d\d:04"/],
      [],
    ],
    ['messenger360', 'send_text_message', {}, [], ['delay']],
    [
      'messenger360',
      'send_group_text_message',
      { delay: new Date(AT) },
      [/"delay":"01-0\d-2030 \d\d:04"/],
      [],
    ],
    ['messenger360', 'send_group_text_message', {}, [], ['delay']],
    [
      'twilio',
      'create_message',
      { ...MESSAGE, scheduleType: 'fixed', sendAt: new Date(AT) },
      [/ScheduleType=fixed/, /SendAt=2030-01-02T03%3A04%3A05Z/],
      [],
    ],
    // the service decides on one without the other
    [
      'twilio',
      'create_message',
      { ...MESSAGE, scheduleType: 'fixed' },
      [/ScheduleType=fixed/],
      ['SendAt'],
    ],
    ['twilio', 'create_message', { ...MESSAGE, sendAt: AT }, [/SendAt=2030/], ['ScheduleType']],
    ['twilio', 'create_message', MESSAGE, [], ['SendAt', 'ScheduleType']],
    ['shopify', 'create-gift-card', { expiresOn: AT }, [/"expiresOn":"2030-01-02"/], []],
    ['shopify', 'create-gift-card', { expiresOn: new Date(AT) }, [/"expiresOn":"2030-01-02"/], []],
    ['shopify', 'create-gift-card', {}, [], ['"expiresOn":']],
    ['shopify', 'create-blog-entry', { published: false }, [/"isPublished":false/], []],
    ['shopify', 'create-blog-entry', { published: true }, [/"isPublished":true/], []],
    ['shopify', 'create-blog-entry', { published: null }, [/"isPublished":true/], []],
    ['shopify', 'create-blog-entry', {}, [/"isPublished":true/], []],
  ])('%s %s %j: what the request has', async (app, action, opts, has, hasNot) => {
    const { writes } = await run(app, action, opts);
    expect(writes).toHaveLength(1);
    for (const part of has) {
      expect(writes[0]).toMatch(part);
    }
    for (const part of hasNot) {
      expect(writes[0]).not.toContain(part);
    }
  });

  it.each([
    [{ region: 'us-east-2' }, 'sqs.us-east-2.amazonaws.com'],
    // the region of the connection
    [{}, 'sqs.eu-west-1.amazonaws.com'],
  ])('Amazon SQS, create a queue %j', async (opts, host) => {
    const { hosts } = await run('amazon-sqs', 'create_queue', opts);
    expect(new Set(hosts)).toEqual(new Set([host]));
  });
});

it('Telegram: the error says how to unpin all messages', async () => {
  const { error } = await run('telegram', 'unpin_chat_message', { message_id: null });
  expect(String(error?.message)).toContain(
    'The option "message_id" is given without a value; remove the option to unpin all messages, or give a message ID'
  );
});

describe('an empty value counts as left out where it changes nothing else', () => {
  it.each([null, '', undefined])(
    'Amazon SQS: the region %j is the one of the connection',
    async (region) => {
      const { error, hosts } = await run('amazon-sqs', 'create_queue', { region });
      expect(error).toBeUndefined();
      expect(new Set(hosts)).toEqual(new Set(['sqs.eu-west-1.amazonaws.com']));
    }
  );

  it.each([null, [], undefined])(
    'Webflow: the domains %j publish no custom domain',
    async (customDomains) => {
      const { error, writes } = await run('webflow', 'publish_site', { customDomains });
      expect(error).toBeUndefined();
      expect(writes).toHaveLength(1);
      expect(writes[0]).not.toContain('customDomains');
    }
  );
});

describe('values that name something else than what is meant', () => {
  it.each<[string, string, Record<string, any>, RegExp]>([
    [
      'paypal',
      'refund_payment',
      { amount: { value: '1.00' } },
      /needs a currency code and a value/,
    ],
    [
      'paypal',
      'refund_payment',
      { amount: { currency_code: 'EUR', value: ' ' } },
      /needs a currency code/,
    ],
    ['paypal', 'refund_payment', { amount: 5 }, /needs a currency code and a value/],
    [
      'telegram',
      'unpin_chat_message',
      { message_id: 0 },
      /"message_id" is not the ID of a message/,
    ],
    [
      'telegram',
      'unpin_chat_message',
      { message_id: 'a' },
      /"message_id" is not the ID of a message/,
    ],
    [
      'mautic',
      'edit_do_not_contact',
      { operation: 'Add' },
      /"operation" must be "add" or "remove"/,
    ],
    [
      'mautic',
      'edit_contact_points',
      { operation: 'Subtract' },
      /"operation" must be "add" or "subtract"/,
    ],
    [
      'sendgrid',
      'delete_blocks',
      { deleteAll: true, emails: ['a@example.com'] },
      /exclude each other/,
    ],
    [
      'sendgrid',
      'delete_bounces',
      { deleteAll: true, emails: ['a@example.com'] },
      /exclude each other/,
    ],
    [
      'brevo',
      'remove_contacts_from_list',
      { all: true, emails: ['a@example.com'] },
      /cannot be used with/,
    ],
    ['brevo', 'remove_contacts_from_list', { all: true, ids: [1] }, /cannot be used with/],
    ['sendgrid', 'add_or_update_contact', { listIds: ['5', '..'] }, /"listIds" needs an ID/],
    ['teams', 'update-channel', { addMembers: ['u', ' '] }, /"addMembers" needs an ID/],
    ['teams', 'update-channel', { removeMembers: ['..'] }, /"removeMembers" needs an ID/],
  ])('%s %s %j: an error before any request', async (app, action, opts, message) => {
    const { error, reads, writes } = await run(app, action, opts);
    expect({ error: error?.message, requests: [...reads, ...writes] }).toEqual({
      error: expect.stringMatching(message),
      requests: [],
    });
  });

  it.each(['target_google_search', 'target_search_network'])(
    'Google Ads, create a campaign: %s given without a value is an error',
    async (option) => {
      const opts = {
        customer_id: '1',
        name: 'n',
        channel_type: 'SEARCH',
        daily_budget: 1,
        bidding_strategy: 'MANUAL_CPC',
        contains_eu_political_advertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING',
        [option]: null,
      };
      const { error, reads, writes } = await service.run({}, () =>
        find('google-ads', 'create_campaign').api_function(
          opts,
          {},
          { conn_opts: inventedConnection, opts }
        )
      );
      expect(String(error?.message)).toContain(`The option "${option}" is given without a value`);
      expect([...reads, ...writes]).toEqual([]);
    }
  );

  it.each<[string, string, Record<string, any>]>([
    ['sendgrid', 'delete_blocks', { deleteAll: true }],
    ['sendgrid', 'delete_blocks', { emails: ['a@example.com'] }],
    ['brevo', 'remove_contacts_from_list', { all: true }],
    ['brevo', 'remove_contacts_from_list', { all: false, ids: [1] }],
    ['mautic', 'edit_do_not_contact', { operation: 'remove' }],
    ['mautic', 'edit_contact_points', { operation: 'subtract' }],
  ])('%s %s %j is sent', async (app, action, opts) => {
    const { error, writes } = await run(app, action, opts);
    expect(error).toBeUndefined();
    expect(writes).toHaveLength(1);
  });
});

describe('Shopify: add tags to a customer', () => {
  // the current tags are read with a POST request too
  const updates = (requests: string[]) => requests.filter((key) => key.includes('mutation '));
  const add = (answer: unknown) =>
    service.run({ answer: () => answer }, () =>
      find('shopify', 'add-tag-to-customer').api_function(
        { customerId: '1', tags: ['new'] },
        {},
        { conn_opts: inventedConnection }
      )
    );

  it.each([{ data: {} }, { data: { customer: null } }, { data: { customer: {} } }])(
    'changes nothing if the current tags cannot be read: %j',
    async (answer) => {
      const { error, writes } = await add(answer);
      expect(String(error?.message)).toMatch(/current tags of the customer could not be read/);
      expect(updates(writes)).toEqual([]);
    }
  );

  it.each([
    [['vip'], 'vip, new'],
    [[], 'new'],
  ])('keeps the tags %j', async (tags, sent) => {
    const { writes } = await add({
      data: { customer: { tags }, customerUpdate: { customer: { id: '1' } } },
    });
    expect(updates(writes)).toEqual([expect.stringContaining(`"tags":"${sent}"`)]);
  });
});
