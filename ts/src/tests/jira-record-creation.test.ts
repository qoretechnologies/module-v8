// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { createJiraRecords } from '../apps/jira/helpers/record-based/create-records';
import {
  expectCreation,
  getNames,
  getWriteCases,
  isRefused,
  StoredRecords,
} from './helpers/record-writes';
import { IScenario, StandInService } from './helpers/stand-in-service';

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

/** Jira creates up to 50 issues with one request */
const BATCH_SIZE = 50;
const context: any = { conn_opts: { token: 'invented', cloud_id: 'cloud-1' } };
const opts: any = { table: 'PRJ' };

/** The issue of a key "PRJ-<id>", as Jira gives it when it is read */
const answer = (stored: StoredRecords) => (_method: string, url: string) => {
  const key = /\/issue\/(PRJ-\d+)/.exec(url)?.[1];
  if (!key) {
    // the fields of the site
    return [];
  }
  const id = key.slice(4);
  return { id, key, fields: { summary: stored.names.get(id), status: { id: '1', name: 'To Do' } } };
};

/**
 * Jira's answer to a bulk creation: the created issues in their order, and an error with the place of each refused
 * one; if it refused all of them, the status is 400
 */
const getReply = (stored: StoredRecords) => (_method: string, _url: string, body: string) => {
  const updates: { fields: { summary: string } }[] = JSON.parse(body).issueUpdates;
  const issues: object[] = [];
  const errors: object[] = [];
  updates.forEach(({ fields: { summary } }, i) => {
    if (isRefused(summary)) {
      errors.push({
        status: 400,
        elementErrors: {
          errorMessages: [],
          errors: { summary: `The summary ${summary} is not valid.` },
        },
        failedElementNumber: i,
      });
    } else {
      const id = stored.add(summary);
      issues.push({
        id,
        key: `PRJ-${id}`,
        self: `https://example.atlassian.net/rest/api/3/issue/${id}`,
      });
    }
  });
  return { status: issues.length ? 201 : 400, body: { issues, errors } };
};

const run = async (
  names: string[],
  scenario: (stored: StoredRecords) => IScenario = () => ({})
) => {
  const stored = new StoredRecords();
  const outcome = await service.run(
    { answer: answer(stored), reply: getReply(stored), ...scenario(stored) },
    () => createJiraRecords(context, { summary: names }, opts)
  );
  return { ...outcome, error: outcome.error as any, stored };
};

describe('Jira: creating several issues', () => {
  it.each(getWriteCases(BATCH_SIZE))('%s', async (_name, names) => {
    const outcome = await run(names);
    expectCreation(outcome, names, outcome.stored, BATCH_SIZE);
    if (outcome.error) {
      expect(outcome.error.name).toBe('JiraRecordError');
      const first = names.find(isRefused);
      expect(outcome.error.message).toContain(`: summary: The summary ${first} is not valid.`);
      // no created issue is read back after a refusal
      expect(outcome.reads.filter((read) => read.includes('/issue/'))).toEqual([]);
    } else {
      expect(outcome.result.summary).toEqual(names);
      expect(outcome.result.key).toEqual(outcome.result.id.map((id: string) => `PRJ-${id}`));
    }
  });

  it('gives the issues of a request that Jira refused as a whole as not created', async () => {
    const { error } = await run(getNames(BATCH_SIZE + 2), (stored) => ({
      write: (count) => (count === 2 ? 403 : 200),
      reply: getReply(stored),
      answer: (method, url) =>
        method === 'POST'
          ? { errorMessages: ['You do not have permission.'], errors: {} }
          : answer(stored)(method, url),
    }));
    expect(error.message).toContain(
      'the first failure: record 51: You do not have permission.; refused: 51-52'
    );
    expect(error.created).toHaveLength(BATCH_SIZE);
    expect(error.not_created).toEqual([51, 52]);
  });

  it.each([500, 503])(
    "gives the issues of a request with a server error in Jira's own form (%i) as possibly created",
    async (status) => {
      const { error } = await run(getNames(2), () => ({
        reply: () => ({
          status,
          body: { errorMessages: ['Internal server error'], errors: {} },
        }),
      }));
      expect(error.message).toContain(
        'may have been created, look them up before creating them again: 1-2'
      );
      expect(error.message).not.toContain('refused');
      expect(error.not_created).toEqual([]);
    }
  );

  it.each([500, 503, 408])(
    'gives an issue as possibly created if its own status is %i, whatever became of the others',
    async (status) => {
      const { error } = await run(getNames(3), (stored) => ({
        reply: () => ({
          status: 201,
          body: {
            issues: [{ id: stored.add('n1'), key: 'PRJ-1', self: '' }],
            errors: [
              { status, elementErrors: { errorMessages: ['No result.'] }, failedElementNumber: 1 },
              { status: 400, elementErrors: { errorMessages: ['Bad.'] }, failedElementNumber: 2 },
            ],
          },
        }),
      }));
      expect(error.message).toContain('the first failure: record 2: No result.');
      expect(error.message).toContain(
        'may have been created, look them up before creating them again: 2'
      );
      expect(error.created).toEqual([{ record: 1, id: '1' }]);
      expect(error.not_created).toEqual([3]);
    }
  );

  it("gives the issues of a request without Jira's answer as possibly created", async () => {
    const { error } = await run(getNames(3), () => ({ write: () => 'close' }));
    expect(error.message).toContain(
      'may have been created, look them up before creating them again: 1-3'
    );
    expect(error.created).toEqual([]);
    expect(error.not_created).toEqual([]);
  });

  it('gives no issue as created or not created if the answer does not fit the request', async () => {
    const { error } = await run(getNames(3), () => ({
      reply: () => ({
        status: 201,
        body: { issues: [{ id: '1', key: 'PRJ-1', self: '' }], errors: [] },
      }),
    }));
    expect(error.message).toContain('record 1: the answer does not have a result for each issue');
    expect(error.created).toEqual([]);
    expect(error.not_created).toEqual([]);
  });

  it('gives every issue as created if reading them back fails', async () => {
    const { error, stored } = await run(getNames(2), (stored) => ({
      read: (count) => (count === 3 ? 500 : 200),
      answer: answer(stored),
      reply: getReply(stored),
    }));
    expect(stored.names.size).toBe(2);
    expect(error.message).toMatch(
      new RegExp(
        '^All 2 records were created in table "PRJ"; afterwards: reading the created issues failed: .*; ' +
          'created \\(record = ID\\): 1 = 1, 2 = 2$'
      )
    );
    expect(error.created).toEqual([
      { record: 1, id: '1' },
      { record: 2, id: '2' },
    ]);
    expect(error.not_created).toEqual([]);
  });

  it.each([
    ['an empty ID', '', 'PRJ-1'],
    ['a blank ID', '   ', 'PRJ-1'],
    ['an empty key', '1', ''],
    ['a blank key', '1', '   '],
  ])(
    'gives no issue as created and reads no issue when the answer has %s',
    async (_label, id, key) => {
      const { error, reads } = await run(['n1', 'bad2'], () => ({
        reply: () => ({
          status: 201,
          body: {
            issues: [{ id, key, self: '' }],
            errors: [
              {
                status: 400,
                elementErrors: { errorMessages: ['invalid'], errors: {} },
                failedElementNumber: 1,
              },
            ],
          },
        }),
      }));
      expect(error.name).toBe('JiraRecordError');
      expect(error.message).toContain('record 1: the answer does not have a result for each issue');
      expect(error.created).toEqual([]);
      expect(error.not_created).toEqual([]);
      expect(reads.filter((read) => read.includes('/issue/'))).toEqual([]);
    }
  );

  it('does not read /issue/ when a single issue answer has an empty key', async () => {
    const { error, reads } = await run(['n1'], () => ({
      reply: () => ({
        status: 201,
        body: { issues: [{ id: '1', key: '', self: '' }], errors: [] },
      }),
    }));
    expect(error.name).toBe('JiraRecordError');
    expect(error.message).toContain('record 1: the answer does not have a result for each issue');
    expect(error.created).toEqual([]);
    expect(error.not_created).toEqual([]);
    expect(reads.filter((read) => read.includes('/issue/'))).toEqual([]);
  });

  it('keeps earlier batch IDs when preparing a later batch payload throws', async () => {
    const stored = new StoredRecords();
    const summaries = getNames(BATCH_SIZE + 3);
    const descriptions: unknown[] = summaries.map(() => undefined);
    descriptions[BATCH_SIZE + 1] = { toString: null };
    const { error, writes } = await service.run(
      { answer: answer(stored), reply: getReply(stored) },
      () => createJiraRecords(context, { summary: summaries, description: descriptions }, opts)
    );
    expect(writes).toHaveLength(1);
    expect(error!.name).toBe('JiraRecordError');
    expect((error as any).created).toHaveLength(BATCH_SIZE);
    expect((error as any).not_created).toEqual([BATCH_SIZE + 1, BATCH_SIZE + 2, BATCH_SIZE + 3]);
    expect(error!.message).toContain(`refused: ${BATCH_SIZE + 2}`);
  });

  it('reports a batch with malformed null errors entries as unconfirmed without losing earlier IDs', async () => {
    const { error, writes } = await run(getNames(BATCH_SIZE + 2), (stored) => ({
      reply: (method, url, body) => {
        const updates = JSON.parse(body).issueUpdates;
        if (updates.length === 2) {
          return { status: 201, body: { issues: [], errors: [null] } };
        }
        return getReply(stored)(method, url, body);
      },
    }));
    expect(writes).toHaveLength(2);
    expect(error.name).toBe('JiraRecordError');
    expect(error.created).toHaveLength(BATCH_SIZE);
    expect(error.not_created).toEqual([]);
    expect(error.message).toContain(
      `may have been created, look them up before creating them again: ${BATCH_SIZE + 1}-${BATCH_SIZE + 2}`
    );
  });
});
