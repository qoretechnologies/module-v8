// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { existsSync, readdirSync } from 'fs';
import { join } from 'path';
import { inventedConnection, inventedOptions } from './helpers/invented-values';
import {
  answerOf,
  LEFT_OUT,
  MAY_REPEAT,
  NEVER_ENDS,
  NOT_REACHED,
  OTHERS_FOLLOW,
  FIELDS,
  RECORDS,
  STATUS_LOST,
  TABLES,
  VALUES,
  WHERE,
} from './helpers/writing-calls';
import { CLOSED_PORT, IScenario, StandInService, TOutcome } from './helpers/stand-in-service';

/**
 * Every action, trigger registration and table operation that writes: when the service answers a writing request with
 * 503, or closes the connection without an answer, the request must not be sent again, and the action must end with an
 * error (those in LEFT_OUT do not yet).  An action whose requests are not known here fails the test, so that a new one is added to it.
 *
 * The error says that the request may have been carried out only if this can be so: not after a request that the service
 * refused, whatever the body of its answer is, and not if nothing was sent, as with a login that no header can hold.
 * An app that says so when no answer came also says so if a redirect came and the new address cannot be reached.
 *
 * Not covered: actions that Qore runs itself (they have no function here), and Google Ads, whose library uses gRPC.
 */
const APPS = join(__dirname, '../apps');
/** Actions with these names only read, whatever method their request has; they may repeat it */
const READS =
  /^(check|count|describe|download|export|fetch|find|get|list|lookup|query|read|retrieve|suite_ql|run_(realtime_)?report|search|batch_run_reports|validate_user)([_-]|$)/;
const service = new StandInService();
const MAY_BE_DONE = 'It may have been carried out';
/** No header can have this character, so that a library fails before it sends a request with it */
const NOT_SENDABLE = '\u2026';

const unsendable = Object.fromEntries(
  Object.entries(inventedConnection).map(([key, value]) => [
    key,
    /^invented/i.test(String(value)) ? `${value}${NOT_SENDABLE}` : value,
  ])
);

const names = readdirSync(APPS).filter(
  (app) => existsSync(join(APPS, app, 'index.ts')) && app !== 'google-ads'
);

beforeAll(async () => {
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(console, level).mockImplementation(() => undefined);
  }
  await service.start();
});
afterAll(async () => {
  await service.stop();
});

test.each(names)(
  '%s sends each writing request once',
  async (name) => {
    const app = require(join(APPS, name)).default('en');
    let login = inventedConnection;
    const calls: Array<[string, ...Array<() => unknown>]> = [];
    for (const action of app.actions ?? []) {
      const opts = inventedOptions(action.options);
      const getContext = () => ({ conn_opts: login, opts, data: opts });
      if (action.api_function) {
        const known = VALUES[`${name}/${action.action}`];
        const required = inventedOptions(action.options, true);
        const variants = known ? [known, { ...required, ...known }] : [opts, required];
        calls.push([
          action.action,
          ...variants.map((v) => () => action.api_function(v, {}, { conn_opts: login, opts: v })),
        ]);
      }
      if (action.webhook_register) {
        calls.push([
          `${action.action} (register)`,
          () => action.webhook_register(getContext(), 'https://hook.example.com/x'),
        ]);
      }
      if (action.webhook_deregister) {
        calls.push([
          `${action.action} (deregister)`,
          () =>
            action.webhook_deregister(getContext(), 'https://hook.example.com/x', {
              id: '7',
              webhookId: '7',
              webhook_id: '7',
              subscriptionId: '7',
              trigger: { id: '7' },
              webhook: { id: '7', uri: 'https://service.example.com/7' },
              subscription_arn: 'arn:aws:sns:eu-west-1:1:t:7',
            }),
        ]);
      }
    }
    const getTable = () => ({ conn_opts: login, opts: { sheet_id: '7' } });
    const where = WHERE[name] ?? {
      exp: '==',
      args: [
        { type_code: 'field reference', field: FIELDS[name] ?? 'name' },
        { type_code: 'value', value: 'n' },
      ],
    };
    const records = RECORDS[name] ?? { name: ['n', 'm'] };
    for (const place of [TABLES[name] ?? { table: 't' }].flat()) {
      const operations: Array<[string, (() => unknown) | undefined]> = [
        ['create', app.create_records && (() => app.create_records(getTable(), records, place))],
        ['upsert', app.upsert_records && (() => app.upsert_records(getTable(), records, place))],
        [
          'update',
          app.update_records && (() => app.update_records(getTable(), { name: 'n' }, where, place)),
        ],
        ['delete', app.delete_records && (() => app.delete_records(getTable(), where, place))],
      ];
      for (const [operation, call] of operations) {
        if (call) {
          calls.push([`(${operation} records)`, call]);
        }
      }
    }
    const run = (scenario: IScenario, call: () => unknown) =>
      service.run(
        { headers: { 'retry-after': '0', etag: 'E1' }, answer: answerOf(name), ...scenario },
        call
      );
    const problems: string[] = [];
    const check = async ([title, ...variants]: (typeof calls)[number]) => {
      const id = `${name}/${title}`;
      if (READS.test(title) || NEVER_ENDS.includes(id)) {
        return;
      }
      let call = variants[0];
      let good = await run({}, call);
      if (!good.writes.length && variants[1]) {
        call = variants[1];
        good = await run({}, call);
      }
      if (!good.writes.length !== NOT_REACHED.includes(id)) {
        problems.push(
          good.writes.length
            ? `${id} writes: take it out of NOT_REACHED`
            : `${id} sent no writing request; give it values in helpers/writing-calls.ts (${good.error?.message ?? 'no error'})`
        );
      }
      // a body can hold a value that is another one in each run
      const count = (writes: string[], key: string) => {
        const target = (one: string) => one.split(' ', 2).join(' ');
        return writes.filter((one) => target(one) === target(key)).length;
      };
      const says = ({ error, result }: { error?: Error; result?: unknown }) =>
        `${error?.message} ${JSON.stringify(result)}`.includes(MAY_BE_DONE);
      let ended = true;
      let warns = false;
      for (let failed = 1; failed <= Math.min(good.writes.length, 4); ++failed) {
        for (const outcome of [503, 'close'] as TOutcome[]) {
          const what = `${id}, writing request ${failed}, ${outcome}`;
          const { writes, error } = await run(
            { write: (n) => (n >= failed ? outcome : 200) },
            call
          );
          ended = ended && !!error;
          warns ||= failed === 1 && outcome === 'close' && says({ error });
          if (!error && !LEFT_OUT.includes(id)) {
            problems.push(`${what}: no error`);
          }
          const once = [...OTHERS_FOLLOW, ...LEFT_OUT].includes(id)
            ? writes.every((key) => count(writes, key) <= count(good.writes, key))
            : writes.length === failed;
          if (once === MAY_REPEAT.includes(id)) {
            problems.push(`${what}: ${writes.length} requests`);
          }
        }
      }
      const redirected = await run(
        {
          headers: {
            'retry-after': '0',
            etag: 'E1',
            location: `http://127.0.0.1:${CLOSED_PORT}/x`,
          },
          write: (n) => (n === 1 ? 307 : 'refuse'),
        },
        call
      );
      if (warns && !says(redirected)) {
        problems.push(`${id}, redirected: ${redirected.error?.message}`);
      }
      for (const status of [401, 404, 422, 429]) {
        const refused = await run(
          {
            // some libraries wait longer each time that they get 429
            write: (n) => (status !== 429 || n === 1 ? status : 403),
            errorPage: '<p>no</p>',
          },
          call
        );
        if (good.writes.length && says(refused) !== !!STATUS_LOST[name]?.includes(status)) {
          problems.push(`${id}, refused with ${status}: ${refused.error?.message}`);
        }
      }
      // a call takes the login when it starts: the calls that run beside it keep theirs
      login = unsendable;
      const running = run({}, call);
      login = inventedConnection;
      const unsent = await running;
      if (says(unsent) && !unsent.writes.length) {
        problems.push(`${id}, nothing sent: ${unsent.error?.message}`);
      }
      if (ended && LEFT_OUT.includes(id)) {
        problems.push(`${id} ends with an error: take it out of LEFT_OUT`);
      }
    };
    // the calls for tables run one after the other, as an app looks up its tables once
    const tables = calls.filter(([title]) => title.endsWith('records)'));
    await Promise.all([
      ...calls.filter((call) => !tables.includes(call)).map(check),
      tables.reduce((previous, call) => previous.then(() => check(call)), Promise.resolve()),
    ]);
    expect(problems).toEqual([]);
  },
  300000
);
