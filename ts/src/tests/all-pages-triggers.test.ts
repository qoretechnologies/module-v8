// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * Polling triggers for services that have more items than fit on one page. The apps run as they are; stand-ins take the
 * place of the clients that send their requests, and list the oldest items first unless they are asked for another order.
 */

import { CloudFrontClient } from '@aws-sdk/client-cloudfront';
import { CloudWatchClient } from '@aws-sdk/client-cloudwatch';
import { EC2Client } from '@aws-sdk/client-ec2';
import { LambdaClient } from '@aws-sdk/client-lambda';
import { SNSClient } from '@aws-sdk/client-sns';
import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import axios from 'axios';
import activeDirectory from '../apps/active-directory';
import airtable from '../apps/airtable';
import cloudfront from '../apps/amazon-cloudfront';
import cloudwatch from '../apps/amazon-cloudwatch';
import ec2 from '../apps/amazon-ec2';
import lambda from '../apps/amazon-lambda';
import sns from '../apps/amazon-sns';
import baserow from '../apps/baserow';
import canva from '../apps/canva';
import figma from '../apps/figma';
import firebase from '../apps/firebase';
import front from '../apps/front';
import googleContacts from '../apps/google-contacts';
import googleForms from '../apps/google-forms';
import googleMeet from '../apps/google-meet';
import googleSheets from '../apps/google-sheets';
import googleTasks from '../apps/google-tasks';
import outlook from '../apps/outlook';
import seatable from '../apps/seatable';
import sentry from '../apps/sentry';
import serenity from '../apps/serenity';
import shopify from '../apps/shopify';
import slack from '../apps/slack';
import { slackClient } from '../apps/slack/client';
import teams from '../apps/teams';
import todoist from '../apps/todoist';
import trello from '../apps/trello';
import twilio from '../apps/twilio';
import youtube from '../apps/youtube';
import zoom from '../apps/zoom';
import { day, IListedTrigger, IListing, runListedTrigger, TItem, up } from './utils/listed-trigger';

jest.mock('../global/constants', () => ({
  ...jest.requireActual('../global/constants'),
  // keep the tests fast: the real interval is 10 minutes
  DEFAULT_TRIGGER_POLLING_INTERVAL: 5,
}));

const mockClients: Record<string, any> = {};

jest.mock('../apps/google-meet/helpers/constants', () => ({
  ...jest.requireActual('../apps/google-meet/helpers/constants'),
  createGoogleMeetClient: () => mockClients.meet,
}));
jest.mock('../apps/google-forms/helpers/constants', () => ({
  ...jest.requireActual('../apps/google-forms/helpers/constants'),
  createGoogleFormsClient: () => mockClients.forms,
}));
jest.mock('../apps/google-contacts/helpers/constants', () => ({
  ...jest.requireActual('../apps/google-contacts/helpers/constants'),
  createGooglePeopleClient: () => mockClients.contacts,
}));
jest.mock('../apps/google-sheets/helpers/constants', () => ({
  ...jest.requireActual('../apps/google-sheets/helpers/constants'),
  createGoogleSheetsClient: () => mockClients.sheets,
}));
jest.mock('../apps/google-tasks/helpers/constants', () => ({
  ...jest.requireActual('../apps/google-tasks/helpers/constants'),
  createGoogleTasksClient: () => mockClients.tasks,
}));
jest.mock('../apps/youtube/helpers/constants', () => ({
  ...jest.requireActual('../apps/youtube/helpers/constants'),
  createYouTubeClient: () => mockClients.youtube,
}));
jest.mock('../apps/twilio/helpers/constants', () => ({
  ...jest.requireActual('../apps/twilio/helpers/constants'),
  createTwilioClient: () => mockClients.twilio,
}));
jest.mock('../apps/airtable/helpers/constants', () => ({
  ...jest.requireActual('../apps/airtable/helpers/constants'),
  createAirtableClient: () => mockClients.airtable,
}));

/** The requests that a stand-in got: the name of the command or the path, and the parameters. */
let requests: { name: string; params: TItem }[] = [];

const fetchBefore = global.fetch;

const wait = global.setTimeout;

beforeEach(() => {
  requests = [];
  // some apps pause between two pages
  jest
    .spyOn(global, 'setTimeout')
    .mockImplementation(((run: () => void, ms = 0) =>
      wait(run, ms >= 100 && ms <= 1000 ? 0 : ms)) as typeof setTimeout);
});

afterEach(() => {
  jest.restoreAllMocks();
  global.fetch = fetchBefore;
});

/** Answers the commands of a client of Amazon. */
const aws =
  (client: { prototype: any }, answer: (name: string, input: TItem, listing: IListing) => TItem) =>
  (listing: IListing) => {
    jest.spyOn(client.prototype, 'send').mockImplementation(async (command: any) => {
      requests.push({ name: command.constructor.name, params: command.input });
      return answer(command.constructor.name, command.input, listing);
    });
  };

/** Answers the requests that the host sends for an app. */
const host =
  (
    answer: (params: TItem, listing: IListing, path: string) => unknown,
    method: 'get' | 'post' = 'get'
  ) =>
  (listing: IListing) => {
    jest.spyOn(QorusRequest, method).mockImplementation(async (request: any) => {
      const params = { ...request.params, ...request.data };
      requests.push({ name: request.path, params });
      return { data: answer(params, listing, request.path) } as never;
    });
  };

/** Answers the requests of a client that uses `fetch`. */
const web =
  (answer: (url: URL, listing: IListing, body?: string) => unknown) => (listing: IListing) => {
    const fetch = async (address: string | URL | Request, init?: RequestInit) => {
      const url = new URL(address instanceof Request ? address.url : address);
      requests.push({ name: url.pathname, params: Object.fromEntries(url.searchParams) });
      return Response.json(answer(url, listing, init?.body as string | undefined));
    };
    Object.assign(global, { fetch });
  };

/** Answers the calls of a client that the app makes with a function of its own. */
const client = (name: string, make: (listing: IListing) => TItem) => (listing: IListing) => {
  mockClients[name] = make(listing);
};

/** The list function of a client of Google. */
const googleList = (listing: IListing, key: string, sizeName: string) => async (params: TItem) => {
  requests.push({ name: key, params });
  const { items, next } = listing.page(params[sizeName], params.pageToken);
  return { data: { [key]: items, nextPageToken: next } };
};

/** A list of a client of Twilio, which is read page by page. */
const twilioList = (listing: IListing, name: string) => {
  let params: TItem;
  const read = async (token?: string) => {
    requests.push({ name, params });
    const { items, next } = listing.page(params.pageSize, token);
    return { instances: items, nextPageUrl: next };
  };
  return {
    page: (given: TItem) => {
      params = given;
      return read();
    },
    getPage: read,
  };
};

/** The rows of SeaTable, which are listed as they were created if the service does not sort. */
const seatableRows = (sorts: boolean) =>
  host(({ limit = '1000', order_by, direction }, listing, path) => {
    if (path.includes('app-access-token')) {
      return { access_token: 'fixture', dtable_uuid: 'fixture' };
    }
    // the listing has the row that was changed last at its end
    const { items } = listing.page(Infinity);
    const byCreation = (left: TItem, right: TItem) => (left._ctime < right._ctime ? -1 : 1);
    if (!sorts || order_by === '_ctime') {
      items.sort(byCreation);
    }
    return {
      rows: (sorts && direction === 'desc' ? items.reverse() : items).slice(0, Number(limit)),
    };
  });

/** The messages of Outlook, which are listed in no known order if the app does not ask for one. */
const outlookMessages = web((url, listing) => {
  if (url.pathname.endsWith('/attachments')) {
    return { value: [{ name: 'a.txt' }] };
  }
  const filter = url.searchParams.get('$filter');
  const order = url.searchParams.get('$orderby');
  if (filter && order && !filter.startsWith(order.split(' ')[0])) {
    throw new Error('InefficientFilter');
  }
  const size = Number(url.searchParams.get('$top') ?? 10);
  return {
    value: listing.page(size, undefined, order === 'receivedDateTime desc' ? 'newest' : undefined)
      .items,
  };
});
const message = (n: number) => ({ id: `m-${n}`, receivedDateTime: day(n), hasAttachments: true });

/** The orders of Shopify; the listing has the order that was changed last at its end. */
const shopifyOrders = web((_url, listing, body) => {
  const { query } = JSON.parse(String(body)) as { query: string };
  const args = String(/orders\(([^)]*)\)/.exec(query)?.[1]);
  const { items } = listing.page(Infinity);
  if (args.includes('sortKey: CREATED_AT')) {
    items.sort((left, right) => (left.createdAt < right.createdAt ? -1 : 1));
  }
  const nodes = items.reverse().slice(0, Number(/first: (\d+)/.exec(args)?.[1]));
  return { data: { orders: { edges: nodes.map((node) => ({ node })) } } };
});
const order = (n: number) => ({ id: `gid://shopify/Order/${n}`, createdAt: day(n) });

const changing: [string, IListedTrigger][] = [
  [
    'Google Contacts "New contact"',
    {
      app: googleContacts as never,
      trigger: 'new_contact',
      item: (n) => ({ resourceName: `people/c${n}` }),
      key: 'resourceName',
      id: (n) => `people/c${n}`,
      serve: client('contacts', (listing) => ({
        people: {
          connections: {
            list: async ({ pageSize, pageToken, sortOrder }: TItem) => {
              expect(sortOrder).toBe('LAST_MODIFIED_DESCENDING');
              const { items, next } = listing.page(pageSize, pageToken, 'newest');
              return { data: { connections: items, nextPageToken: next } };
            },
          },
        },
      })),
    },
  ],
  [
    'SeaTable "New row"',
    {
      app: seatable as never,
      trigger: 'new_document',
      options: { table: 't' },
      item: (n) => ({ _id: `r-${n}`, _ctime: day(n), _mtime: day(n) }),
      key: '_id',
      id: (n) => `r-${n}`,
      before: 0,
      serve: seatableRows(true),
    },
  ],
  [
    'Shopify "New order"',
    {
      app: shopify as never,
      trigger: 'shopify-new-order-trigger',
      item: order,
      key: 'id',
      id: String,
      before: 0,
      serve: shopifyOrders,
    },
  ],
];

const services: [string, IListedTrigger][] = [
  ...changing,
  [
    'SeaTable "New row" without an order',
    {
      ...changing.find(([name]) => name.startsWith('SeaTable'))![1],
      serve: seatableRows(false),
    },
  ],
  [
    'Baserow "New row"',
    {
      app: baserow as never,
      trigger: 'new_document',
      options: { table: 't' },
      item: (n) => ({ id: n }),
      key: 'id',
      id: (n) => n,
      before: 0,
      serve: (listing) => {
        let rows: TItem[] = [];
        host(({ size, page }, _listing, path) => {
          if (path.includes('/count/')) {
            rows = listing.page(Infinity).items;
            return { count: rows.length };
          }
          return { results: rows.slice((page - 1) * size, page * size) };
        })(listing);
      },
    },
  ],
  [
    'Google Tasks "New completed task"',
    {
      app: googleTasks as never,
      trigger: 'new_completed_task',
      options: { taskList: 'l' },
      item: (n) => ({ id: `t-${n}`, completed: day(n) }),
      key: 'id',
      id: (n) => `t-${n}`,
      serve: client('tasks', (listing) => ({
        tasks: { list: googleList(listing, 'items', 'maxResults') },
      })),
    },
  ],
  [
    'Slack "New reaction"',
    {
      app: slack as never,
      trigger: 'new_reaction',
      item: (n) => ({
        type: 'message',
        channel: 'C1',
        message: { ts: String(n), user: 'U1', reactions: [{ name: 'eyes', users: ['U2'] }] },
      }),
      key: 'unique_id',
      id: (n) => `C1-${n}-eyes-U2`,
      before: 0,
      version: 'keyVersion',
      serve: (listing) => {
        jest
          .spyOn(slackClient, 'fetchPaginatedPost')
          .mockImplementation(
            async ({ allPages, maxResults = 500 }) =>
              listing.page(allPages ? Infinity : maxResults).items as never
          );
        jest
          .spyOn(slackClient, 'post')
          .mockImplementation(
            async (_path, { limit }) => ({ ok: true, items: listing.page(limit).items }) as never
          );
      },
    },
  ],
  ...[true, false].map((hasAttachments): [string, IListedTrigger] => [
    `Outlook "New email" ${hasAttachments ? 'with' : 'without'} attachments`,
    {
      app: outlook as never,
      trigger: 'new-email',
      options: { hasAttachments },
      item: (n) => ({ ...message(n), hasAttachments }),
      key: 'id',
      id: (n) => `m-${n}`,
      before: 0,
      serve: outlookMessages,
    },
  ]),
  [
    'Amazon CloudFront "New distribution"',
    {
      app: cloudfront as never,
      trigger: 'new_distribution',
      item: (n) => ({
        Id: `D${n}`,
        DomainName: `d${n}.example`,
        LastModifiedTime: new Date(day(n)),
      }),
      key: 'distribution_id',
      id: (n) => `D${n}`,
      before: 0,
      serve: aws(CloudFrontClient, (_name, { Marker }, listing) => {
        const { items, next } = listing.page(100, Marker);
        return { DistributionList: { Items: items, NextMarker: next } };
      }),
    },
  ],
  [
    'Amazon CloudWatch "New alarm"',
    {
      app: cloudwatch as never,
      trigger: 'new_alarm',
      item: (n) => ({ AlarmName: `a-${n}`, AlarmConfigurationUpdatedTimestamp: new Date(day(n)) }),
      key: 'alarm_name',
      id: (n) => `a-${n}`,
      serve: aws(CloudWatchClient, (_name, { MaxRecords, NextToken }, listing) => {
        const { items, next } = listing.page(MaxRecords, NextToken);
        return { MetricAlarms: items, NextToken: next };
      }),
    },
  ],
  [
    'Amazon CloudWatch "Alarm state change"',
    {
      app: cloudwatch as never,
      trigger: 'alarm_state_change',
      item: (n) => ({
        AlarmName: `a-${n}`,
        StateValue: 'ALARM',
        StateUpdatedTimestamp: new Date(day(n)),
      }),
      key: 'state_change_key',
      id: (n) => `a-${n}_${new Date(day(n)).getTime()}_ALARM`,
      serve: aws(CloudWatchClient, (_name, { MaxRecords, NextToken }, listing) => {
        const { items, next } = listing.page(MaxRecords, NextToken);
        return { MetricAlarms: items, NextToken: next };
      }),
    },
  ],
  [
    'Amazon EC2 "New instance"',
    {
      app: ec2 as never,
      trigger: 'new_instance',
      options: { instance_states: ['running'] },
      item: (n) => ({ InstanceId: `i-${n}`, LaunchTime: new Date(day(n)) }),
      key: 'instance_id',
      id: (n) => `i-${n}`,
      before: 0,
      serve: aws(EC2Client, (_name, { MaxResults, NextToken }, listing) => {
        const { items, next } = listing.page(MaxResults, NextToken);
        // two instances of one launch, then one of another
        return {
          Reservations: [
            { Instances: items.slice(0, 2) },
            ...items.slice(2).map((i) => ({ Instances: [i] })),
          ],
          NextToken: next,
        };
      }),
    },
  ],
  [
    'Amazon EC2 "New scheduled event"',
    {
      app: ec2 as never,
      trigger: 'new_scheduled_event',
      options: { instance_ids: ['i-1'], event_types: ['system-reboot'] },
      item: (n) => ({
        InstanceId: `i-${n}`,
        Events: [{ Code: 'system-reboot', NotBefore: new Date(day(n)) }],
      }),
      key: 'event_id',
      id: (n) => `i-${n}-system-reboot-${day(n)}`,
      before: 0,
      serve: aws(EC2Client, (_name, { NextToken }, listing) => {
        const { items, next } = listing.page(100, NextToken);
        return { InstanceStatuses: items, NextToken: next };
      }),
    },
  ],
  [
    'Amazon Lambda "New function"',
    {
      app: lambda as never,
      trigger: 'new_function',
      item: (n) => ({ FunctionName: `f-${n}`, LastModified: day(n) }),
      key: 'function_name',
      id: (n) => `f-${n}`,
      serve: aws(LambdaClient, (_name, { MaxItems, Marker }, listing) => {
        const { items, next } = listing.page(Math.min(MaxItems, 50), Marker);
        return { Functions: items, NextMarker: next };
      }),
    },
  ],
  [
    'Amazon Lambda "New layer version"',
    {
      app: lambda as never,
      trigger: 'new_layer_version',
      item: (n) => ({ LayerName: `l-${n}`, CreatedDate: day(n) }),
      key: 'layer_version_arn',
      id: (n) => `arn:l-${n}:1`,
      serve: aws(LambdaClient, (name, { MaxItems, Marker, LayerName }, listing) => {
        if (name === 'ListLayerVersionsCommand') {
          const n = Number(LayerName.slice(2));
          return { LayerVersions: [{ LayerVersionArn: `arn:l-${n}:1`, CreatedDate: day(n) }] };
        }
        const { items, next } = listing.page(MaxItems, Marker);
        return { Layers: items, NextMarker: next };
      }),
    },
  ],
  [
    'Amazon SNS "New topic"',
    {
      app: sns as never,
      trigger: 'new_topic',
      item: (n) => ({ TopicArn: `arn:aws:sns:us-east-1:1:t-${n}` }),
      key: 'topic_arn',
      id: (n) => `arn:aws:sns:us-east-1:1:t-${n}`,
      before: 100,
      serve: aws(SNSClient, (name, { NextToken }, listing) => {
        if (name === 'GetTopicAttributesCommand') {
          return { Attributes: { Owner: 'owner' } };
        }
        const { items, next } = listing.page(100, NextToken);
        return { Topics: items, NextToken: next };
      }),
    },
  ],
  [
    'Canva "New design"',
    {
      app: canva as never,
      trigger: 'new_design',
      item: (n) => ({ id: `d-${n}` }),
      key: 'id',
      id: (n) => `d-${n}`,
      before: 25,
      serve: host(({ limit = '25', continuation, sort_by }, listing) => {
        const { items, next } = listing.page(
          Number(limit),
          continuation,
          sort_by === 'modified_descending' ? 'newest' : undefined
        );
        return { items, continuation: next };
      }),
    },
  ],
  [
    'Canva "New thread reply"',
    {
      app: canva as never,
      trigger: 'new_thread_reply',
      options: { design: 'd', thread: 't' },
      item: (n) => ({ id: `r-${n}` }),
      key: 'id',
      id: (n) => `r-${n}`,
      serve: host(({ limit = '50', continuation }, listing) => {
        const { items, next } = listing.page(Number(limit), continuation);
        return { items, continuation: next };
      }),
    },
  ],
  [
    'Firebase "New user"',
    {
      app: firebase as never,
      trigger: 'new_user',
      options: { project_id: 'p' },
      item: (n) => ({ localId: `u-${n}`, createdAt: String(new Date(day(n)).getTime()) }),
      key: 'localId',
      id: (n) => `u-${n}`,
      serve: host(
        ({ limit, sortBy, order }, listing) => ({
          userInfo: listing.page(
            Number(limit),
            undefined,
            sortBy === 'CREATED_AT' && order === 'DESC' ? 'newest' : undefined
          ).items,
        }),
        'post'
      ),
    },
  ],
  [
    'Front "New contact note"',
    {
      app: front as never,
      trigger: 'new_contact_note',
      options: { contactId: 'c' },
      item: (n) => ({ body: `Note ${n}`, created_at: n }),
      key: 'created_at',
      id: (n) => n,
      before: 20,
      serve: host(({ page_token }, listing) => {
        const { items, next } = listing.page(50, page_token);
        return {
          _pagination: {
            next: next && `https://api2.frontapp.com/contacts/c/notes?page_token=${next}`,
          },
          _results: items,
        };
      }),
    },
  ],
  [
    'Google Meet "Recording created"',
    {
      app: googleMeet as never,
      trigger: 'recording_created',
      options: { conference: 'conferenceRecords/c' },
      item: (n) => ({ name: `r-${n}`, state: 'FILE_GENERATED' }),
      key: 'name',
      id: (n) => `r-${n}`,
      before: 0,
      serve: client('meet', (listing) => ({
        conferenceRecords: { recordings: { list: googleList(listing, 'recordings', 'pageSize') } },
      })),
    },
  ],
  [
    'Google Meet "Transcript created"',
    {
      app: googleMeet as never,
      trigger: 'transcript_created',
      options: { conference: 'conferenceRecords/c' },
      item: (n) => ({ name: `t-${n}`, state: 'FILE_GENERATED' }),
      key: 'name',
      id: (n) => `t-${n}`,
      before: 0,
      serve: client('meet', (listing) => ({
        conferenceRecords: {
          transcripts: { list: googleList(listing, 'transcripts', 'pageSize') },
        },
      })),
    },
  ],
  [
    'Microsoft Entra ID "New user"',
    {
      app: activeDirectory as never,
      trigger: 'new_user',
      item: (n) => ({ id: `u-${n}`, createdDateTime: day(n) }),
      key: 'id',
      id: (n) => `u-${n}`,
      before: 0,
      serve: web(({ searchParams }, listing) => ({
        value: listing.page(
          Number(searchParams.get('$top')),
          undefined,
          searchParams.get('$orderby') === 'createdDateTime desc' ? 'newest' : undefined
        ).items,
      })),
    },
  ],
  [
    'Outlook "New contact"',
    {
      app: outlook as never,
      trigger: 'new-contact',
      item: (n) => ({ id: `c-${n}`, displayName: `Name ${n}` }),
      key: 'id',
      id: (n) => `c-${n}`,
      serve: web(({ searchParams }, listing) => {
        const { items, next } = listing.page(
          Number(searchParams.get('$top') ?? 50),
          searchParams.get('$skip')
        );
        return {
          value: items,
          ...(next && {
            '@odata.nextLink': `https://graph.microsoft.com/v1.0/me/contacts?$top=50&$skip=${next}`,
          }),
        };
      }),
    },
  ],
  ...(['new_organization_issue', 'new_project_issue'] as const).map(
    (trigger): [string, IListedTrigger] => [
      `Sentry "${trigger}"`,
      {
        app: sentry as never,
        trigger,
        options: { projectId: '1' },
        item: (n) => ({ id: String(n), firstSeen: day(n) }),
        key: 'id',
        id: String,
        before: 0,
        serve: (listing) => {
          jest.spyOn(axios, 'get').mockImplementation(async (address, config) => {
            const params: TItem = config?.params ?? {};
            requests.push({ name: new URL(address).pathname, params });
            const { items } = listing.page(
              Number(params.limit ?? 25),
              undefined,
              params.sort === 'new' ? 'newest' : undefined
            );
            return { data: items, headers: {} };
          });
        },
      },
    ]
  ),
  [
    'Shopify "Shopify abandoned cart"',
    {
      app: shopify as never,
      trigger: 'shopify-abandoned-cart-trigger',
      item: (n) => ({ id: `gid://shopify/AbandonedCheckout/${n}`, createdAt: day(n) }),
      key: 'id',
      id: String,
      before: 0,
      serve: web((_url, listing, body) => {
        const { query } = JSON.parse(String(body)) as { query: string };
        const args = String(/abandonedCheckouts\(([^)]*)\)/.exec(query)?.[1]);
        const { items } = listing.page(
          Number(/first: (\d+)/.exec(args)?.[1]),
          undefined,
          args.includes('sortKey: CREATED_AT, reverse: true') ? 'newest' : undefined
        );
        return { data: { abandonedCheckouts: { edges: items.map((node) => ({ node })) } } };
      }),
    },
  ],
  [
    'Teams "New channel message"',
    {
      app: teams as never,
      trigger: 'new-channel-message',
      options: { teamId: 't', channelId: 'c' },
      item: (n) => ({ id: String(n), createdDateTime: day(n) }),
      key: 'id',
      id: String,
      serve: web(({ searchParams }, listing) => {
        const size = Number(searchParams.get('$top') ?? 20);
        const { items, next } = listing.page(Math.min(size, 50), searchParams.get('$skiptoken'));
        return {
          value: items,
          ...(next && {
            '@odata.nextLink': `https://graph.microsoft.com/v1.0/teams/t/channels/c/messages?$top=${size}&$skiptoken=${next}`,
          }),
        };
      }),
    },
  ],
  [
    'Teams "New chat message"',
    {
      app: teams as never,
      trigger: 'new-chat-message',
      options: { chatId: 'c' },
      item: (n) => ({ id: String(n), createdDateTime: day(n) }),
      key: 'id',
      id: String,
      serve: web(({ searchParams }, listing) => ({
        value: listing.page(
          Number(searchParams.get('$top')),
          undefined,
          searchParams.get('$orderby') === 'createdDateTime desc' ? 'newest' : undefined
        ).items,
      })),
    },
  ],
  [
    'Trello "New label"',
    {
      app: trello as never,
      trigger: 'new-label',
      options: { boardId: 'b' },
      item: (n) => ({ id: `l-${n}`, name: `Label ${n}` }),
      key: 'id',
      id: (n) => `l-${n}`,
      serve: host(({ limit = '50' }, listing, path) =>
        path.endsWith('/labels') ? listing.page(Number(limit)).items : { name: 'Board' }
      ),
    },
  ],
  [
    'Twilio "New transcription"',
    {
      app: twilio as never,
      trigger: 'new_transcription',
      item: (n) => ({ sid: `TR${n}`, dateCreated: new Date(day(n)) }),
      key: 'sid',
      id: (n) => `TR${n}`,
      before: 0,
      serve: client('twilio', (listing) => ({
        transcriptions: twilioList(listing, 'transcriptions'),
        // as before: only the recordings that were made after the last poll
        recordings: Object.assign(
          () => ({ transcriptions: { page: async () => ({ instances: [] }) } }),
          {
            page: async () => {
              listing.page(1);
              return { instances: [] };
            },
          }
        ),
      })),
    },
  ],
  [
    'YouTube "New playlist video"',
    {
      app: youtube as never,
      trigger: 'new_playlist_video',
      options: { playlist: 'p' },
      item: (n) => ({ id: `v-${n}` }),
      key: 'id',
      id: (n) => `v-${n}`,
      serve: client('youtube', (listing) => ({
        playlistItems: { list: googleList(listing, 'items', 'maxResults') },
      })),
    },
  ],
  ...(
    [
      ['new_meeting', 'meetings'],
      ['new_webinar', 'webinars'],
    ] as const
  ).map(([trigger, object]): [string, IListedTrigger] => [
    `Zoom "${trigger}"`,
    {
      app: zoom as never,
      trigger,
      options: { meeting_event_type: 'upcoming' },
      item: (n) => ({ id: n, uuid: `u-${n}`, created_at: day(n), start_time: day(n) }),
      key: 'id',
      id: (n) => n,
      serve: host(({ page_size, next_page_token }, listing) => {
        const { items, next } = listing.page(Number(page_size), next_page_token);
        return { [object]: items, next_page_token: next ?? '' };
      }),
    },
  ]),
];

describe.each(services)('%s', (_name, service) => {
  const { before = 50, version = 'listVersion' } = service;

  it.each([10, 49, 50, 60, 140])('reports new items after %i others', async (count) => {
    const { reported } = await runListedTrigger(service, [up(count), up(count + 1), up(count + 3)]);
    expect(reported[0]).toBe(service.id(count + 1));
    // a service that lists its items in an order of its own does not tell which one is newer
    expect(reported.slice(1).sort()).toEqual(
      [count + 2, count + 3].map((n) => service.id(n)).sort()
    );
  });

  it.each([50, 51, 60, 140, 1000, 1001, 1200])(
    'reports nothing when some of %i items are deleted',
    async (count) => {
      const rest = up(count).filter((n) => n !== 5 && n !== count - 5 && n !== count);
      const { reported } = await runListedTrigger(service, [up(count), rest, rest]);
      expect(reported).toEqual([]);
    }
  );

  describe('with the position that the module stored before the update', () => {
    // the keys as the trigger stores them now, without the version of the list or of the keys
    const stored = async (count: number) => {
      const { position } = await runListedTrigger(service, [up(count)]);
      const { [version]: stated, full, ...rest } = position;
      expect(stated).toBe(2);
      return { ...rest, delivered: rest.delivered.slice(0, before || 50) };
    };

    it('reports none of the items that it had not seen, and then the new one', async () => {
      const count = 140;
      const position = await stored(count);
      const first = await runListedTrigger(
        service,
        [up(count), up(count), up(count + 1)],
        position
      );
      expect(first.reported).toEqual([service.id(count + 1)]);
      const next = await runListedTrigger(service, [up(count + 2)], first.position);
      expect(next.reported).toEqual([service.id(count + 2)]);
    });

    it('reports an item that was created during the update only if all others were known', async () => {
      const count = Math.max(before - 5, 5);
      const { reported } = await runListedTrigger(service, [up(count + 1)], await stored(count));
      expect(reported).toEqual(before ? [service.id(count + 1)] : []);
    });
  });
});

describe('an old item that is changed', () => {
  it.each(changing)('is not reported as a new one by %s', async (_name, service) => {
    const rest = up(140).slice(1);
    const { reported } = await runListedTrigger(service, [
      up(140),
      [...rest, 1],
      [...rest, 1, 141],
    ]);
    expect(reported).toEqual([service.id(141)]);
  });

  it('is reported by Shopify "New order" when it gets the chosen status', async () => {
    const [, service] = changing.find(([name]) => name.startsWith('Shopify'))!;
    const paid = up(140).filter((n) => n !== 3);
    const { reported } = await runListedTrigger(
      { ...service, options: { orderStatus: 'PAID' } },
      // 120 is no longer listed, so that an old order moves up
      [paid, [...paid, 3], [...paid.filter((n) => n !== 120), 3]]
    );
    expect(reported).toEqual(['3']);
  });
});

describe('Outlook "New email with attachment"', () => {
  it('asks for the newest messages', async () => {
    const service: IListedTrigger = {
      app: outlook as never,
      trigger: 'new-email-with-attachment',
      item: message,
      key: 'id',
      id: (n) => `m-${n}`,
      serve: outlookMessages,
    };
    const reported: unknown[] = [];
    const run = await runListedTrigger(service, [up(60), up(61), up(63)]);
    reported.push(...run.reported);
    expect(reported).toHaveLength(3);
    requests
      .filter(({ name }) => name.endsWith('/messages'))
      .forEach(({ params }) => expect(params.$orderby).toBe('receivedDateTime desc'));
  });
});

describe('a list with the newest item at its end', () => {
  const sheet: IListedTrigger = {
    app: googleSheets as never,
    trigger: 'new_spreadsheet_row',
    options: { spreadsheet_id: 's', sheet_id: '7' },
    item: (n) => ({ n }),
    key: 'Name',
    id: (n) => `row ${n}`,
    serve: client('sheets', (listing) => {
      let rows: unknown[][] = [];
      return {
        spreadsheets: {
          get: async () => {
            rows = [['Name'], ...listing.page(Infinity).items.map(({ n }) => [`row ${n}`])];
            return { data: { sheets: [{ properties: { sheetId: 7, title: 'Sheet' } }] } };
          },
          values: {
            get: async ({ range }: TItem) => {
              const [, first, last] = /![A-Z]*(\d*):[A-Z]*(\d*)$/.exec(range) ?? [];
              return {
                data: { values: rows.slice(Number(first || 1) - 1, Number(last || rows.length)) },
              };
            },
          },
        },
      };
    }),
  };
  const conversation: IListedTrigger = {
    app: serenity as never,
    trigger: 'new-conversation-message',
    options: { conversationId: 'c', sender: 'all' },
    item: (n) => ({ sender: 'user', createdAt: day(n) }),
    key: 'createdAt',
    id: day,
    serve: host((_params, listing) => ({
      messagesJson: JSON.stringify(listing.page(Infinity).items),
    })),
  };
  const last: [string, IListedTrigger][] = [
    ['Google Sheets "New row"', sheet],
    ['Serenity "New conversation message"', conversation],
  ];

  it.each(last)('%s reports new items in their order', async (_name, service) => {
    const { reported } = await runListedTrigger(service, [up(60), up(61), up(64)]);
    expect(reported).toEqual([61, 62, 63, 64].map(service.id));
  });

  it.each(last)('%s reports nothing when an item is deleted', async (_name, service) => {
    const rest = up(60).filter((n) => n !== 55);
    const { reported } = await runListedTrigger(service, [up(60), rest, rest]);
    expect(reported).toEqual([]);
  });
});

describe('triggers that ask for the time after the last poll', () => {
  const timed: [string, IListedTrigger, string[]][] = [
    [
      'Google Forms "New form response"',
      {
        app: googleForms as never,
        trigger: 'new_form_response',
        options: { form_id: 'f' },
        item: (n) => ({ responseId: `r-${n}`, createTime: day(n) }),
        key: 'response_id',
        id: (n) => `r-${n}`,
        serve: client('forms', (listing) => ({
          forms: {
            get: async () => ({ data: { info: { title: 'Form' } } }),
            responses: {
              list: (params: TItem) =>
                googleList(
                  listing,
                  'responses',
                  'pageSize'
                )({ ...params, pageSize: params.pageSize ?? 100 }),
            },
          },
        })),
      },
      ['filter'],
    ],
    [
      'Todoist "New completed task"',
      {
        app: todoist as never,
        trigger: 'new_completed_task',
        item: (n) => ({ id: `t-${n}`, completed_at: day(n) }),
        key: 'id',
        id: (n) => `t-${n}`,
        serve: host(({ limit, cursor }, listing) => {
          const { items, next } = listing.page(Math.min(Number(limit), 100), cursor);
          return { items, next_cursor: next ?? null };
        }),
      },
      ['since', 'until'],
    ],
    [
      'Twilio "New message"',
      {
        app: twilio as never,
        trigger: 'new_message',
        item: (n) => ({ sid: `SM${n}` }),
        key: 'sid',
        id: (n) => `SM${n}`,
        serve: client('twilio', (listing) => ({
          messages: twilioList(listing, 'messages'),
        })),
      },
      ['dateSentAfter'],
    ],
    [
      'Twilio "New recording"',
      {
        app: twilio as never,
        trigger: 'new_recording',
        item: (n) => ({ sid: `RE${n}` }),
        key: 'sid',
        id: (n) => `RE${n}`,
        serve: client('twilio', (listing) => ({
          recordings: twilioList(listing, 'recordings'),
        })),
      },
      ['dateCreatedAfter'],
    ],
    ...(['new_record', 'updated_record'] as const).map(
      (trigger): [string, IListedTrigger, string[]] => [
        `Airtable "${trigger}"`,
        {
          app: airtable as never,
          trigger,
          options: { base_id: 'b', table_id: 't' },
          item: (n) => ({ id: `rec${n}`, fields: { n } }),
          key: 'id',
          id: (n) => `rec${n}`,
          serve: client('airtable', (listing) => ({
            base: () => ({
              table: () => ({
                // the app checks the positions of the pages here; this stand-in gives none
                _base: {},
                select: (params: TItem) => ({
                  eachPage: async (
                    each: (records: TItem[], next: () => void) => void
                  ): Promise<void> => {
                    requests.push({ name: 'records', params });
                    let token: string | undefined;
                    let left = params.maxRecords ?? Infinity;
                    do {
                      const { items, next } = listing.page(Math.min(params.pageSize, left), token);
                      left -= items.length;
                      token = left > 0 ? next : undefined;
                      each(items, () => undefined);
                    } while (token);
                  },
                }),
              }),
            }),
          })),
        },
        ['filterByFormula'],
      ]
    ),
  ];

  it.each(timed)(
    '%s reports all items of the time, also if there are many',
    async (_name, service, names) => {
      const { reported } = await runListedTrigger(service, [[], up(140), up(140)]);
      expect([...reported].sort()).toEqual(up(140).map(service.id).sort());
      // each request says from which time on
      expect(requests.length).toBeGreaterThan(2);
      requests.forEach(({ params }) => names.forEach((name) => expect(params[name]).toBeTruthy()));
    }
  );

  it.each(timed)('%s asks from the time of the last poll when it starts', async (...args) => {
    const [, service, [name]] = args;
    const lastPollTime = new Date(Date.now() - 86_400_000).toISOString();
    const position = { version: 1, delivered: [service.id(1)], lastPollTime };
    const run = await runListedTrigger(service, [[1, 2]], position);

    // a change of a record is a new one, also of a record that was reported
    const known = service.trigger === 'updated_record' ? [service.id(1)] : [];
    expect([...run.reported].sort()).toEqual([...known, service.id(2)]);
    expect(JSON.stringify(requests.find(({ params }) => params[name])?.params)).toContain(
      lastPollTime
    );
    expect(run.position.lastPollTime > lastPollTime).toBe(true);
  });

  it('Airtable "Updated record" reports each change of a record once', async () => {
    const [, service] = timed.find(([name]) => name.includes('updated_record'))!;
    // Airtable gives an attachment another address in each answer
    let answers = 0;
    const file = (id: string) => ({
      id,
      filename: 'a.txt',
      url: `https://host.invalid/${++answers}`,
      thumbnails: { small: { url: `https://host.invalid/${++answers}` } },
    });
    const contents: TItem[] = [
      { Status: 'open', Files: [file('att1')] },
      { Files: [file('att1')], Status: 'open' },
      { Status: 'done', Files: [file('att1')] },
      { Status: 'done', Files: [file('att2')] },
      { Status: 'open', Files: [file('att1')] },
    ];
    const item = (n: number) => ({ id: 'rec1', fields: contents[n - 1] });
    const lists = [[], [1], [2], [3], [4], [5], []];
    const { reported } = await runListedTrigger({ ...service, item, key: 'fields' }, lists);
    expect(reported).toEqual([contents[0], contents[2], contents[3], contents[4]]);
  });

  it('Todoist "New completed task" asks for the longest period that Todoist lists', async () => {
    const [, service] = timed.find(([name]) => name.startsWith('Todoist'))!;
    const position = { version: 1, delivered: [], lastPollTime: '2020-01-01T00:00:00.000Z' };
    const { reported } = await runListedTrigger(service, [[1]], position);
    const { since, until } = requests[0].params;

    expect(reported).toEqual(['t-1']);
    expect((Date.parse(until) - Date.parse(since)) / 86_400_000).toBeCloseTo(89, 3);
  });

  it('Zoom "New meeting summary" asks from an hour before the last poll when it starts', async () => {
    const lastPollTime = '2026-12-01T12:00:00.000Z';
    const position = { version: 1, keyVersion: 2, delivered: [], lastPollTime };
    const { reported } = await runListedTrigger(
      {
        app: zoom as never,
        trigger: 'new_meeting_summary',
        item: (n) => ({ meeting_uuid: `u-${n}`, summary_created_time: day(n) }),
        key: 'meeting_uuid',
        id: (n) => `u-${n}`,
        serve: host((_params, listing) => ({ summaries: listing.page(Infinity).items })),
      },
      [[1]],
      position
    );

    expect(reported).toEqual(['u-1']);
    expect(requests[0].params.from).toBe('2026-12-01T11:00:00Z');
  });
});

describe('Twilio "New transcription"', () => {
  const service = (options: TItem) => {
    let polls = 0;
    const listed: TItem[] = [];
    const trigger: IListedTrigger = {
      app: twilio as never,
      trigger: 'new_transcription',
      options,
      item: (n) => ({ sid: `TR${n}`, dateCreated: new Date(day(n)) }),
      key: 'sid',
      id: (n) => `TR${n}`,
      serve: client('twilio', (listing) => ({
        recordings: Object.assign(
          // the recording is there from the first poll on, its transcription only from the second one on
          (sid: string) => ({
            transcriptions: {
              page: async () => ({
                instances: polls > 1 ? [{ sid: `TR-${sid}`, dateCreated: new Date() }] : [],
              }),
            },
          }),
          {
            page: async (params: TItem) => {
              listing.page(1);
              polls++;
              listed.push(params);
              return { instances: params.dateCreatedAfter ? [] : [{ sid: 'RE1' }] };
            },
          }
        ),
      })),
    };
    return { trigger, listed };
  };

  it.each([{ callSid: 'CA1' }, { conferenceSid: 'CF1' }])(
    'reports a transcription that is ready later than its recording with %j',
    async (options) => {
      const { trigger, listed } = service(options);
      const { reported } = await runListedTrigger(trigger, [[1], [1]]);
      expect(reported).toEqual(['TR-RE1']);
      expect(listed[0]).toMatchObject(options);
    }
  );
});

describe('Amazon Lambda "New layer version"', () => {
  it('reports nothing new after a poll in which a layer could not be listed', async () => {
    const [, service] = services.find(([name]) => name.includes('layer version'))!;
    let fails = 0;
    const { reported } = await runListedTrigger(
      {
        ...service,
        serve: aws(LambdaClient, (name, { MaxItems, Marker, LayerName }, listing) => {
          if (name === 'ListLayerVersionsCommand') {
            if (LayerName === 'l-2' && ++fails === 2) {
              throw new Error('Too many requests');
            }
            return { LayerVersions: [{ LayerVersionArn: `arn:${LayerName}:1` }] };
          }
          const { items, next } = listing.page(MaxItems, Marker);
          return { Layers: items, NextMarker: next };
        }),
      },
      [up(3), up(3), up(3), up(3)]
    );
    expect(fails).toBeGreaterThan(2);
    expect(reported).toEqual([]);
  });
});

describe('Figma', () => {
  const triggers: [string, IListedTrigger][] = [
    [
      'New file version',
      {
        app: figma as never,
        trigger: 'new_file_version',
        options: { key: 'f-1' },
        item: (n) => ({ id: String(n), created_at: day(n) }),
        key: 'id',
        id: String,
        serve: host(({ page_size = '30' }, listing) => ({
          versions: listing.page(Number(page_size), undefined, 'newest').items,
        })),
      },
    ],
    [
      'New file comment',
      {
        app: figma as never,
        trigger: 'new_file_comment',
        options: { key: 'f-1' },
        item: (n) => ({ id: String(n), created_at: day(n) }),
        key: 'id',
        id: String,
        serve: host((_params, listing) => ({ comments: listing.page(Infinity).items })),
      },
    ],
  ];

  it.each(triggers)(
    '"%s" asks for the chosen file and reports what is new',
    async (_name, service) => {
      const { reported } = await runListedTrigger(service, [up(60), up(61), up(63)]);
      expect(reported[0]).toBe('61');
      expect(reported.slice(1).sort()).toEqual(['62', '63']);
      requests.forEach(({ name }) => expect(name).toContain('files/f-1/'));
    }
  );

  it.each(triggers)('"%s" does not start without a file', async (_name, service) => {
    await expect(runListedTrigger({ ...service, options: {} }, [up(1)])).rejects.toThrow('key');
  });
});

describe('Amazon SNS "New topic"', () => {
  it('asks for the attributes of a new topic only', async () => {
    const [, service] = services.find(([name]) => name.includes('SNS'))!;
    await runListedTrigger(service, [up(5), up(6)]);
    expect(
      requests
        .filter(({ name }) => name === 'GetTopicAttributesCommand')
        .map(({ params }) => params)
    ).toEqual([{ TopicArn: service.id(6) }]);
  });
});
