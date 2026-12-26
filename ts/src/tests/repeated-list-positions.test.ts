// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { nextListPosition, nextListPositionIfAny } from '../global/helpers/list-position';
import { StandInService } from './helpers/stand-in-service';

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
}

const choice = (file: string, name: string, opts = {}) => {
  const get = require(`../apps/${file}`)[name];
  return () => get({ ...context, opts: { ...context.opts, ...opts } });
};
const action = (file: string, opts = {}) => {
  const found = require(`../apps/${file}`).default;
  return () => found.api_function({ ...context.opts, ...opts }, {}, context);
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

const MEETING = { conference: 'conferenceRecords/1' };
const lists: IList[] = [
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
];

/** Reads the list from a service that gives these positions one after the other, and then none, so that a read ends */
const readList = async ({ read, page, path, other }: IList, positions: (string | undefined)[]) => {
  let pages = 0;
  const { result, error } = await service.run(
    {
      answer: (_method, url) => {
        if (path && !path.test(url)) {
          return other?.(url) ?? {};
        }
        return page([`${pages}a`, `${pages}b`], positions[pages++]);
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
});

describe('the position of the next page', () => {
  it('does not end a long list', () => {
    const seen = new Set<string>();
    for (let page = 0; page < 5000; page++) {
      expect(nextListPosition(`p${page}`, seen, 'App, list')).toBe(`p${page}`);
    }
    expect(nextListPositionIfAny(undefined, seen, 'App, list')).toBeUndefined();
  });

  it.each([null, undefined, ''])('is needed when there are more entries: %p', (position) => {
    expect(() => nextListPosition(position, new Set(), 'App, list')).toThrow(
      'App, list: The list is incomplete'
    );
    expect(nextListPositionIfAny(position, new Set(), 'App, list')).toBeUndefined();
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
