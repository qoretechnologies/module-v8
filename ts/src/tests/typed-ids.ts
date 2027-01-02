// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { QoreApiClient } from '../global/helpers/QoreApiClient';
import known from './data/typed-ids.json';
import { inventedConnection, inventedOptions } from './helpers/invented-values';
import { StandInService } from './helpers/stand-in-service';
import { appsOfThisFile, eachOf } from './helpers/test-parts';

// Some lists of choices have only the first entries of the service, and a required field with such a list takes a typed
// ID, too: its description says so.  data/typed-ids.json has
// - "incomplete": the functions that make these lists, how many entries they give at most, and the sentence that says
//   so
// - "open": the fields of these lists that do not take a typed ID yet; new fields do not come here
// - "not_sent": fields whose value is in no request, and why
// - "first_page": functions that read only the first page of the service: to be repaired
// - "one_answer": functions that use the client for pages with a service that gives all entries in one answer
// - "others": every other function of a required field that takes only an entry of its list.  Before a new function comes
//   here, look whether it stops at a number of entries: then it belongs to "incomplete"
// - "optional_others": the same for the functions that only optional fields have, in the apps of OPTIONAL_DONE.  They
//   list the few settings of an account (stages, pipelines, kinds), or what the service limits itself
// - "optional_open": functions that only optional fields have, whose list is not complete: to be repaired
// A function without a name stands with the name of its field in brackets.  Optional fields are looked at only in the
// apps of OPTIONAL_DONE; fields that appear only after another choice (get_dependent_options) are not looked at.
// A typed ID is checked for its form before any request, and is one name in an address
// The files typed-ids-<number>.test.ts run these tests, each for its share of the apps (see helpers/test-parts.ts)

interface IIncomplete {
  limit: number;
  /** the sentence in the description; not given for an app whose fields are open */
  says?: string;
}

const incomplete: Record<string, Record<string, IIncomplete>> = known.incomplete;
const open: Record<string, string[]> = known.open;
const notSent: Record<string, string> = known.not_sent;
const complete: Record<string, string[]>[] = [known.one_answer, known.others];
const firstPage: Record<string, string[]> = known.first_page;

const APPS = join(__dirname, '../apps');
const CATALOGUES = join(__dirname, '../../../qlib/TypeScriptActionInterface/i18n');
const LOCALES = 'cs de es fr it ja ko pl sk uk zh-Hant zh-TW'.split(' ');

/** A text that is no ID of a list, with characters that change an address; its form in an address and in a body */
const TEXT = { id: 'typed/1?x#y', sent: /typed%2F1%3Fx%23y|"typed\/1\?x#y"/, raw: 'typed/1' };
/**
 * A number that is no ID of a list; its form in an address, where a list has encoded commas, and in a body, where it is
 * no text
 */
const NUMBER = {
  id: '1234567',
  sent: /((?<![\w"-])|(?<=%2C))1234567(?![\w".-])/,
  raw: undefined,
};
/** The same in a field for a text */
const NUMBER_TEXT = { ...NUMBER, sent: /"1234567"|(?<![\w"-])1234567(?![\w".-])/ };
/** Texts that are no ID: in an address they lead to another one */
const NO_TEXTS = ['..', '.', ' ', 'a/../b', '%2e%2e'];
const NO_NUMBERS = ['0', '-1', '1.5', '1e3', '0x1', 'a', '1/2', ...NO_TEXTS];

interface IField {
  app: string;
  item: any;
  path: string[];
  option: any;
  /** the function that makes the list of choices, and its name */
  get: (context: any) => Promise<any[]>;
  getter: string;
  /** the value is a list of IDs */
  several: boolean;
  typed: boolean;
}

/** The required fields of an app whose choices are read from the service, also the ones in a field with fields */
const fieldsOf = (app: string): IField[] => {
  const found: IField[] = [];
  const walk = (item: any, options: any, path: string[]) => {
    for (const [name, option] of Object.entries<any>(options ?? {})) {
      if (!option || typeof option !== 'object') {
        continue;
      }
      const at = [...path, name];
      for (const several of [false, true]) {
        const get = several ? option.get_element_allowed_values : option.get_allowed_values;
        const typed = several
          ? option.element_allowed_values_creatable
          : option.allowed_values_creatable;
        if (get && option.required) {
          const named = get.name && !/^get_(element_)?allowed_values$/.test(get.name);
          const getter = named ? get.name : `(${name})`;
          found.push({ app, item, path: at, option, get, getter, several, typed: Boolean(typed) });
        }
      }
      if (option.type && typeof option.type === 'object') {
        walk(item, option.type.fields, at);
        walk(item, option.type.element_type?.fields, at);
      }
    }
  };
  for (const item of require(`../apps/${app}`).default('en').actions) {
    walk(item, item.options, []);
  }

  return found;
};

const entryOf = ({ item, path }: IField) => `${item.action}/${path.join('.')}`;
const nameOf = (field: IField) => `${field.app}/${entryOf(field)}`;
const limitOf = ({ app, getter }: IField): IIncomplete | undefined => incomplete[app]?.[getter];
const hasNumber = ({ option, several }: IField) =>
  /number|int/.test(JSON.stringify(several ? option.type.element_type : option.type));
/** The IDs of a service can be whole numbers although its fields take a text */
const isNumber = (field: IField) => hasNumber(field) || !!SERVICES[field.app].numbers;
const typedOf = (field: IField) =>
  SERVICES[field.app].typed?.(field) ??
  (hasNumber(field) ? NUMBER : isNumber(field) ? NUMBER_TEXT : TEXT);
/** An ID that is a name with "/", such as "people/typed-1", and is in an address as it is */
const nameId = (id: string) => ({
  id,
  sent: new RegExp(`/${id}(?![\\w-])|"${id}"`),
  raw: undefined,
});
/** An ID that is in no request, for a field that only chooses something */
const unsentId = (field: IField) =>
  SERVICES[field.app].typed?.(field).id ?? (isNumber(field) ? NUMBER.id : 'typed-1');
const table = (list: IField[]) => list.map((field) => [nameOf(field), field] as const);

// every app that there is or that a list names, also one that there is no more: its tests fail
const everyApp = new Set([
  ...readdirSync(APPS).filter((app) => existsSync(join(APPS, app, 'index.ts'))),
  ...[incomplete, open, firstPage, ...complete].flatMap((group) => Object.keys(group)),
  ...Object.keys(notSent).map((name) => name.split('/')[0]),
]);
// most of the time goes into the fields of the lists that are not complete and take a typed ID
const mine = appsOfThisFile(
  Object.fromEntries(
    [...everyApp].map((app) => [
      app,
      1 + (app in open ? 0 : 5 * Object.keys(incomplete[app] ?? {}).length),
    ])
  )
);
const apps = [...everyApp].filter((app) => mine.has(app)).sort();
const cut = Object.keys(incomplete).filter((app) => mine.has(app));
const done = cut.filter((app) => !(app in open));
const fields = new Map(apps.map((app) => [app, fieldsOf(app)]));
const typedFields = done.flatMap((app) => fields.get(app)!.filter(limitOf));

/** The entries of a page that a service with far more entries than any limit gives */
const page = (first: number, count: number) =>
  Array.from({ length: count }, (_value, index) => {
    const id = first + index + 1;
    // "list" is the type of an email to a segment
    return { id, orderId: `${id}`, name: `n${id}`, emailType: 'list', fields: {}, fieldData: {} };
  });
const TOTAL = 100000;

interface IService {
  /** the answer to a request for a page of a list; "number" counts the pages, for a service that gets it in the body */
  page: (url: URL, number: number, method?: string) => unknown;
  headers?: (number: number) => Record<string, string>;
  /** the answer to the requests of an action or a trigger; not given for a service that needs no special one */
  answer?: (url: URL, method?: string) => unknown;
  /** the IDs in fields for a text are whole numbers, too */
  numbers?: boolean;
  /** values of fields, for an update that needs something to change; also by the name of the action */
  opts?: Record<string, unknown> | ((action: string) => Record<string, unknown>);
  /** the same for a run with an empty value */
  emptyOpts?: Record<string, unknown>;
  /** values of dynamic options (from get_dependent_options) not present in item.options */
  extraOpts?: Record<string, unknown>;
  /** an ID of a form of its own, with the form that it has in a request */
  typed?: (field: IField) => { id: string; sent: RegExp; raw?: string };
  /** the requests that only read, for a service that gets them as POST requests */
  reads?: RegExp;
}

/** A record with everything that the actions of Odoo look at */
const ODOO_RECORD = {
  id: 5,
  name: 'n',
  state: 'draft',
  type: 'consu',
  picking_ids: [],
  product_id: [Number(NUMBER.id), 'p'],
  quantity: 1,
  picked: false,
};
const ODOO_FIELDS = Object.fromEntries(
  [
    ...Object.keys(ODOO_RECORD),
    ...['active', 'is_company', 'parent_id', 'partner_id', 'user_id', 'team_id', 'stage_id'],
    ...['priority', 'probability', 'date_deadline', 'tag_ids', 'category_id'],
    ...['street', 'street2', 'city', 'zip', 'country_id', 'state_id'],
    ...['campaign_id', 'medium_id', 'source_id', 'referred'],
  ].map((name) => [
    name,
    name === 'product_id' ? { type: 'many2one', relation: 'product.product' } : { type: 'char' },
  ])
);

const CONTENTFUL_LOCALES = { items: [{ code: 'en-US', default: true }], total: 1 };

/** What the actions of YouTube look at in the answers for channels, videos, a search and a report */
const YOUTUBE_ANSWER = {
  items: [
    {
      id: '1',
      snippet: { categoryId: '1', resourceId: { videoId: 'v1' } },
      contentDetails: { relatedPlaylists: { uploads: 'u1' } },
    },
  ],
  columnHeaders: [],
  rows: [],
};

/** A page of the files of Google Drive, which has an address for the next one */
const driveFiles = (mimeType: string) => (url: URL) => {
  const first = Number(url.searchParams.get('pageToken') ?? 0);
  const size = Number(url.searchParams.get('pageSize'));

  return {
    files: page(first, size).map(({ id, name }) => ({ id: `f${id}`, name, mimeType })),
    nextPageToken: `${first + size}`,
  };
};

const SERVICES: Record<string, IService> = {
  'active-campaign': {
    page: ({ pathname, searchParams }) => ({
      [pathname.split('/').pop()!]: page(
        Number(searchParams.get('offset')),
        Number(searchParams.get('limit'))
      ),
      meta: { total: `${TOTAL}` },
    }),
    // the tags of a contact are read after all tags
    answer: () => ({ id: '1', data: [], total: 0, tags: [] }),
    numbers: true,
  },
  'active-directory': {
    page: ({ pathname }, number) => ({
      value: page(number * 100, 100).map((item) => ({ ...item, displayName: item.name })),
      '@odata.nextLink': `https://graph.microsoft.com${pathname}?$skiptoken=t${number + 1}`,
    }),
    answer: () => ({ id: '1', value: [{ id: '1' }] }),
    opts: { displayName: 'n' },
  },
  airtable: {
    page: ({ pathname }, number) =>
      pathname === '/v0/meta/bases'
        ? {
            bases: page(number * 1000, 1000).map(({ id, name }) => ({ id: `app${id}`, name })),
            offset: `o${number + 1}`,
          }
        : pathname.startsWith('/v0/meta/')
          ? { tables: [{ id: '7', name: 't', fields: [], primaryFieldId: 'f1' }] }
          : {
              records: page(number * 100, 100).map(({ id, name }) => ({
                id: `rec${id}`,
                fields: { f1: name },
              })),
              // the service stops at the number of records that it is asked for; the first answer has the table
              ...(number < 10 && { offset: `o${number + 1}` }),
            },
    // the answer to a deletion has the ID of the record, as the address has it
    answer: ({ pathname }) => ({
      id: pathname.split('/').pop(),
      deleted: true,
      fields: {},
      tables: [],
      records: [],
    }),
  },
  asana: {
    page: (_url, number) => ({
      data: page(number * 100, 100).map(({ id, name }) => ({ gid: `${id}`, name })),
      next_page: { offset: `o${number + 1}` },
    }),
    answer: () => ({ data: { gid: '1' } }),
  },
  attio: {
    page: (url) => {
      if (/^\/v2\/lists\/[^/]+$/.test(url.pathname)) {
        return { data: { parent_object: ['people'] } };
      }
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const size = Number(url.searchParams.get('limit') ?? 50);

      return {
        data: page(offset, size).map((item) => ({
          id: { workspace_id: 'w1', list_id: `l${item.id}`, object_id: `o${item.id}` },
          api_slug: `s${item.id}`,
          name: item.name,
          singular_noun: item.name,
          plural_noun: `${item.name}s`,
          created_at: '2026-01-01T00:00:00Z',
          parent_object: ['people'],
          values: {
            record_id: [{ value: `r${item.id}` }],
            name: [{ value: item.name }],
          },
        })),
      };
    },
    answer: ({ pathname }) => {
      if (pathname.endsWith('/attributes')) {
        return { data: [] };
      }
      if (/^\/v2\/lists\/[^/]+$/.test(pathname)) {
        return { data: { parent_object: ['people'] } };
      }
      if (pathname === '/v2/webhooks') {
        return { data: { id: { webhook_id: 'w1' } } };
      }
      if (pathname.endsWith('/query')) {
        return {
          data: [
            {
              id: {
                workspace_id: 'w1',
                list_id: 'l1',
                entry_id: 'e1',
                object_id: 'o1',
                record_id: 'r1',
              },
              parent_object: 'people',
              parent_record_id: 'r1',
              created_at: '2026-01-01T00:00:00Z',
              entry_values: { created_by: [{ created_by_actor: { type: 'user', id: 'u1' } }] },
              values: { created_by: [{ created_by_actor: { type: 'user', id: 'u1' } }] },
            },
          ],
        };
      }
      return {
        data: {
          id: {
            workspace_id: 'w1',
            list_id: 'l1',
            entry_id: 'e1',
            object_id: 'o1',
            record_id: 'r1',
          },
          parent_object: 'people',
          parent_record_id: 'r1',
          created_at: '2026-01-01T00:00:00Z',
          entry_values: {},
          values: {},
        },
      };
    },
    extraOpts: { attributes: { name: 'n' } },
  },
  'azure-devops': {
    page: ({ pathname, searchParams }, _number, method?: string) => {
      if (method === 'OPTIONS') {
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
        return {
          count: 5,
          value: [
            place(
              'e81700f7-3be2-46de-8624-2eb35882fcaa',
              'Location',
              'ResourceAreas',
              '_apis/{resource}'
            ),
            place(
              '603fe2ac-9723-48b9-88ad-09305aa6c6e1',
              'core',
              'projects',
              '_apis/{area}/{resource}/{projectId}'
            ),
            place(
              '1a9c53f7-f243-4447-b110-35ef023636e4',
              'wit',
              'wiql',
              '{project}/{team}/_apis/{area}/{resource}'
            ),
            place(
              '62d3d110-0047-428c-ad3c-4fe872c91c74',
              'wit',
              'workItems',
              '{project}/_apis/{area}/{resource}/${type}'
            ),
            place(
              '72c7ddf8-2cdc-4f60-90cd-ab71c14a399b',
              'wit',
              'workItems',
              '{project}/_apis/{area}/{resource}/{id}'
            ),
          ],
        };
      }
      if (pathname.endsWith('/ResourceAreas')) {
        return { count: 0, value: [] };
      }
      const top = Number(searchParams.get('$top') ?? 200);
      return {
        count: top,
        value: page(0, top).map((item) => ({
          id: `p${item.id}`,
          name: item.name,
          state: 'wellFormed',
          visibility: 'private',
        })),
      };
    },
    answer: ({ pathname }, method) => {
      if (method === 'OPTIONS') {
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
        return {
          count: 5,
          value: [
            place(
              'e81700f7-3be2-46de-8624-2eb35882fcaa',
              'Location',
              'ResourceAreas',
              '_apis/{resource}'
            ),
            place(
              '603fe2ac-9723-48b9-88ad-09305aa6c6e1',
              'core',
              'projects',
              '_apis/{area}/{resource}/{projectId}'
            ),
            place(
              '1a9c53f7-f243-4447-b110-35ef023636e4',
              'wit',
              'wiql',
              '{project}/{team}/_apis/{area}/{resource}'
            ),
            place(
              '62d3d110-0047-428c-ad3c-4fe872c91c74',
              'wit',
              'workItems',
              '{project}/_apis/{area}/{resource}/${type}'
            ),
            place(
              '72c7ddf8-2cdc-4f60-90cd-ab71c14a399b',
              'wit',
              'workItems',
              '{project}/_apis/{area}/{resource}/{id}'
            ),
          ],
        };
      }
      if (pathname.endsWith('/ResourceAreas')) {
        return { count: 0, value: [] };
      }
      if (pathname.endsWith('/wiql')) {
        return { workItems: [{ id: 1 }] };
      }
      return { id: '1', fields: { 'System.Title': 't' }, count: 1, value: [{ id: 1, fields: {} }] };
    },
    reads: /\/_apis\/wit\/wiql\b/,
  },
  baserow: {
    page: ({ searchParams }) => {
      const size = Number(searchParams.get('size'));

      return { count: TOTAL, results: page((Number(searchParams.get('page')) - 1) * size, size) };
    },
  },
  bigml: {
    page: ({ pathname, searchParams }) => {
      const offset = Number(searchParams.get('offset') ?? 0);
      const limit = Number(searchParams.get('limit') ?? 100);
      const kind = pathname.split('/').pop()!;
      const objects = page(offset, limit).map((item) => ({
        resource: `${kind}/${item.id}`,
        name: item.name,
        description: '',
        creator: 'u1',
      }));
      return {
        objects,
        meta: {
          offset,
          limit,
          total_count: TOTAL,
          next:
            offset + limit < TOTAL
              ? `/andromeda/${kind}?offset=${offset + limit}&limit=${limit}`
              : undefined,
        },
      };
    },
    answer: () => ({ resource: 'res/1', code: 201 }),
    // the kind of the resource is a part of its ID
    typed: ({ path: [name] }) => nameId(`${name}/typed-1`),
  },
  brevo: {
    page: ({ pathname, searchParams }) => {
      const limit = Number(searchParams.get('limit') ?? 1000);
      const kind = /\/contacts\/(lists|folders)$/.exec(pathname)?.[1];
      if (kind) {
        return { [kind]: page(Number(searchParams.get('offset')), limit), count: 5000 };
      }
      if (pathname.endsWith('/contacts')) {
        return { contacts: page(0, limit).map((item) => ({ ...item, attributes: {} })) };
      }
      return {
        items: page(0, limit).map((item) => ({
          id: `b${item.id}`,
          attributes: { name: item.name, deal_name: item.name, amount: 1 },
        })),
      };
    },
    answer: () => ({ id: '1', items: [{ id: '1', attributes: {} }], count: 1 }),
    opts: { emails: ['u@example.com'] },
  },
  'business-central': {
    page: ({ searchParams }) => ({
      value: page(Number(searchParams.get('$skip')), Number(searchParams.get('$top'))).map(
        ({ id }) => ({ name: `o${id}`, kind: 'EntitySet', url: `o${id}` })
      ),
    }),
    answer: () => ({ value: [{ id: '1', systemModifiedAt: '2026-01-01T00:00:00Z' }] }),
    // an object can be in a company, so that it is a path
    typed: () => ({
      id: 'companies(d?1#x)/customers',
      sent: /\/companies\(d%3F1%23x\)\/customers/,
      raw: 'd?1',
    }),
  },
  calendly: {
    page: ({ pathname, searchParams }) => {
      if (pathname === '/users/me') {
        return {
          resource: {
            uri: 'https://api.calendly.com/users/1',
            current_organization: 'https://api.calendly.com/organizations/1',
          },
        };
      }
      const start = Number(searchParams.get('page_token') ?? 0);
      const size = Number(searchParams.get('count') ?? 100);
      const next = start + size;
      const collection = page(start, size).map((item) => ({
        uri: `https://api.calendly.com${pathname}/${item.id}`,
        name: item.name,
        start_time: '2026-01-01T00:00:00Z',
        event_memberships: [{ user_name: 'U', user_email: 'u@example.com' }],
        email: `u${item.id}@example.com`,
        kind: 'solo',
        member_count: 1,
      }));
      return {
        collection,
        pagination: {
          count: collection.length,
          ...(next < TOTAL ? { next_page_token: String(next) } : {}),
        },
      };
    },
    answer: () => ({
      resource: { uri: 'https://api.calendly.com/scheduled_events/1', name: 'E' },
      collection: [],
      pagination: { count: 0 },
    }),
  },
  canva: {
    page: (_url, number) => ({
      items: page(number * 100, 100).map((item) => ({
        ...item,
        id: `d${item.id}`,
        title: item.name,
      })),
      continuation: (number + 1) * 100 < TOTAL ? `c${number + 1}` : undefined,
    }),
    answer: () => ({ id: '1', reply: { id: '1' }, thread: { id: '1' }, items: [{ id: '1' }] }),
  },
  clickup: {
    page: ({ pathname, searchParams }, count) => {
      if (pathname.startsWith('/api/v3/')) {
        const entries = page(count * 100, 100).map((item) => ({ ...item, id: `c${item.id}` }));

        return { docs: entries, data: entries, next_cursor: `p${count + 1}` };
      }
      const number = Number(searchParams.get('page') ?? 0);
      const size = Number(searchParams.get('limit') ?? 100);
      const items = page(number * size, size).map((item) => ({
        ...item,
        id: `${item.id}`,
        status: 'open',
      }));

      return { tasks: items, last_page: (number + 1) * size >= TOTAL };
    },
  },
  contentful: {
    page: ({ pathname, searchParams }) => {
      if (pathname.endsWith('/locales')) {
        return CONTENTFUL_LOCALES;
      }
      const items = page(Number(searchParams.get('skip')), Number(searchParams.get('limit')));

      return {
        items: items.map(({ id, name }) => ({
          sys: { id: `i${id}` },
          name,
          fields: { title: { 'en-US': name } },
        })),
        total: TOTAL,
      };
    },
    answer: ({ pathname }) => {
      if (pathname.endsWith('/locales')) {
        return CONTENTFUL_LOCALES;
      }
      const sys = { id: '1', version: 1, createdAt: '', updatedAt: '' };
      const fields = /\/content_types(\/|$)/.test(pathname)
        ? [{ id: 'f1', name: 'n', type: 'Symbol' }]
        : { title: { 'en-US': 'n' }, file: { 'en-US': { url: 'u' } } };
      const item = { sys, name: 'n', displayField: 'title', fields };

      return { ...item, items: [item], total: 1 };
    },
    opts: { field_id: 'f1', title: 'n' },
  },
  coppercrm: {
    page: (_url, number) => page(number * 200, 200),
    headers: () => ({ 'x-pw-total': `${TOTAL}` }),
    answer: ({ pathname }) => {
      if (pathname.endsWith('/custom_field_definitions')) {
        return [];
      }
      return pathname.endsWith('/search') ? { results: [{ id: 1 }] } : { id: 1 };
    },
  },
  'facebook-pages': {
    page: ({ pathname }) =>
      /\/(accounts|posts|comments|next)$/.test(pathname)
        ? {
            data: page(0, 100).map(({ id, name }) => ({ id: `p${id}`, name, message: name })),
            paging: { cursors: { after: 'more' }, next: 'https://graph.facebook.com/next' },
          }
        : { id: '1', name: 'n', access_token: 't' },
    // the SDK takes only the fields that a page or a comment has, and uses the ID of the answer after that
    answer: ({ pathname, searchParams }) => ({
      id: pathname.split('/')[2],
      ...(searchParams.get('fields')?.includes('access_token') && { name: 'n', access_token: 't' }),
      ...(/\/(posts|comments|insights)$/.test(pathname) && { data: [{ id: '1' }] }),
    }),
    opts: (action) => ({
      limit: 10,
      ...(action === 'create_page_post' && { message: 'm', scheduled_publish_time: undefined }),
    }),
  },
  front: {
    page: ({ searchParams }) => {
      const start = Number(searchParams.get('page_token') ?? 0);
      const size = Number(searchParams.get('size') ?? 100);
      const next = start + size;
      const items = page(start, size).map((item) => ({
        ...item,
        id: `id_${item.id}`,
        email: `u${item.id}@example.com`,
        subject: `Subject ${item.id}`,
        status: 'open',
      }));

      return {
        _results: items,
        _pagination:
          next < TOTAL ? { next: `https://api2.frontapp.com/items?page_token=${next}` } : {},
      };
    },
    answer: ({ pathname }, method) => {
      if (method === 'POST' && /\/conversations\/[^/]+\/(tags|followers)$/.test(pathname)) {
        return {};
      }
      return {
        id: '1',
        data: [{ id: '1' }],
        ...(method === 'GET' && { _results: [{ id: '1' }] }),
        total: 1,
      };
    },
    opts: { description: 'd', name: 'n', status: 'open' },
  },
  firestore: {
    page: ({ pathname }) =>
      pathname.endsWith(':listCollectionIds')
        ? { collectionIds: page(0, 1000).map(({ id }) => `c${id}`) }
        : page(0, 500).map(({ id }) => ({
            document: { name: `p/documents/c/d${id}`, fields: {} },
          })),
    answer: ({ pathname }) =>
      pathname.endsWith(':runQuery')
        ? [{ document: { name: 'p/documents/c/d', fields: {} } }]
        : { name: 'p/documents/c/d', fields: {} },
    opts: { data: { a: 1 }, merge: true },
    reads: /:(runQuery|listCollectionIds) /,
    // the path of a collection has an odd number of names; the ID of a document is one name
    typed: ({ path }) =>
      path[0] === 'collection_path'
        ? { id: 'c/d?1#x/e', sent: /\/c\/d%3F1%23x(\/e|:runQuery)/, raw: 'd?1' }
        : { id: 'd?1#x', sent: /\/d%3F1%23x/, raw: 'd?1' },
  },
  'google-ads': {
    // the query names the number of the rows, and the service gives no more
    page: () => ({
      results: page(0, 1000).map(({ id, name }) => ({
        adGroup: { id, name },
        adGroupAd: { ad: { id } },
        adGroupCriterion: { criterionId: id, keyword: { text: name } },
        biddingStrategy: { id, name },
        campaign: { id, name },
        campaignBudget: { id, name },
        conversionAction: { id, name },
        userList: { id, name },
      })),
    }),
    answer: () => ({
      results: [{ campaign: { id: '1', name: 'n' } }],
      resourceName: 'customers/1/offlineUserDataJobs/2',
      mutateOperationResponses: [{ campaignResult: { resourceName: 'customers/1/campaigns/2' } }],
    }),
    opts: () => ({
      customer_id: '1234567890',
      name: 'n',
      status: 'PAUSED',
      daily_amount: 1,
      cpc_bid: 1,
      target_cpa: 1,
      keywords: [{ text: 't', match_type: 'BROAD' }],
      contacts: [{ email: 'a@example.com' }],
      email: 'a@example.com',
      order_id: 'o1',
      adjusted_value: 1,
    }),
    numbers: true,
    // the ID is the end of a resource name in the body, or a part of it before "~", or stands in a query
    typed: () => ({ id: NUMBER.id, sent: new RegExp(`(?<![\\w.-])${NUMBER.id}(?![\\w.-])`) }),
    reads: /googleAds:search/,
  },
  'google-chat': {
    page: ({ pathname }) =>
      pathname.endsWith('/members')
        ? { memberships: page(0, 1000).map(({ id }) => ({ name: `spaces/A/members/${id}` })) }
        : {
            spaces: page(0, 1000).map(({ id, name }) => ({
              name: `spaces/${id}`,
              displayName: name,
            })),
          },
    opts: (action) => ({
      spaceId: 'spaces/A',
      memberId: 'spaces/A/members/1',
      text: 't',
      messageId: action === 'send_message' ? undefined : 'spaces/A/messages/1',
    }),
    typed: ({ path }) =>
      nameId(path[0] === 'memberId' ? 'spaces/A/members/typed-1' : 'spaces/typed-1'),
  },
  'google-contacts': {
    page: ({ pathname, searchParams }) => {
      const items = page(0, Number(searchParams.get('pageSize')));
      return pathname.endsWith('/contactGroups')
        ? {
            contactGroups: items.map(({ id, name }) => ({
              resourceName: `contactGroups/${id}`,
              name,
            })),
          }
        : {
            connections: items.map(({ id, name }) => ({
              resourceName: `people/${id}`,
              names: [{ displayName: name }],
            })),
          };
    },
    answer: () => ({ resourceName: 'people/1', names: [{ displayName: 'n' }] }),
    opts: () => ({
      contact_resource_name: 'people/1',
      group_resource_name: 'contactGroups/1',
      search_field: undefined,
    }),
    typed: ({ path }) =>
      nameId(path[0].includes('group') ? 'contactGroups/typed-1' : 'people/typed-1'),
  },
  'google-docs': {
    page: driveFiles('application/vnd.google-apps.document'),
    answer: () => ({
      id: '1',
      documentId: '1',
      title: 't',
      body: { content: [] },
      permissions: [],
    }),
  },
  'google-forms': {
    page: driveFiles('application/vnd.google-apps.form'),
    answer: ({ pathname }) =>
      pathname.endsWith('/responses')
        ? { responses: [] }
        : { formId: '1', responseId: '1', info: { title: 't' }, items: [] },
  },
  'google-sheets': {
    page: driveFiles('application/vnd.google-apps.spreadsheet'),
    answer: ({ pathname }) =>
      pathname.includes('/values/')
        ? { values: [['a'], ['1']] }
        : {
            id: '1',
            sheetId: 7,
            title: 't',
            // the second one is the sheet that an action has just made
            sheets: [7, 8].map((sheetId, index) => ({
              properties: {
                sheetId,
                title: `t${sheetId}`,
                index,
                gridProperties: { rowCount: 9, columnCount: 9 },
              },
            })),
            replies: [{ addSheet: { properties: { sheetId: 8, title: 'n', index: 1 } } }],
          },
    opts: (action) => ({
      ...(action === 'format_spreadsheet_rows' && { bold: true }),
      ...(action === 'add_spreadsheet_rows' && { rows: [{ a: '1' }] }),
      ...(action === 'update_spreadsheet_rows' && { rows: [{ row_index: 1, a: '1' }] }),
    }),
  },
  'google-tasks': {
    page: ({ searchParams }) => ({
      items: page(0, Number(searchParams.get('maxResults'))).map(({ id, name }) => ({
        id: `l${id}`,
        title: name,
      })),
      nextPageToken: 'more',
    }),
    answer: () => ({ id: '1', title: 't', items: [] }),
  },
  helpscout: {
    page: ({ pathname, searchParams }) => {
      const p = Number(searchParams.get('page') ?? 1);
      const size = Number(searchParams.get('size') ?? 200);
      const kind = pathname.split('/').pop()!;
      const items = page((p - 1) * size, size).map((item) => ({
        id: item.id,
        number: item.id,
        subject: item.name,
        status: 'active',
        state: 'published',
        mailboxId: 1,
        createdAt: '2026-01-01T00:00:00Z',
        preview: 'p',
        firstName: item.name,
        lastName: 'L',
        gender: 'unknown',
        age: 30,
        name: item.name,
        slug: `s${item.id}`,
        email: `u${item.id}@example.com`,
        type: 'customer',
        body: 'b',
        createdBy: { first: 'F', last: 'L', email: 'u@example.com' },
      }));
      return {
        _embedded: { [kind]: items },
        page: { size, total_elements: TOTAL, total_pages: Math.ceil(TOTAL / size), number: p },
      };
    },
    answer: () => ({
      id: 1,
      tags: [{ tag: 'existing' }],
      _embedded: {
        conversations: [{ id: 1 }],
        customers: [{ id: 1 }],
        mailboxes: [{ id: 1 }],
        threads: [{ id: 1 }],
        savedReplies: [{ id: 1 }],
        users: [{ id: 1 }],
      },
      page: { size: 1, total_elements: 1, total_pages: 1, number: 1 },
    }),
    numbers: true,
    opts: { customerEmail: 'u@example.com', subject: 's', firstName: 'f' },
  },
  mautic: {
    page: ({ searchParams }) => {
      const items = page(Number(searchParams.get('start')), Number(searchParams.get('limit')));
      const byId = Object.fromEntries(items.map((item) => [item.id, item]));
      const names = ['contacts', 'companies', 'campaigns', 'emails', 'lists'];

      return { total: TOTAL, ...Object.fromEntries(names.map((name) => [name, byId])) };
    },
  },
  nocodb: {
    page: ({ searchParams }) => ({ records: page(0, Number(searchParams.get('limit'))) }),
    answer: () => ({ id: '1', fields: {} }),
    opts: { file: { name: 'a.txt', mime_type: 'text/plain', content: 'YQ==' } },
  },
  notion: {
    // the discussions are read from the comments of each page
    page: (url, number) => ({
      results: page(number * 100, url.pathname.endsWith('/comments') ? 50 : 100).map((item) => ({
        id: `p${item.id}`,
        discussion_id: `d${item.id}`,
        object: 'page',
        created_time: '2026-01-01T00:00:00Z',
        last_edited_time: '2026-01-01T00:00:00Z',
        properties: {},
        rich_text: [],
      })),
      has_more: true,
      next_cursor: `c${number + 1}`,
    }),
    answer: () => ({ id: '1', properties: {}, results: [] }),
    opts: { properties: {} },
    reads: /\/search |\/query /,
  },
  hubspot: {
    page: (_url, number) => ({
      hasMore: true,
      offset: number + 1,
      lists: page(number * 100, 100).map(({ id, name }) => ({ listId: `${id}`, name })),
    }),
    answer: () => ({ list: { objectTypeId: '0-1' }, results: [], total: 0 }),
  },
  patreon: {
    page: (_url, number) => ({
      data: page(number * 100, 100).map(({ id }) => ({ id: `${id}`, attributes: {} })),
      meta: { pagination: { total: TOTAL, cursors: { next: `c${number + 1}` } } },
    }),
    answer: ({ pathname }) =>
      /\/(posts|members)$/.test(pathname)
        ? { data: [], meta: { pagination: { total: 0, cursors: { next: null } } } }
        : { data: { id: '1', attributes: {} } },
  },
  odoo: {
    page: ({ pathname }, number) =>
      pathname.endsWith('/fields_get') ? ODOO_FIELDS : page(number * 500, 500),
    answer: ({ pathname }) => {
      if (pathname.endsWith('/fields_get')) {
        return ODOO_FIELDS;
      }

      return /\/(search_read|read)$/.test(pathname)
        ? [ODOO_RECORD]
        : pathname.endsWith('/create')
          ? [ODOO_RECORD.id]
          : true;
    },
    opts: { name: 'n' },
    reads: /\/(search_read|read|fields_get|default_get) /,
  },
  quickbooks: {
    page: ({ searchParams }) => {
      const query = searchParams.get('query') ?? '';
      const entity = query.match(/from\s+(\w+)/i)?.[1] ?? 'Account';
      const start = Number(query.match(/startposition\s+(\d+)/i)?.[1] ?? 1) - 1;
      const max = Number(query.match(/maxresults\s+(\d+)/i)?.[1] ?? 100);
      const rows = page(start, max).map((item) => ({
        Id: String(item.id),
        Name: item.name,
        DisplayName: item.name,
        DocNumber: String(item.id),
        TotalAmt: 10,
        TxnDate: '2026-01-01',
        CustomerRef: { value: '1', name: 'C' },
        VendorRef: { value: '1', name: 'V' },
        AccountType: 'Expense',
        Type: 'Service',
        Active: true,
      }));
      return { QueryResponse: { [entity]: rows, maxResults: rows.length } };
    },
    answer: () => {
      const record = { Id: '1', SyncToken: '0', CustomerRef: { value: '1' }, Line: [] };
      const entities = [
        'Account',
        'Bill',
        'CreditMemo',
        'Customer',
        'Deposit',
        'Estimate',
        'Invoice',
        'Item',
        'JournalEntry',
        'Payment',
        'Purchase',
        'PurchaseOrder',
        'RefundReceipt',
        'SalesReceipt',
        'Vendor',
      ];
      return Object.fromEntries(entities.map((name) => [name, record]));
    },
    extraOpts: { line_items: [{ amount: 1, account_id: '1', item_id: '1' }] },
  },
  sendgrid: {
    page: ({ pathname }, number) =>
      pathname === '/v3/templates'
        ? {
            result: page(number * 200, 200).map(({ id, name }) => ({
              id: `d-${id}`,
              name,
              versions: [],
            })),
            _metadata: { next: `https://api.sendgrid.com/v3/templates?page_token=t${number + 1}` },
          }
        : pathname.endsWith('/recipients')
          ? {
              recipients: page(0, 1000).map(({ id }) => ({
                id: `c${id}`,
                email: `${id}@a.example`,
              })),
            }
          : page(0, 500).map(({ id }) => ({ email: `${id}@a.example`, created: 1, reason: 'r' })),
    answer: ({ pathname }) =>
      pathname.startsWith('/v3/templates')
        ? { id: 'd-1', versions: [] }
        : [{ email: 'a@a.example', created: 1, reason: 'r' }],
    opts: (action) => (action === 'delete_blocks' ? { deleteAll: false } : {}),
    // the action needs the addresses or this one
    emptyOpts: { deleteAll: true },
  },
  sentry: {
    page: (_url, number) =>
      page(number * 100, 100).map((item) => ({
        ...item,
        id: `${item.id}`,
        slug: `s${item.id}`,
      })),
    headers: (number) => ({
      link: `<https://sentry.io/next>; rel="next"; results="true"; cursor="c${number + 1}"`,
    }),
    answer: ({ pathname }) =>
      pathname.endsWith('/events/') || pathname.endsWith('/issues/') ? [{ id: '1' }] : { id: '1' },
    opts: { hasSeen: true },
  },
  shopify: {
    page: () => ({
      data: {
        fulfillmentOrder: {
          lineItems: {
            edges: page(0, 100).map(({ id, name }) => ({
              node: {
                id: `gid://shopify/FulfillmentOrderLineItem/${id}`,
                remainingQuantity: 1,
                totalQuantity: 1,
                lineItem: { title: name },
              },
            })),
          },
        },
      },
    }),
    answer: () => ({
      data: {
        fulfillmentCreateV2: { fulfillment: { id: 'gid://shopify/Fulfillment/1' }, userErrors: [] },
      },
    }),
    // a resource name in the body ends with the ID
    typed: () => ({ id: TEXT.id, sent: /FulfillmentOrderLineItem\/typed\/1\?x#y"/, raw: TEXT.raw }),
  },
  'survey-monkey': {
    page: ({ searchParams }) => {
      const number = Number(searchParams.get('page') ?? 1);
      const size = Number(searchParams.get('per_page') ?? 50);

      return { data: page((number - 1) * size, size), total: TOTAL, page: number, per_page: size };
    },
  },
  todoist: {
    page: (_url, number) => ({
      results: page(number * 100, 100).map((item) => ({
        ...item,
        id: `t${item.id}`,
        content: item.name,
      })),
      next_cursor: (number + 1) * 100 < TOTAL ? `c${number + 1}` : undefined,
    }),
    answer: () => ({ id: '1', results: [{ id: '1' }], items: [{ id: '1' }] }),
  },
  webflow: {
    page: ({ searchParams }) => {
      const items = page(Number(searchParams.get('offset')), Number(searchParams.get('limit')));

      return { items, orders: items, pagination: { total: TOTAL } };
    },
  },
  youtube: {
    page: ({ pathname, searchParams }) => {
      if (
        searchParams.getAll('part').includes('contentDetails') &&
        pathname.endsWith('/channels')
      ) {
        return YOUTUBE_ANSWER;
      }
      const first = Number(searchParams.get('pageToken') ?? 0);
      const size = Number(searchParams.get('maxResults'));

      return {
        items: page(first, size).map(({ id, name }) => ({
          id: `y${id}`,
          snippet: { title: name, resourceId: { videoId: `v${id}`, channelId: `s${id}` } },
        })),
        nextPageToken: `${first + size}`,
      };
    },
    answer: () => YOUTUBE_ANSWER,
    opts: { title: 'n' },
    // a trigger needs the channel or its address
    emptyOpts: { channel_url: `https://www.youtube.com/channel/UC${'x'.repeat(22)}` },
  },
  zohocrm: {
    page: (_url, number) => ({
      data: page(number * 200, 200).map((item) => ({
        ...item,
        id: `z${item.id}`,
        Last_Name: item.name,
      })),
      info: { more_records: (number + 1) * 200 < TOTAL, next_page_token: `p${number + 1}` },
    }),
    answer: () => ({
      data: [{ id: '1', status: 'success', details: { id: '1' } }],
      info: { count: 1 },
      success_count: '1',
      locked_count: '0',
    }),
  },
  zendesk: {
    page: ({ searchParams }) => {
      const p = Number(searchParams.get('page') ?? 1);
      const size = Number(searchParams.get('per_page') ?? 100);
      const items = page((p - 1) * size, size).map((item) => ({
        key: `obj_${item.id}`,
        title: item.name,
      }));
      return {
        custom_objects: items,
        next_page:
          p * size < TOTAL
            ? `https://example.zendesk.com/api/v2/custom_objects?page=${p + 1}`
            : null,
      };
    },
    answer: () => ({ custom_object_records: [{ id: '1', name: 'n', custom_object_fields: {} }] }),
  },
};
const urlOf = (path: string) => new URL(path, 'http://localhost');

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

/** What is given for one action; it can be a field that appears only after another choice */
const givenFor = ({ app, item }: IField) => {
  const given = SERVICES[app].opts;

  return typeof given === 'function' ? given(item.action) : {};
};
/** The requests of an action, or of a trigger that is started and asked for an example, with this value of a field */
const run = (field: IField, text: string) =>
  // a field for a number gets a number
  runWith(field, hasNumber(field) && /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : text);
/** The same with an empty value; a field for a number cannot have an empty text */
const runEmpty = (field: IField) => runWith(field, hasNumber(field) ? null : '', true);
/** Whether a field is a list, which can have its choices for the whole value, too */
const isList = ({ several, option }: IField) => several || option.type?.type === 'list';
/** What the action, trigger or lookup of a field gets, with this value of the field */
const contextOf = (field: IField, id: unknown, empty: boolean | 'text' = false) => {
  const { app, item, path } = field;
  const more = Object.entries(SERVICES[app].opts ?? {}).filter(([name]) => name in item.options);
  const opts = {
    ...inventedOptions(item.options, true),
    ...SERVICES[app].extraOpts,
    ...Object.fromEntries(more),
    ...givenFor(field),
    ...(empty && SERVICES[app].emptyOpts),
  };
  const last = path[path.length - 1];
  // a field of a list of hashes is in its first entry, which an optional list does not have yet
  const [first, ...rest] = path;
  if (rest.length && !opts[first]) {
    opts[first] = inventedOptions({ [first]: item.options[first] })[first];
  }
  const parent = path
    .slice(0, -1)
    .map((name) => (value: any) => (Array.isArray(value[name]) ? value[name][0] : value[name]))
    .reduce((value, next) => next(value), opts);
  const list = empty ? [] : [hasNumber(field) ? 1 : '1', id];
  parent[last] = isList(field) && empty !== 'text' ? list : id;

  return { conn_opts: inventedConnection, opts };
};
const runWith = async (field: IField, id: unknown, empty: boolean | 'text' = false) => {
  const { app, item } = field;
  const context = contextOf(field, id, empty);
  const { opts } = context;
  let answered = false;
  // a trigger that sends no request at all ends, too
  let asked = 0;
  const stop = () => answered || ++asked > 20;
  const answer = (method: string, url: string) => {
    answered = true;
    return SERVICES[app].answer?.(urlOf(url), method) ?? { id: '1', data: [{ id: '1' }], total: 1 };
  };
  const calls = [
    item.api_function && (() => item.api_function(opts, {}, context)),
    item.webhook_register && (() => item.webhook_register(context, 'https://example.com/hook')),
    // a trigger that asks the service itself ends after its first answer
    item.event_function && (() => item.event_function(context, () => undefined, stop)),
    item.get_example_event_data && (() => item.get_example_event_data(context)),
  ].filter(Boolean);
  const results = [];
  for (const call of calls) {
    answered = false;
    asked = 0;
    const { error, reads, writes } = await service.run({ answer }, call);
    results.push({
      error,
      writes: writes.filter((request) => !SERVICES[app].reads?.test(request)),
      requests: [...reads, ...writes],
    });
  }

  return results;
};

/** The pages of a list with more entries than a list of choices takes */
const longList = (app: string) => {
  const { page: pageOf, headers: headersOf } = SERVICES[app];
  // the service sends what is in here when it has the answer
  const headers: Record<string, string> = {};
  let count = 0;

  return {
    headers,
    answer: (method: string, url: string) => {
      const number = url.endsWith('/fields_get') ? count : count++;
      Object.assign(headers, headersOf?.(number));
      return pageOf(urlOf(url), number, method);
    },
  };
};

describe('A required field with a list of choices that is not complete', () => {
  eachOf(it, done)('takes a typed ID in %s', (app) => {
    const closed = fields.get(app)!.filter((field) => limitOf(field) && !field.typed);
    expect(closed.map(nameOf)).toEqual([]);
    expect(fields.get(app)!.some(limitOf)).toBe(true);
  });

  eachOf(
    it,
    Object.keys(open).filter((app) => mine.has(app))
  )('is in the list of the open ones in %s', (app) => {
    const closed = fields.get(app)!.filter((field) => limitOf(field) && !field.typed);
    expect(closed.map(entryOf).sort()).toEqual(open[app]);
  });

  eachOf(it, cut)('has a function of %s that the list knows, and something to call', (app) => {
    const used = fields.get(app)!.filter(limitOf);
    const getters = new Set(used.map(({ getter }) => getter));
    expect(Object.keys(incomplete[app]).filter((getter) => !getters.has(getter))).toEqual([]);
    const idle = used.filter(
      ({ item }) => !item.api_function && !item.webhook_register && !item.event_function
    );
    expect(idle.map(nameOf)).toEqual([]);
  });

  eachOf(it, table(typedFields))(
    'gives in %s as many entries of a longer list as its description says',
    async (_name, field) => {
      const { limit, says } = optionalLimitOf(field)!;
      expect(says).toContain(` ${limit} `);
      expect(says).toMatch(/; for another one, type its (ID|short name)/);
      expect(field.option.desc).toContain(`. ${says}`);
      const context = {
        conn_opts: inventedConnection,
        opts: { ...inventedOptions(field.item.options), ...givenFor(field) },
      };
      const { result, error } = await service.run(longList(field.app), () => field.get(context));
      expect(error).toBeUndefined();
      expect(result).toHaveLength(limit);
      expect(new Set(result.map(({ value }: any) => value)).size).toBe(limit);
    }
  );

  eachOf(it, done)('says the number of entries in every language in %s', (app) => {
    const encode = (name: string) => Buffer.from(name).toString('base64url');
    const { name } = require(`../apps/${app}`).default('en');
    const directory = join(CATALOGUES, `data-provider.${encode(name)}`);
    for (const locale of LOCALES) {
      const catalogue = JSON.parse(readFileSync(join(directory, `${locale}.json`), 'utf8'));
      const { messages } = catalogue.locales[locale];
      for (const field of typedFields.filter((entry) => entry.app === app)) {
        const action = encode(field.item.action);
        const option = field.path.map(encode).join('.field.');
        const key = `app.${encode(name)}.action.${action}.option.${option}.desc`;
        expect([locale, key, messages[key]?.source]).toEqual([locale, key, field.option.desc]);
        const numbers = messages[key].message.replace(/(\d)[\s.,](?=\d{3})/g, '$1');
        expect(numbers).toContain(`${optionalLimitOf(field)!.limit}`);
        // the ID that is typed, and in the warning the one that can be wrong
        const ids = field.option.desc.includes('. Check it: ') ? 2 : 1;
        expect(messages[key].message.split('ID').length - 1).toBeGreaterThanOrEqual(ids);
      }
    }
  });
});

describe('A required field that takes only an entry of its list', () => {
  const listed = (app: string) =>
    [firstPage, ...complete]
      .flatMap((group) => group[app] ?? [])
      .concat(Object.keys(incomplete[app] ?? {}));

  eachOf(it, apps)('has a function of %s whose length somebody looked at', (app) => {
    const closed = fields.get(app)!.filter(({ typed }) => !typed);
    const names = new Set(closed.map(({ getter }) => getter));
    const typed = new Set(typedFields.map(({ getter }) => getter));
    expect([...names].filter((name) => !listed(app).includes(name))).toEqual([]);
    expect(listed(app).filter((name) => !names.has(name) && !typed.has(name))).toEqual([]);
  });

  it('is not one that the client for pages cuts', async () => {
    // only these apps have such a client; it is replaced here, so that no list is read with it
    const uses = (app: string) =>
      readdirSync(join(APPS, app), { recursive: true, encoding: 'utf8' }).some(
        (file) =>
          file.endsWith('.ts') &&
          /\bQoreApiClient\b/.test(readFileSync(join(APPS, app, file), 'utf8'))
      );
    const paged: string[] = [];
    const fetch = jest.spyOn(QoreApiClient.prototype, 'fetchPaginated').mockResolvedValue([]);
    try {
      for (const field of apps.filter(uses).flatMap((app) => fields.get(app)!)) {
        fetch.mockClear();
        const context = {
          conn_opts: inventedConnection,
          opts: inventedOptions(field.item.options, true),
        };
        await service.run({}, () => field.get(context));
        const { app, getter, typed } = field;
        const allowed = [firstPage, known.one_answer as typeof firstPage].some((group) =>
          group[app]?.includes(getter)
        );
        if (fetch.mock.calls.length && !typed && !limitOf(field) && !allowed) {
          paged.push(nameOf(field));
        }
      }
    } finally {
      fetch.mockRestore();
    }
    expect(paged).toEqual([]);
  }, 120000);
});

describe('A typed ID', () => {
  const sent = typedFields.filter((field) => !(nameOf(field) in notSent));

  eachOf(it, table(sent))(
    'of %s is one name in the address, or a value in the body, and the text warns of a wrong one',
    async (_name, field) => {
      const typed = typedOf(field);
      const calls = await run(field, typed.id);
      expect(calls.map(({ error }) => error)).toEqual(calls.map(() => undefined));
      const requests = calls.flatMap((call) => call.requests);
      expect(requests.some((request) => typed.sent.test(request))).toBe(true);
      // it is in no address as it is
      const addresses = requests.map((request) => request.split(' ')[1]);
      expect(addresses.filter((address) => typed.raw && address.includes(typed.raw))).toEqual([]);
      const changes =
        Boolean(field.item.api_function) &&
        calls.some(({ writes }) => writes.some((request) => typed.sent.test(request)));
      expect(/\. Check it: a wrong ID can hit another [a-z ]+\.?$/.test(field.option.desc)).toBe(
        changes
      );
    }
  );

  eachOf(
    it,
    sent.flatMap((field) =>
      (isNumber(field) ? NO_NUMBERS : NO_TEXTS).map((id) => [nameOf(field), id, field] as const)
    )
  )('of %s that is no ID is refused before any request: "%s"', async (_name, id, field) => {
    const typed = typedOf(field);
    // an example that a trigger makes without a request is no matter here
    const sends = (await run(field, typed.id)).map(({ requests }) => requests.length > 0);
    expect(sends).toContain(true);
    const calls = await run(field, id);
    expect(calls.flatMap(({ requests }) => requests)).toEqual([]);
    for (const { error } of calls.filter((_call, index) => sends[index])) {
      expect(error?.message).toMatch(
        /needs an ID|needs a resource name|must be the ID|is required|missing|given without a value/i
      );
      expect(error?.message).toContain(field.path[field.path.length - 1]);
    }
  });

  it('is in no request of the fields in the list, which has only such fields', async () => {
    const others = typedFields.filter((field) => nameOf(field) in notSent);
    expect(others.map(nameOf).sort()).toEqual(
      Object.keys(notSent)
        .filter((name) => mine.has(name.split('/')[0]))
        .sort()
    );
    for (const field of others) {
      const id = unsentId(field);
      for (const { error, requests } of await run(field, id)) {
        expect(error).toBeUndefined();
        expect(requests).not.toEqual([]);
        expect(requests.filter((request) => request.includes(id))).toEqual([]);
      }
    }
  });
});

/** Optional fields with a cut list covered by these commits */
const OPTIONAL_DONE = [
  'active-campaign',
  'active-directory',
  'asana',
  'attio',
  'azure-devops',
  'brevo',
  'clickup',
  'contentful',
  'coppercrm',
  'front',
  'google-ads',
  'google-chat',
  'google-contacts',
  'google-sheets',
  'helpscout',
  'odoo',
  'patreon',
  'quickbooks',
  'sendgrid',
  'sentry',
  'todoist',
  'youtube',
  'zohocrm',
].filter((app) => {
  if (!everyApp.has(app)) {
    throw new Error(`there is no app ${app}`);
  }
  return mine.has(app);
});
/** Cut-list getters used only on optional fields (not in typed-ids.json's required-field incomplete map) */
const OPTIONAL_EXTRA: Record<string, Record<string, IIncomplete>> = {
  brevo: {
    getBrevoContactAllowedValues: {
      limit: 1000,
      says: 'The list of choices has at most the first 1000 contacts; for another one, type its ID',
    },
  },
  contentful: {
    getContentfulEnvironmentAllowedValues: {
      limit: 1000,
      says: 'The list of choices has at most the first 1000 environments; for another one, type its ID',
    },
  },
  coppercrm: {
    getCopperCrmUserAllowedValues: {
      limit: 600,
      says: 'The list of choices has at most the first 600 users; for another one, type its ID',
    },
  },
  front: {
    getFrontInboxAllowedValues: {
      limit: 500,
      says: 'The list of choices has at most the first 500 inboxes; for another one, type its ID',
    },
  },
  helpscout: {
    getHelpScoutOrganizationAllowedValues: {
      limit: 500,
      says: 'The list of choices has at most the first 500 organizations; for another one, type its ID',
    },
    getHelpScoutTagAllowedValues: {
      limit: 500,
      says: 'The list of choices has at most the first 500 tags; for another one, type its ID',
    },
  },
  odoo: {
    getOdooUserIdAllowedValues: {
      limit: 1000,
      says: 'The list of choices has at most the first 1000 users; for another one, type its ID',
    },
    getOdooLocationAllowedValues: {
      limit: 1000,
      says: 'The list of choices has at most the first 1000 locations; for another one, type its ID',
    },
    getOdooLeadTagAllowedValues: {
      limit: 1000,
      says: 'The list of choices has at most the first 1000 tags; for another one, type its ID',
    },
    getOdooMarketingSourceAllowedValues: {
      limit: 1000,
      says: 'The list of choices has at most the first 1000 sources; for another one, type its ID',
    },
    getOdooPartnerCategoryAllowedValues: {
      limit: 1000,
      says: 'The list of choices has at most the first 1000 categories; for another one, type its ID',
    },
    getOdooStateIdAllowedValues: {
      limit: 1000,
      says: 'The list of choices has at most the first 1000 states; for another one, type its ID',
    },
    getOdooUtmCampaignIdAllowedValues: {
      limit: 1000,
      says: 'The list of choices has at most the first 1000 campaigns; for another one, type its ID',
    },
  },
  sendgrid: {
    getSendGridBounceAllowedValues: {
      limit: 500,
      says: 'The list of choices has at most the first 500 addresses; for another one, type its ID',
    },
  },
  todoist: {
    getTodoistSectionAllowedValues: {
      limit: 500,
      says: 'The list of choices has at most the first 500 sections; for another one, type its ID',
    },
  },
  youtube: {
    getYouTubeChannelAllowedValues: {
      limit: 1000,
      says: 'The list of choices has at most the first 1000 channels; for another one, type its ID',
    },
  },
};
const optionalLimitOf = ({ app, getter }: IField): IIncomplete | undefined =>
  incomplete[app]?.[getter] ?? OPTIONAL_EXTRA[app]?.[getter];
/** Optional fields whose value only chooses another option's list and is not sent by the action */
const OPTIONAL_NOT_SENT = new Set([
  'patreon/get_member/campaignId',
  'patreon/get_post/campaignId',
  'google-chat/delete_message/spaceId',
  'google-chat/get_member/spaceId',
  'google-chat/get_message/spaceId',
  // the action reads all contacts and leaves out the ones of other groups
  'google-contacts/search_contacts/group',
  'sentry/update_issue/projectId',
]);

/** Optional fields that intentionally refuse an empty value on develop (e.g. getGivenOption or runtime-required) */
const EMPTY_REFUSED = new Set([
  'quickbooks/create_payment/invoice_ids',
  'quickbooks/update_vendor/id',
]);

/** What an update sends for an empty value that takes the item off */
const EMPTY_SENT: Record<string, string> = {
  'coppercrm/update_company/assignee_id': '"assignee_id":null',
  'coppercrm/update_company/primary_contact_id': '"primary_contact_id":null',
  'coppercrm/update_lead/assignee_id': '"assignee_id":null',
  'coppercrm/update_opportunity/assignee_id': '"assignee_id":null',
  'coppercrm/update_opportunity/company_id': '"company_id":null',
  'coppercrm/update_opportunity/primary_contact_id': '"primary_contact_id":null',
  'coppercrm/update_person/assignee_id': '"assignee_id":null',
  'coppercrm/update_person/company_id': '"company_id":null',
  'coppercrm/update_task/assignee_id': '"assignee_id":null',
  'front/update_conversation_assignee/assigneeId': '"assignee_id":null',
  'odoo/update_partner/address_info.state_id': '"state_id":false',
  'odoo/update_partner/relationship_info.parent_id': '"parent_id":false',
  'odoo/update_partner/relationship_info.user_id': '"user_id":false',
  'sentry/update_issue/assignedTo': '"assignedTo":""',
};

/** The actions of Contentful that change something: they refuse an environment that is given without a value */
const CONTENTFUL_CHANGES = new Set([
  'activate_content_type',
  'add_field_to_content_type',
  'archive_asset',
  'archive_entry',
  'create_asset',
  'create_content_type',
  'create_entry',
  'deactivate_content_type',
  'delete_asset',
  'delete_content_type',
  'delete_entry',
  'delete_field_from_content_type',
  'publish_asset',
  'publish_entry',
  'unpublish_asset',
  'unpublish_entry',
  'update_asset',
  'update_content_type',
  'update_entry',
  'update_field_of_content_type',
]);
const refusesEmpty = ({ app, item, path }: IField) =>
  app === 'contentful' && path[0] === 'environment_id' && CONTENTFUL_CHANGES.has(item.action);

/** The optional fields with a list of choices of an app */
const optionalChoicesOf = (app: string): IField[] => {
  const found: IField[] = [];
  const walk = (item: any, options: any, path: string[]) => {
    for (const [name, option] of Object.entries<any>(options ?? {})) {
      if (!option || typeof option !== 'object') {
        continue;
      }
      const at = [...path, name];
      for (const several of [false, true]) {
        const get = several ? option.get_element_allowed_values : option.get_allowed_values;
        const typed = several
          ? option.element_allowed_values_creatable
          : option.allowed_values_creatable;
        if (get && !option.required) {
          const named = get.name && !/^get_(element_)?allowed_values$/.test(get.name);
          const getter = named ? get.name : `(${name})`;
          found.push({
            app,
            item,
            path: at,
            option,
            get,
            getter,
            several,
            typed: Boolean(typed),
          });
        }
      }
      if (option.type && typeof option.type === 'object') {
        walk(item, option.type.fields, at);
        walk(item, option.type.element_type?.fields, at);
      }
    }
  };
  for (const item of require(`../apps/${app}`).default('en').actions) {
    walk(item, item.options, []);
  }
  return found;
};

const optionalChoices = OPTIONAL_DONE.flatMap(optionalChoicesOf);
const optionalTypedFields = optionalChoices.filter((field) => Boolean(optionalLimitOf(field)));
const optionalSentFields = optionalTypedFields.filter(
  (field) => !OPTIONAL_NOT_SENT.has(nameOf(field))
);
const optionalNotSentFields = optionalTypedFields.filter((field) =>
  OPTIONAL_NOT_SENT.has(nameOf(field))
);

describe('An optional field with a list of choices that is not complete', () => {
  it('is known: each function of a field that takes only an entry of its list is in the data', () => {
    const others: Record<string, string[]>[] = [known.optional_others, known.optional_open];
    const unknown = optionalChoices.filter(
      (field) =>
        !field.typed &&
        !optionalLimitOf(field) &&
        !complete.some((functions) => functions[field.app]?.includes(field.getter))
    );
    const found = [...new Set(unknown.map(({ app, getter }) => `${app} ${getter}`))].sort();
    const listed = others
      .flatMap((functions) => Object.entries<string[]>(functions))
      .filter(([app]) => mine.has(app))
      .flatMap(([app, getters]) => getters.map((getter) => `${app} ${getter}`));
    expect(found).toEqual(listed.sort());
  });

  eachOf(it, OPTIONAL_DONE)('takes a typed ID in %s', (app) => {
    const appFields = optionalTypedFields.filter((field) => field.app === app);
    expect(appFields.length).toBeGreaterThan(0);
    expect(appFields.filter((field) => !field.typed).map(nameOf)).toEqual([]);
  });

  eachOf(it, table(optionalTypedFields))(
    'gives in %s as many entries of a longer list as its description says',
    async (_name, field) => {
      const { limit, says } = optionalLimitOf(field)!;
      expect(field.option.desc).toContain(`. ${says}`);
      const context = {
        conn_opts: inventedConnection,
        opts: { ...inventedOptions(field.item.options), ...givenFor(field) },
      };
      const { result, error } = await service.run(longList(field.app), () => field.get(context));
      expect(error).toBeUndefined();
      expect(result).toHaveLength(limit);
      expect(new Set(result.map(({ value }: any) => value)).size).toBe(limit);
    }
  );

  eachOf(it, OPTIONAL_DONE)('says the number of entries in every language in %s', (app) => {
    const encode = (name: string) => Buffer.from(name).toString('base64url');
    const { name } = require(`../apps/${app}`).default('en');
    const directory = join(CATALOGUES, `data-provider.${encode(name)}`);
    for (const locale of LOCALES) {
      const catalogue = JSON.parse(readFileSync(join(directory, `${locale}.json`), 'utf8'));
      const { messages } = catalogue.locales[locale];
      for (const field of optionalTypedFields.filter((entry) => entry.app === app)) {
        const action = encode(field.item.action);
        const option = field.path.map(encode).join('.field.');
        const key = `app.${encode(name)}.action.${action}.option.${option}.desc`;
        expect([locale, key, messages[key]?.source]).toEqual([locale, key, field.option.desc]);
        const numbers = messages[key].message.replace(/(\d)[\s.,](?=\d{3})/g, '$1');
        expect(numbers).toContain(`${optionalLimitOf(field)!.limit}`);
        const ids = field.option.desc.includes('. Check it: ') ? 2 : 1;
        expect(messages[key].message.split('ID').length - 1).toBeGreaterThanOrEqual(ids);
      }
    }
  });

  eachOf(it, table(optionalSentFields))(
    'of %s is one name in the address, or a value in the body, and the text warns of a wrong one',
    async (_name, field) => {
      const typed = typedOf(field);
      const calls = await run(field, typed.id);
      expect(calls.map(({ error }) => error)).toEqual(calls.map(() => undefined));
      const requests = calls.flatMap((call) => call.requests);
      expect(requests.some((request) => typed.sent.test(request))).toBe(true);
      const addresses = requests.map((request) => request.split(' ')[1]);
      expect(addresses.filter((address) => typed.raw && address.includes(typed.raw))).toEqual([]);
      const changes =
        Boolean(field.item.api_function) &&
        calls.some(({ writes }) => writes.some((request) => typed.sent.test(request)));
      expect(/\. Check it: a wrong ID can hit another [a-z ]+\.?$/.test(field.option.desc)).toBe(
        changes
      );
    }
  );

  eachOf(it, table(optionalNotSentFields))(
    'of %s is in no request of the action',
    async (_name, field) => {
      const id = unsentId(field);
      for (const { error, requests } of await run(field, id)) {
        expect(error).toBeUndefined();
        expect(requests).not.toEqual([]);
        expect(requests.filter((request) => request.includes(id))).toEqual([]);
      }
    }
  );

  eachOf(it, table(optionalTypedFields.filter(refusesEmpty)))(
    'of %s refuses an empty value before any request, as on develop',
    async (_name, field) => {
      for (const { error, requests } of await runEmpty(field)) {
        expect(error?.message).toContain('is given without a value');
        expect(requests).toEqual([]);
      }
    }
  );

  eachOf(it, table(optionalTypedFields.filter((field) => !refusesEmpty(field))))(
    'of %s accepts an empty value without error, as on develop',
    async (_name, field) => {
      const emptyCalls = await runEmpty(field);
      if (EMPTY_REFUSED.has(nameOf(field))) {
        expect(emptyCalls.flatMap(({ requests }) => requests)).toEqual([]);
        expect(emptyCalls.some(({ error }) => error)).toBe(true);
        return;
      }
      expect(emptyCalls.map(({ error }) => error)).toEqual(emptyCalls.map(() => undefined));
      expect(emptyCalls.flatMap(({ requests }) => requests).length).toBeGreaterThan(0);
      const sent = EMPTY_SENT[nameOf(field)];
      if (sent) {
        expect(emptyCalls.flatMap(({ requests }) => requests).join('\n')).toContain(sent);
      }
    }
  );

  eachOf(it, table([...typedFields.filter((f) => !(nameOf(f) in notSent)), ...optionalSentFields]))(
    'of %s is sent without the spaces around it',
    async (_name, field) => {
      const typed = typedOf(field);
      const calls = await runWith(field, ` ${typed.id} `);
      // a space outside of quotes is one of a query, which has no matter
      const spaced = new RegExp(`(%20|\\+|["'] )${typed.id.slice(0, 5)}`);
      // the values of the item of Webflow have the name of the option here, and are sent as they are
      const requests = calls
        .flatMap((call) => call.requests)
        .map((request) => request.replace(/"fieldData":\{[^}]*\}/, ''));
      expect(requests.filter((request) => spaced.test(request))).toEqual([]);
    }
  );

  eachOf(
    it,
    table(optionalTypedFields.filter((field) => isList(field) && !EMPTY_REFUSED.has(nameOf(field))))
  )('of %s, which is a list, takes an empty text as no value', async (_name, field) => {
    const calls = await runWith(field, '', 'text');
    expect(calls.map(({ error }) => error?.message)).toEqual(calls.map(() => undefined));
  });

  eachOf(
    it,
    optionalSentFields.flatMap((field) =>
      (isNumber(field) ? NO_NUMBERS : NO_TEXTS).map((id) => [nameOf(field), id, field] as const)
    )
  )('of %s that is no ID is refused before any request: "%s"', async (_name, id, field) => {
    const typed = typedOf(field);
    const sends = (await run(field, typed.id)).map(({ requests }) =>
      requests.some((request) => typed.sent.test(request))
    );
    expect(sends).toContain(true);
    // Help Scout optional IDs treat numeric 0 as unset (tested below) while refusing the text "0"
    const calls =
      field.app === 'helpscout' && id === '0' ? await runWith(field, id) : await run(field, id);
    expect(
      calls.filter((_call, index) => sends[index]).flatMap(({ requests }) => requests)
    ).toEqual([]);
    for (const { error } of calls.filter((_call, index) => sends[index])) {
      expect(error?.message).toMatch(
        /needs an ID|needs a resource name|must be the ID|is required|missing|given without a value/i
      );
      expect(error?.message).toContain(field.path[field.path.length - 1]);
    }
  });

  if (mine.has('calendly')) {
    it('Calendly create_scheduling_link builds an event_type URI from a bare ID and keeps a full URI', async () => {
      const field = typedFields.find(
        (f) => nameOf(f) === 'calendly/create_scheduling_link/event_type'
      );
      expect(field).toBeDefined();

      const bareCalls = await run(field!, 'abc-123');
      const bareReqs = bareCalls.flatMap(({ requests }) => requests);
      expect(bareReqs.length).toBeGreaterThan(0);
      expect(bareReqs.join('\n')).toContain('https://api.calendly.com/event_types/abc-123');

      const uri = 'https://api.calendly.com/event_types/full-uri-456';
      const uriCalls = await run(field!, uri);
      const uriReqs = uriCalls.flatMap(({ requests }) => requests);
      expect(uriReqs.length).toBeGreaterThan(0);
      expect(uriReqs.join('\n')).toContain(uri);
      expect(uriReqs.join('\n')).not.toContain('event_types/https');
    });
  }

  eachOf(
    it,
    (mine.has('helpscout')
      ? [
          'helpscout/list_conversations/mailbox',
          'helpscout/list_customers/mailbox',
          'helpscout/list_users/mailbox',
          'helpscout/assigned_conversation/mailboxId',
          'helpscout/new_conversation/mailboxId',
        ]
      : []) as string[]
  )('Help Scout %s treats 0 as no filter', async (target) => {
    const field = optionalSentFields.find((f) => nameOf(f) === target);
    expect(field).toBeDefined();
    const calls = await runWith(field!, 0);
    expect(calls.every(({ error }) => !error)).toBe(true);
    const reqs = calls.flatMap(({ requests }) => requests);
    expect(reqs.length).toBeGreaterThan(0);
    expect(reqs.join('\n')).not.toMatch(/mailbox=0|"mailboxIds":\[0\]/);
  });

  if (mine.has('helpscout')) {
    it('Help Scout create_conversation falls through to customerEmail when customerId is 0', async () => {
      const field = optionalSentFields.find(
        (f) => nameOf(f) === 'helpscout/create_conversation/customerId'
      );
      expect(field).toBeDefined();
      const calls = await runWith(field!, 0);
      expect(calls.every(({ error }) => !error)).toBe(true);
      const reqs = calls.flatMap(({ requests }) => requests);
      expect(reqs.length).toBeGreaterThan(0);
      expect(reqs.join('\n')).not.toContain('"id":0');
      expect(reqs.join('\n')).toContain('"email":');
    });
  }
});

// A list of choices, the fields of a record and the type of an answer are read with the values of other fields
describe('A typed ID of another field', () => {
  const LOOKUPS = [
    'get_allowed_values',
    'get_element_allowed_values',
    'get_dependent_options',
    'get_dynamic_type',
    'get_dynamic_response_type',
  ];
  /** The apps in which such a function sends a typed ID */
  const WITH_LOOKUPS = [
    ...'active-campaign airtable asana attio azure-devops bigml calendly contentful'.split(' '),
    ...'facebook-pages firestore google-ads google-docs google-forms google-sheets'.split(' '),
    ...'google-tasks helpscout hubspot sendgrid survey-monkey zendesk'.split(' '),
  ];
  /** The functions of an action that ask the service for something while the user fills in the form */
  const lookupsOf = (item: any) => {
    const found = new Map<(context: any) => unknown, string>();
    const walk = (value: any, path: string[]) => {
      if (!value || typeof value !== 'object') {
        return;
      }
      for (const [name, part] of Object.entries<any>(value)) {
        if (typeof part === 'function' && LOOKUPS.includes(name)) {
          found.set(part, [...path, name].join('.'));
        } else {
          walk(part, [...path, name]);
        }
      }
    };
    walk(item, []);
    return [...found];
  };

  /** The choices that depend on the ID, and the reason why they do not send it */
  const LOOKUPS_NOT_SENDING = new Set([
    // the choice has all users, not only the members of the group
    'active-directory/remove_user_from_group/group_id: options.user_id.get_allowed_values',
  ]);
  /** The choices of a field that depends on the ID are made with it */
  const needs = (field: IField, path: string) => {
    const [place, option] = path.split('.');
    return place === 'options' && !!field.item.options[option]?.depends_on?.includes(field.path[0]);
  };

  eachOf(it, done)(
    'is refused by every lookup of %s that sends it, if it is no ID',
    async (app) => {
      const wrong: string[] = [];
      let sending = 0;
      for (const field of typedFields.filter((one) => one.app === app && one.path.length === 1)) {
        const typed = typedOf(field);
        for (const [lookup, path] of lookupsOf(field.item)) {
          const ask = async (id: unknown) => {
            const { conn_opts, opts } = contextOf(field, id);
            const answer = (method: string, url: string) =>
              SERVICES[app].answer?.(urlOf(url), method) ?? { id: '1', data: [], total: 0 };
            // what it makes of the answer is no matter here, only what it asks for
            const { error, reads, writes } = await service.run({ answer }, () =>
              lookup({ conn_opts, opts })
            );
            return { error, requests: [...reads, ...writes] };
          };
          const { requests } = await ask(typed.id);
          const sends = requests.some((request) => typed.sent.test(request));
          const isRaw = (text: string) => !!typed.raw && text.includes(typed.raw);
          // first the form that it must not have: a lookup that sends only this one does send the ID
          if (
            requests.some((request) => isRaw(request.split(' ')[1]) || (!sends && isRaw(request)))
          ) {
            wrong.push(`${entryOf(field)}: ${path} sends it as it is`);
            continue;
          }
          const name = `${app}/${entryOf(field)}: ${path}`;
          if (!sends) {
            if (needs(field, path) && !LOOKUPS_NOT_SENDING.has(name)) {
              wrong.push(`${entryOf(field)}: ${path} does not send it`);
            }
            continue;
          }
          if (LOOKUPS_NOT_SENDING.has(name)) {
            wrong.push(`${entryOf(field)}: ${path} sends it, but is listed as not sending it`);
          }
          sending++;
          for (const id of isNumber(field) ? NO_NUMBERS : NO_TEXTS) {
            const { error, requests: sent } = await ask(id);
            if (sent.length || !error) {
              wrong.push(`${entryOf(field)}: ${path} takes "${id}"`);
            }
          }
        }
      }
      expect(wrong).toEqual([]);
      expect([app, sending > 0]).toEqual([app, WITH_LOOKUPS.includes(app)]);
    },
    60000
  );
});
