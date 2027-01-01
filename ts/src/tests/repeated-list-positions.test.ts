// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { MAX_CHOICES, readChoices } from '../global/helpers/choice-list';
import {
  MAX_EMPTY_PAGES,
  nextListPosition,
  nextListPositionIfAny,
} from '../global/helpers/list-position';
import { runWithTriggerCheckpoint } from '../global/helpers/trigger-checkpoint';
import { StandInService } from './helpers/stand-in-service';

// the time between two requests does not matter here
jest.mock('../global/helpers', () => ({
  ...jest.requireActual('../global/helpers'),
  delay: async () => undefined,
}));

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());
beforeEach(() => {
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(console, level).mockImplementation(() => undefined);
  }
});
afterEach(() => jest.restoreAllMocks());

const context: any = {
  conn_opts: {
    token: 'made-up',
    username: 'ACmade-up',
    password: 'made-up',
    shop: 'made-up',
    organization: 'made-up',
    url: 'https://www.example.com',
  },
  opts: {
    taskList: 't',
    calendarId: 'c',
    limit: 100,
    teamId: 't',
    channelId: 'c',
    flowSid: 'FW1',
    recordingSid: 'RE1',
    messageSid: 'MM1',
    team: 't',
    module: 'm',
    data_source_id: 'd',
  },
};

interface IList {
  name: string;
  /** the app and the list as the error names them */
  label: string;
  read: () => Promise<any>;
  /** the requests of the list; others get the answer of "other" */
  path?: RegExp;
  other?: (url: string) => object;
  page: (ids: string[], position?: string) => object;
  headers?: (position?: string) => Record<string, string>;
}

const choice = (file: string, name: string, opts = {}) => {
  const get = require(`../apps/${file}`)[name];
  return () => get({ ...context, opts: { ...context.opts, ...opts } });
};
const action = (file: string, opts = {}) => {
  const found = require(`../apps/${file}`).default;
  return () => found.api_function({ ...context.opts, ...opts }, {}, context);
};
/** A poll of a trigger that knows no entry yet: it gives every one that it lists, and throws its errors */
const poll = (file: string, opts = {}) => {
  const { event_function } = require(`../apps/${file}.trigger`).default;
  return async () => {
    const events: object[] = [];
    const time = new Date().toISOString();
    await runWithTriggerCheckpoint(
      {
        get: () => ({ version: 1, delivered: [], since: time, lastPollTime: time }),
        set: () => undefined,
        poll: { max_events: 100 },
      },
      () =>
        event_function(
          { ...context, opts },
          (event: object) => events.push(event),
          () => false
        )
    );
    return events;
  };
};
const objects = (ids: string[]) => ids.map((id) => ({ id, name: id, sid: id, friendlyName: id }));

const google = (app: string, list: string, key: string, read: IList['read'], more = {}): IList => ({
  name: `${app}, ${list}`,
  label: `${app}, ${list}`,
  read,
  page: (ids, position) => ({
    [key]: ids.map((id) => ({ id, name: id, title: id, resourceName: id, text: id })),
    nextPageToken: position,
  }),
  ...more,
});
const notion = (name: string, list: string, read: IList['read']): IList => ({
  name: `Notion, ${name}`,
  label: `Notion, ${list}`,
  read,
  page: (ids, position) => ({
    results: ids.map((id) => ({ id, name: id, title: [{ plain_text: id }], in_trash: false })),
    has_more: Boolean(position),
    next_cursor: position ?? null,
  }),
});
const graph = (name: string, label: string, read: IList['read'], more = {}): IList => ({
  name,
  label,
  read,
  page: (ids, position) => ({
    value: ids.map((id) => ({
      id,
      userId: id,
      displayName: id,
      subject: id,
      name: id,
      isOnlineMeeting: true,
      onlineMeeting: { joinUrl: id },
      emailAddresses: [{ address: id, name: id }],
    })),
    ...(position && {
      '@odata.nextLink': `https://graph.microsoft.com/v1.0/me/things?$skiptoken=${position}`,
    }),
  }),
  ...more,
});
const twilio = (list: string, key: string, read: IList['read'], meta = false): IList => ({
  name: `Twilio, ${list}`,
  label: `Twilio, ${list.replace(/ \(.*/, '')}`,
  read,
  page: (ids, position) => {
    const path = `/2010-04-01/things.json?PageToken=${position}`;
    return {
      [key]: objects(ids),
      ...(meta
        ? { meta: { key, next_page_url: position ? `https://studio.twilio.com${path}` : null } }
        : { next_page_uri: position ? path : null }),
    };
  },
});

/** Lists that end after some hundred entries */
const limited = (
  label: string,
  read: IList['read'],
  page: IList['page'],
  headers?: IList['headers']
): IList => ({ name: `${label} (limited)`, label, read, page, headers });

const MEETING = { conference: 'conferenceRecords/1' };
const lists: IList[] = [
  {
    name: 'Airtable, bases',
    label: 'Airtable, bases',
    read: () =>
      require('../apps/airtable/helpers/record-based/constants').getAirtableBasesMap({
        token: 'made-up',
      }),
    page: (ids, position) => ({ bases: objects(ids), offset: position }),
  },
  {
    name: 'Airtable, list records',
    label: 'Airtable, records',
    read: action('airtable/actions/list-records.action', { base_id: 'b', table_id: 't' }),
    page: (ids, position) => ({
      records: ids.map((id) => ({ id, fields: {} })),
      offset: position,
    }),
  },
  google(
    'Google Contacts',
    'contacts',
    'connections',
    action('google-contacts/actions/search-contacts.action')
  ),
  google(
    'Google Contacts',
    'groups',
    'contactGroups',
    action('google-contacts/actions/list-groups.action')
  ),
  google(
    'Google Meet',
    'recordings',
    'recordings',
    action('google-meet/actions/get-conference-recordings.action', MEETING),
    { path: /recordings/ }
  ),
  google(
    'Google Meet',
    'participants',
    'participants',
    action('google-meet/actions/get-conference-participants.action', MEETING),
    { path: /participants/ }
  ),
  google(
    'Google Meet',
    'transcript',
    'transcriptEntries',
    action('google-meet/actions/get-conference-transcript.action', {
      ...MEETING,
      transcript: 'conferenceRecords/1/transcripts/1',
    }),
    { path: /entries/, other: () => ({ transcripts: [{ name: 't' }], participants: [] }) }
  ),
  google(
    'Google Tasks',
    'tasks',
    'items',
    choice('google-tasks/helpers/get-task-allowed-values', 'getGoogleTaskAllowedValues')
  ),
  notion(
    'choice of a user',
    'users',
    choice('notion/helpers/get-user-allowed-values', 'getNotionUserAllowedValues')
  ),
  notion(
    'choice of a data source',
    'data sources',
    choice('notion/helpers/get-datasource-allowed-values', 'getNotionDataSourceAllowedValues')
  ),
  notion(
    'tables',
    'data sources',
    choice('notion/helpers/record-based/get-table-list', 'getNotionTableList')
  ),
  notion('list sources', 'data sources', action('notion/actions/list-sources.action')),
  ...(
    [
      ['choice of a calendar', 'calendars', 'calendar-id', 'CalendarId'],
      ['choice of an event', 'events', 'event-id', 'EventId'],
      ['choice of an address', 'contacts', 'outlook-email', 'Email'],
      ['choice of a recipient', 'contacts', 'recepient', 'Recipients'],
      ['choice of a contact', 'contacts', 'contact-id', 'ContactId'],
      ['choice of a mail folder', 'mail folders', 'email-folder', 'MailFolders'],
      ['choice of a message', 'messages', 'message-id', 'MessageId'],
    ] as const
  ).map(([name, list, file, get]) =>
    graph(
      `Outlook, ${name}`,
      `Outlook, ${list}`,
      choice(`outlook/helpers/get-${file}-allowed-values`, `getOutlook${get}AllowedValues`)
    )
  ),
  graph('Outlook, list contacts', 'Outlook, contacts', action('outlook/actions/list-contacts')),
  graph('Outlook, list events', 'Outlook, events', action('outlook/actions/list-events')),
  graph('Outlook, search emails', 'Outlook, messages', action('outlook/actions/search-emails')),
  ...(
    [
      ['members of a channel', 'channel-member', 'ChannelMembers', /members|things/],
      ['channels', 'channel-id', 'ChannelId', undefined],
      ['members', 'member', 'ChannelAddableMembers', /teams\/t\/members|things/],
      ['meetings', 'meeting-id', 'MeetingId', undefined],
      ['chats', 'chat-id', 'ChatId', /chats|things/],
      ['teams', 'team-id', 'TeamId', undefined],
    ] as const
  ).map(([list, file, get, path]) =>
    graph(
      `Teams, ${list}`,
      `Teams, ${list}`,
      choice(`teams/helpers/get-${file}-allowed-values`, `getTeams${get}AllowedValues`),
      { path, other: () => ({ id: 'me', value: [] }) }
    )
  ),
  {
    name: 'Shopify, customers',
    label: 'Shopify',
    read: choice(
      'shopify/helpers/get-customer-id-allowed-values',
      'getShopifyCustomerIdAllowedValues'
    ),
    page: (ids, position) => ({
      data: {
        customers: {
          edges: ids.map((id) => ({ node: { id: `gid://shopify/Customer/${id}` } })),
          pageInfo: { hasNextPage: Boolean(position), endCursor: position ?? 'end' },
        },
      },
    }),
  },
  ...(
    [
      ['recordings', 'recordings', 'recording', 'Recording', false],
      ['executions', 'executions', 'execution', 'Execution', true],
      ['flows', 'flows', 'flow', 'Flow', true],
      ['messages', 'messages', 'message', 'Message', false],
      ['transcriptions', 'transcriptions', 'transcription', 'Transcription', false],
      ['calls', 'calls', 'call', 'Call', false],
      ['messaging services', 'services', 'messaging-service', 'MessagingService', true],
      ['phone numbers', 'incoming_phone_numbers', 'phone-number', 'PhoneNumber', false],
    ] as const
  ).map(([list, key, file, get, meta]) =>
    twilio(
      `${list} (choice)`,
      key,
      choice(`twilio/helpers/get-${file}-allowed-values`, `getTwilio${get}AllowedValues`),
      meta
    )
  ),
  ...(
    [
      ['recordings', 'recordings', 'recordings', false],
      ['transcriptions', 'transcriptions', 'transcriptions', false],
      ['messages', 'messages', 'messages', false],
      ['media of a message', 'media_list', 'message-media', false],
      ['calls', 'calls', 'calls', false],
      ['executions', 'executions', 'executions', true],
    ] as const
  ).map(([list, key, file, meta]) =>
    twilio(`${list} (action)`, key, action(`twilio/actions/list-${file}.action`), meta)
  ),
  ...['message', 'recording', 'transcription'].map((item) =>
    twilio(`${item}s (trigger)`, `${item}s`, poll(`twilio/triggers/new-${item}`))
  ),
  {
    ...twilio(
      'transcriptions (trigger for a call)',
      'transcriptions',
      poll('twilio/triggers/new-transcription', { callSid: 'CA1' })
    ),
    path: /\/(RE1\/Transcriptions|things)\.json/,
    other: () => ({ recordings: [{ sid: 'RE1' }], next_page_uri: null }),
  },
  limited(
    'Zendesk, custom_objects',
    choice('zendesk/helpers/get-custom-object-allowed-values', 'getCustomObjectAllowedValues'),
    (ids, position) => ({
      custom_objects: ids.map((key) => ({ key, title: key })),
      next_page: position ? `https://www.example.com/api/v2/custom_objects?page=${position}` : null,
    })
  ),
  limited(
    'Attio, workspace_members',
    choice(
      'attio/helpers/get-workspace-member-allowed-values',
      'getAttioWorkspaceMemberIdAllowedValues'
    ),
    (ids, position) => ({
      data: ids.map((id) => ({ id: { workspace_member_id: id } })),
      pagination: { next_cursor: position ?? null },
    })
  ),
  limited(
    'Canva, designs',
    choice('canva/helpers/get-design-allowed-values', 'getCanvaDesignAllowedValues'),
    (ids, position) => ({ items: objects(ids), continuation: position })
  ),
  limited(
    'Figma, projects',
    choice('figma/helpers/get-project-allowed-values', 'getFigmaProjectAllowedValues'),
    (ids, position) => ({
      projects: objects(ids),
      pagination: {
        next_page: position && `https://api.figma.com/v1/teams/t/projects?cursor=${position}`,
      },
    })
  ),
  limited(
    'HubSpot, lists',
    choice('hubspot/helpers/get-list-id-allowed-values', 'getHubspotListAllowedValues'),
    (ids, position) => ({
      lists: ids.map((id) => ({ listId: id, name: id })),
      hasMore: Boolean(position),
      offset: position && parseInt(position, 36),
    })
  ),
  limited(
    'HubSpot, forms',
    choice('hubspot/helpers/get-form-allowed-values', 'getHubspotFormAllowedValues'),
    (ids, position) => ({
      results: objects(ids),
      paging: position ? { next: { after: position } } : undefined,
    })
  ),
  {
    ...notion(
      'choice of an item (limited)',
      'items of a data source',
      choice(
        'notion/helpers/get-data-source-item-allowed-values',
        'getNotionDataSourceItemAllowedValues'
      )
    ),
  },
  limited(
    'Sentry, projects',
    choice('sentry/helpers/get-project-allowed-values', 'getSentryProjectAllowedValues'),
    objects,
    (position) => ({
      link: `<https://sentry.io/next>; rel="next"; results="${Boolean(position)}"; cursor="${position}"`,
    })
  ),
  limited(
    'Todoist, labels',
    choice('todoist/helpers/get-label-allowed-values', 'getTodoistLabelAllowedValues'),
    (ids, position) => ({ results: objects(ids), next_cursor: position ?? null })
  ),
  limited(
    'Zoho CRM, tags',
    choice('zohocrm/helpers/get-tag-allowed-values', 'getZohoCRMTagsAllowedValues'),
    (ids, position) => ({
      tags: objects(ids),
      info: { more_records: Boolean(position), next_page_token: position ?? null },
    })
  ),
];

/** Reads the list from a service that gives these positions one after the other, and then none, so that a read ends */
const readList = async (
  { read, page, path, other, headers }: IList,
  positions: (string | undefined)[],
  size = 2,
  isEmpty: (page: number) => boolean = () => false
) => {
  let pages = 0;
  const sent: Record<string, string> = {};
  const { result, error } = await service.run(
    {
      headers: sent,
      answer: (_method, url) => {
        if (path && !path.test(url)) {
          return other?.(url) ?? {};
        }
        const ids = ['a', 'b', ...Array(size - 2).keys()].map((id) => `${pages}${id}`);
        const empty = isEmpty(pages);
        const position = positions[pages++];
        Object.assign(sent, headers?.(position));
        return page(empty ? [] : ids, position);
      },
    },
    read
  );
  return { result: JSON.stringify(result), error, pages };
};

describe.each(lists)('$name', (list) => {
  it('reads every page once', async () => {
    const { result, error, pages } = await readList(list, ['p', 'q', undefined]);
    expect(error).toBeUndefined();
    expect(pages).toBe(3);
    for (const id of ['0a', '0b', '1a', '1b', '2a', '2b']) {
      expect(result).toContain(id);
    }
  });

  it.each([
    ['the same position again', ['p', 'p', 'p', 'p'], 2],
    ['the position of an earlier page', ['p', 'q', 'p', 'q', 'p'], 3],
  ])('ends with an error at %s', async (_name, positions, expected) => {
    const { error, pages } = await readList(list, positions);
    expect(error?.message).toContain(`${list.label}: The list is incomplete`);
    expect(pages).toBe(expected);
  });

  it('reads on after a page without entries', async () => {
    const { result, error, pages } = await readList(
      list,
      ['p', 'q', undefined],
      2,
      (page) => page === 1
    );
    expect(error).toBeUndefined();
    expect(pages).toBe(3);
    for (const id of ['0a', '0b', '2a', '2b']) {
      expect(result).toContain(id);
    }
    expect(result).not.toContain('1a');
  });

  it('ends with an error when pages without entries do not end', async () => {
    const positions = [...Array(MAX_EMPTY_PAGES + 20).keys()].map((page) => `p${page}`);
    const { error, pages } = await readList(list, positions, 2, () => true);
    expect(error?.message).toContain(
      `${list.label}: The list is incomplete: the service gave ${MAX_EMPTY_PAGES} pages in a row`
    );
    expect(pages).toBe(MAX_EMPTY_PAGES);
  });
});

/** The answer of a service that says that it has more entries, but not where they start */
const unnamed: [RegExp, IList['page'], IList['headers']?][] = [
  [
    /^Notion/,
    (ids) => ({
      results: ids.map((id) => ({ id, title: [{ plain_text: id }], in_trash: false })),
      has_more: true,
      next_cursor: null,
    }),
  ],
  [
    /^Shopify/,
    () => ({
      data: { customers: { edges: [], pageInfo: { hasNextPage: true, endCursor: null } } },
    }),
  ],
  [/^HubSpot, lists/, (ids) => ({ lists: ids.map((listId) => ({ listId })), hasMore: true })],
  [/^Sentry/, objects, () => ({ link: '<https://sentry.io/next>; rel="next"; results="true"' })],
  [/^Zoho/, (ids) => ({ tags: objects(ids), info: { more_records: true } })],
];
describe.each(
  unnamed.flatMap(([name, page, headers]) =>
    lists.filter((list) => name.test(list.name)).map((list) => ({ ...list, page, headers }))
  )
)('$name', (list) => {
  it('ends with an error when a page says that there is more, but not where', async () => {
    const { error, pages } = await readList(list, [undefined]);
    expect(error?.message).toContain(`${list.label}: The list is incomplete`);
    expect(pages).toBe(1);
  });
});

describe('the position of the next page', () => {
  it('does not end a long list', () => {
    const seen = new Set<string>();
    for (let page = 0; page < 5000; page++) {
      expect(nextListPosition(`p${page}`, seen, 'App, list')).toBe(`p${page}`);
    }
    expect(nextListPositionIfAny(undefined, seen, 'App, list')).toBeUndefined();
  });

  it('is refused only after too many pages without entries in a row', () => {
    const seen = new Set<string>();
    let page = 0;
    const next = (entries: number) => nextListPosition(`p${page++}`, seen, 'App, list', entries);
    for (const entries of [1, 0]) {
      for (let empty = 1; empty < MAX_EMPTY_PAGES; empty++) {
        expect(next(0)).toBe(`p${page - 1}`);
      }
      if (entries) {
        next(entries);
      }
    }
    expect(() => next(0)).toThrow('App, list: The list is incomplete: the service gave');
  });

  it.each([null, undefined, ''])('is needed when there are more entries: %p', (position) => {
    expect(() => nextListPosition(position, new Set(), 'App, list')).toThrow(
      'App, list: The list is incomplete'
    );
    expect(nextListPositionIfAny(position, new Set(), 'App, list')).toBeUndefined();
  });
});

describe('the choices of a list that is read page by page', () => {
  const read = async (hasEntries: (page: number) => boolean) => {
    let page = 0;
    const choices = readChoices(
      'App, list',
      async () => ({ items: hasEntries(page) ? [page] : [], next: `p${page++}` }),
      (item: number) => ({ value: item, display_name: `${item}` })
    );
    return { count: await choices.then(({ length }) => length, String), pages: page };
  };

  it('go on after pages without entries, up to the limit', async () => {
    expect(await read((page) => page % 50 === 0)).toEqual({
      count: MAX_CHOICES,
      pages: (MAX_CHOICES - 1) * 50 + 1,
    });
  });

  it('end with an error when the service gives the same page for every position', async () => {
    let page = 0;
    const choices = readChoices(
      'App, list',
      async () => {
        // the end is only for the test
        const next = page++ < 5 * MAX_EMPTY_PAGES ? `${page * 2}` : undefined;
        return { items: ['a', 'b'], next };
      },
      (value: string) => ({ value, display_name: value })
    );
    await expect(choices).rejects.toThrow('App, list: The list is incomplete: the service gave');
    expect(page).toBe(MAX_EMPTY_PAGES + 1);
  });

  it('end with an error when such pages do not end', async () => {
    const { count, pages } = await read(() => false);
    expect(count).toContain('App, list: The list is incomplete: the service gave');
    expect(pages).toBe(MAX_EMPTY_PAGES);
  });
});

describe('a limit of a Twilio list', () => {
  const listCalls = (opts: object, positions: (string | undefined)[]) =>
    readList(twilio('calls', 'calls', action('twilio/actions/list-calls.action', opts)), positions);

  it('ends the read, also in the middle of a page and before a repeated position', async () => {
    const { result, error, pages } = await listCalls({ limit: 3 }, ['p', 'p', 'p']);
    expect(error).toBeUndefined();
    expect(pages).toBe(2);
    expect(JSON.parse(result).map(({ sid }: any) => sid)).toEqual(['0a', '0b', '1a']);
  });

  it('is refused if it is not positive', async () => {
    const { error, pages } = await listCalls({ limit: 0 }, [undefined]);
    expect(error?.message).toContain('Parameter limit must be a positive integer');
    expect(pages).toBe(0);
  });
});

describe('a list of Zendesk ends at an answer without the address of a next page', () => {
  const zendesk = (key: string, read: IList['read']) => ({
    name: `Zendesk, ${key}`,
    label: `Zendesk, ${key}`,
    key,
    read,
  });
  const recordIds = (tableName: string, whereConditions?: object) => () =>
    require('../apps/zendesk/helpers/record-based/shared-utils').getRecordIds({
      token: 'made-up',
      url: context.conn_opts.url,
      tableName,
      whereConditions,
    });
  const subject = {
    exp: '==',
    args: [
      { type_code: 'field reference', field: 'subject' },
      { type_code: 'value', value: 'text' },
    ],
  };

  it.each([
    zendesk(
      'custom_objects',
      choice('zendesk/helpers/get-custom-object-allowed-values', 'getCustomObjectAllowedValues')
    ),
    zendesk('tickets', recordIds('tickets')),
    zendesk('results', recordIds('tickets', subject)),
  ])('$name', async ({ key, ...list }) => {
    for (const end of [{ next_page: null }, {}]) {
      const next = 'https://www.example.com/api/v2/list?page=2';
      // a service that does not know the end gives the first page again; the empty page ends the test
      const pages = [['a', 'b'], ['c'], ['a', 'b'], ['c'], []];
      let count = 0;
      const { result, error } = await readList(
        {
          ...list,
          page: () => {
            const page = (pages[count++] ?? []).map((id) => ({ id, key: id, title: id }));
            return { [key]: page, ...(count === 1 ? { next_page: next } : end) };
          },
        },
        []
      );
      expect(error).toBeUndefined();
      expect(count).toBe(2);
      expect(JSON.parse(result).map((item: any) => item.value ?? item)).toEqual(['a', 'b', 'c']);
    }
  });
});

describe.each(lists.filter(({ name }) => name.endsWith('(limited)')))('$name', (list) => {
  it('ends without an error at its limit, whatever the last position is', async () => {
    const { result, error, pages } = await readList(list, ['p', 'q', 'p', 'p'], 500);
    expect(error).toBeUndefined();
    expect(pages).toBe(list.name.startsWith('HubSpot') ? 2 : 1);
    expect(result).toContain('0a');
  });
});

const airtableChoice = (page: IList['page']): IList => ({
  name: 'Airtable, choice of a record',
  label: 'Airtable, records',
  read: choice('airtable/helpers/get-record-id-allowed-values', 'getAirtableRecordAllowedValues', {
    base_id: 'b',
    table_id: 't',
  }),
  path: /\/v0\/b\/t/,
  other: () => ({ tables: [{ id: 't', name: 't', primaryFieldId: 'f', fields: [] }] }),
  page,
});

describe.each<[string, IList, string]>([
  ...(['new', 'updated'] as const).map((kind): [string, IList, string] => [
    `Airtable, trigger for ${kind} records`,
    {
      ...lists.find(({ name }) => name === 'Airtable, list records')!,
      read: () =>
        require(`../apps/airtable/triggers/${kind}-record.trigger`).default.get_example_event_data({
          ...context,
          opts: { base_id: 'b', table_id: 't' },
        }),
    },
    'Airtable, records: The list is incomplete',
  ]),
  [
    'Notion, table by its title',
    notion('table', 'tables', () =>
      require('../apps/notion/helpers/constants').getNotionDataSourceByTitle({
        token: 'made-up',
        titleQuery: 'none',
      })
    ),
    'The service names the same page as the next one again',
  ],
  [
    'Airtable, choice of a record',
    airtableChoice((ids, position) => ({
      records: ids.map((id) => ({ id, fields: {} })),
      offset: position,
    })),
    'Airtable, records: The list is incomplete',
  ],
  [
    'Airtable, records of a table',
    {
      ...lists.find(({ name }) => name === 'Airtable, list records')!,
      read: async () => {
        const {
          createAirtablePageReader,
        } = require('../apps/airtable/helpers/record-based/constants');
        const readPage = createAirtablePageReader('made-up', '/v0/b/t', {});
        while ((await readPage()).hasMore);
      },
    },
    'The answer names the same page as the next one again',
  ],
])('%s', (_name, list, message) => {
  it('ends with an error at the position of an earlier page', async () => {
    const { error, pages } = await readList(list, ['p', 'q', 'p', 'q', 'p']);
    expect(error?.message).toContain(message);
    expect(pages).toBe(3);
  });
});

describe('the choice of an Airtable record', () => {
  // the service ends the list at the number of records that the request names
  it.each([
    [999, 999],
    [1000, 1000],
    [1001, 1000],
  ])('has of a table with %p records %p', async (total, expected) => {
    const list = airtableChoice(() => ({}));
    const { result, error } = await service.run(
      {
        answer: (_method, url) => {
          if (!list.path!.test(url)) {
            return list.other!(url);
          }
          const query = new URL(url, 'https://api.airtable.com').searchParams;
          const from = Number(query.get('offset') ?? 0);
          const end = Math.min(total, Number(query.get('maxRecords') ?? total));
          const next = Math.min(end, from + 100);
          return {
            records: [...Array(next - from).keys()].map((i) => ({
              id: `r${from + i}`,
              fields: {},
            })),
            ...(next < end && { offset: String(next) }),
          };
        },
      },
      list.read
    );
    expect(error).toBeUndefined();
    expect(new Set(result.map(({ value }: any) => value)).size).toBe(expected);
  });
});
