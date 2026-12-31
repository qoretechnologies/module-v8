// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { QoreApiClient } from '../global/helpers/QoreApiClient';
import known from './data/typed-ids.json';
import { inventedConnection, inventedOptions } from './helpers/invented-values';
import { StandInService } from './helpers/stand-in-service';

// Some lists of choices have only the first entries of the service, and a required field with such a list takes a typed
// ID, too: its description says so.  data/typed-ids.json has
// - "incomplete": the functions that make these lists, how many entries they give at most, and the sentence that says so
// - "open": the fields of these lists that do not take a typed ID yet; new fields do not come here
// - "not_sent": fields whose value is in no request, and why
// - "first_page": functions that read only the first page of the service: to be repaired
// - "one_answer": functions that use the client for pages with a service that gives all entries in one answer
// - "others": every other function of a required field that takes only an entry of its list.  Before a new function comes
//   here, look whether it stops at a number of entries: then it belongs to "incomplete"
// A function without a name stands with the name of its field in brackets.  Optional fields, and the fields that appear
// only after another choice (get_dependent_options), are not looked at.
// A typed ID is checked for its form before any request, and is one name in an address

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
/** A number that is no ID of a list; its form in an address and in a body, where it is no text */
const NUMBER = { id: '1234567', sent: /(?<![\w"-])1234567(?![\w".-])/, raw: undefined };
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
const isNumber = ({ option, several }: IField) =>
  /number|int/.test(JSON.stringify(several ? option.type.element_type : option.type));
const table = (list: IField[]) => list.map((field) => [nameOf(field), field] as const);

const apps = readdirSync(APPS).filter((app) => existsSync(join(APPS, app, 'index.ts')));
const cut = Object.keys(incomplete);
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
/** The answer of each service to a request for a page; "number" counts the pages, for the ones that ask in the body */
const PAGES: Record<string, (query: URLSearchParams, number: number) => unknown> = {
  coppercrm: (_query, number) => page(number * 200, 200),
  mautic: (query) => {
    const items = page(Number(query.get('start')), Number(query.get('limit')));
    const byId = Object.fromEntries(items.map((item) => [item.id, item]));
    const names = ['contacts', 'companies', 'campaigns', 'emails', 'lists'];

    return { total: TOTAL, ...Object.fromEntries(names.map((name) => [name, byId])) };
  },
  'survey-monkey': (query) => {
    const [number, size] = [Number(query.get('page') ?? 1), Number(query.get('per_page') ?? 50)];

    return { data: page((number - 1) * size, size), total: TOTAL, page: number, per_page: size };
  },
  webflow: (query) => {
    const items = page(Number(query.get('offset')), Number(query.get('limit')));

    return { items, orders: items, pagination: { total: TOTAL } };
  },
};

/** The headers of these answers */
const HEADERS: Record<string, Record<string, string>> = {
  coppercrm: { 'x-pw-total': `${TOTAL}` },
};

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

/** The requests of an action, or of a trigger that is started and asked for an example, with this value of a field */
const run = async ({ item, path, several }: IField, id: string) => {
  const opts = inventedOptions(item.options, true);
  const last = path[path.length - 1];
  const parent = path.slice(0, -1).reduce((value, name) => value[name], opts);
  parent[last] = several ? ['1', id] : id;
  const context = { conn_opts: inventedConnection, opts };
  let answered = false;
  const answer = () => {
    answered = true;
    return { id: '1', data: [{ id: '1' }], total: 1 };
  };
  const calls = [
    item.api_function && (() => item.api_function(opts, {}, context)),
    item.webhook_register && (() => item.webhook_register(context, 'https://example.com/hook')),
    // a trigger that asks the service itself ends after its first answer
    item.event_function &&
      (() =>
        item.event_function(
          context,
          () => undefined,
          () => answered
        )),
    item.get_example_event_data && (() => item.get_example_event_data(context)),
  ].filter(Boolean);
  const results = [];
  for (const call of calls) {
    answered = false;
    const { error, reads, writes } = await service.run({ answer }, call);
    results.push({ error, writes, requests: [...reads, ...writes] });
  }

  return results;
};

describe('A required field with a list of choices that is not complete', () => {
  it.each(done)('takes a typed ID in %s', (app) => {
    const closed = fields.get(app)!.filter((field) => limitOf(field) && !field.typed);
    expect(closed.map(nameOf)).toEqual([]);
    expect(fields.get(app)!.some(limitOf)).toBe(true);
  });

  it.each(Object.keys(open))('is in the list of the open ones in %s', (app) => {
    const closed = fields.get(app)!.filter((field) => limitOf(field) && !field.typed);
    expect(closed.map(entryOf).sort()).toEqual(open[app]);
  });

  it.each(cut)('has a function of %s that the list knows, and something to call', (app) => {
    const used = fields.get(app)!.filter(limitOf);
    const getters = new Set(used.map(({ getter }) => getter));
    expect(Object.keys(incomplete[app]).filter((getter) => !getters.has(getter))).toEqual([]);
    const idle = used.filter(
      ({ item }) => !item.api_function && !item.webhook_register && !item.event_function
    );
    expect(idle.map(nameOf)).toEqual([]);
  });

  it.each(table(typedFields))(
    'gives in %s as many entries of a longer list as its description says',
    async (_name, field) => {
      const { limit, says } = limitOf(field)!;
      expect(says).toContain(` ${limit} `);
      expect(says).toMatch(/; for another one, type its (ID|short name)/);
      expect(field.option.desc).toContain(`. ${says}`);
      const context = {
        conn_opts: inventedConnection,
        opts: inventedOptions(field.item.options, true),
      };
      let count = 0;
      const { result, error } = await service.run(
        {
          answer: (_method, url) =>
            PAGES[field.app](new URL(url, 'http://localhost').searchParams, count++),
          headers: HEADERS[field.app],
        },
        () => field.get(context)
      );
      expect(error).toBeUndefined();
      expect(result).toHaveLength(limit);
      expect(new Set(result.map(({ value }: any) => value)).size).toBe(limit);
    }
  );

  it.each(done)('says the number of entries in every language in %s', (app) => {
    const encode = (name: string) => Buffer.from(name).toString('base64url');
    const { name } = require(`../apps/${app}`).default('en');
    const directory = join(CATALOGUES, `data-provider.${encode(name)}`);
    for (const locale of LOCALES) {
      const catalogue = JSON.parse(readFileSync(join(directory, `${locale}.json`), 'utf8'));
      const { messages } = catalogue.locales[locale];
      for (const field of typedFields.filter((entry) => entry.app === app)) {
        const [action, option] = [field.item.action, field.path.join('.')].map(encode);
        const key = `app.${encode(name)}.action.${action}.option.${option}.desc`;
        expect([locale, key, messages[key]?.source]).toEqual([locale, key, field.option.desc]);
        const numbers = messages[key].message.replace(/(\d)[\s.,](?=\d{3})/g, '$1');
        expect(numbers).toContain(`${limitOf(field)!.limit}`);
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

  it.each(apps)('has a function of %s whose length somebody looked at', (app) => {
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

  it.each(table(sent))(
    'of %s is one name in the address, or a value in the body, and the text warns of a wrong one',
    async (_name, field) => {
      const typed = isNumber(field) ? NUMBER : TEXT;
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
      expect(/\. Check it: a wrong ID can hit another [a-z ]+$/.test(field.option.desc)).toBe(
        changes
      );
    }
  );

  it.each(
    sent.flatMap((field) =>
      (isNumber(field) ? NO_NUMBERS : NO_TEXTS).map((id) => [nameOf(field), id, field] as const)
    )
  )('of %s that is no ID is refused before any request: "%s"', async (_name, id, field) => {
    const typed = isNumber(field) ? NUMBER : TEXT;
    // an example that a trigger makes without a request is no matter here
    const sends = (await run(field, typed.id)).map(({ requests }) => requests.length > 0);
    expect(sends).toContain(true);
    const calls = await run(field, id);
    expect(calls.flatMap(({ requests }) => requests)).toEqual([]);
    for (const { error } of calls.filter((_call, index) => sends[index])) {
      expect(error?.message).toMatch(/needs an ID|is required|missing/i);
      expect(error?.message).toContain(field.path[field.path.length - 1]);
    }
  });

  it('is in no request of the fields in the list, which has only such fields', async () => {
    const others = typedFields.filter((field) => nameOf(field) in notSent);
    expect(others.map(nameOf).sort()).toEqual(Object.keys(notSent).sort());
    for (const field of others) {
      for (const { error, requests } of await run(field, 'typed-1')) {
        expect(error).toBeUndefined();
        expect(requests).toHaveLength(1);
        expect(requests[0]).not.toContain('typed-1');
      }
    }
  });
});
