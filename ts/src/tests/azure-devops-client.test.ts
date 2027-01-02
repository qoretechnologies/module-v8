import fs from 'fs';
import { createAzureDevOpsClient } from '../apps/azure-devops/helpers/constants';
import { inventedConnection } from './helpers/invented-values';
import { IScenario, StandInService, TOutcome } from './helpers/stand-in-service';
import { answerOf } from './helpers/writing-calls';

// a tenant's program has no file access when an action runs (qoretechnologies/qore#10359)
describe('Azure DevOps client', () => {
  afterEach(() => jest.restoreAllMocks());

  it('is created without reading a file', () => {
    const exists = jest.spyOn(fs, 'existsSync');
    const read = jest.spyOn(fs, 'readFileSync');
    const client = createAzureDevOpsClient({ organization: 'acme', token: 'invented' });
    const paths = [...exists.mock.calls, ...read.mock.calls].map(([path]) => String(path));

    expect(paths.filter((path) => path.includes('azure-devops-node-api'))).toEqual([]);
    expect(client.serverUrl).toBe('https://dev.azure.com/acme');
    expect(client.userAgent).toBe('qore-azure-devops/1');
  });
});

describe('Azure DevOps: a redirect', () => {
  const TEXT =
    "The service didn't confirm the request. It may have been carried out: check before you send it again.";
  const HOST = 'dev.azure.com';
  const SAME_HOST = [
    `https://${HOST}/other`,
    '/other',
    'https:other/x',
    '/x?u=https://service.example.com',
  ];
  const OTHER_HOSTS = [
    'https://service.example.com/x',
    '//service.example.com/x',
    `https://${HOST}:8443/x`,
    `https://${HOST}.example.com/x`,
  ];

  const service = new StandInService();
  beforeAll(() => service.start());
  afterAll(() => service.stop());

  const run = (action: string, opts: Record<string, any>, scenario: IScenario) =>
    service.run({ answer: answerOf('azure-devops'), ...scenario }, () =>
      require('../apps/azure-devops')
        .default('en')
        .actions.find((item: any) => item.action === action)
        .api_function(opts, {}, { conn_opts: inventedConnection, opts })
    );
  const remove = (scenario: IScenario) =>
    run('delete_work_item', { id: 5, project: 'p' }, scenario);
  const list = (scenario: IScenario) => run('list_users', {}, scenario);

  // a search is a POST request with a query, and then a request that reads the work items that it found
  const WIQL = {
    id: '1a9c53f7-f243-4447-b110-35ef023636e4',
    area: 'wit',
    resourceName: 'wiql',
    routeTemplate: '{project}/_apis/{area}/{resource}',
    resourceVersion: 2,
    minVersion: '1.0',
    maxVersion: '7.2',
    releasedVersion: '7.1',
  };
  const search = (scenario: IScenario) =>
    run(
      'list_work_items',
      { project: 'p' },
      {
        answer: (method, url) => {
          if (method === 'OPTIONS') {
            const { value } = answerOf('azure-devops')(method, url) as { value: unknown[] };
            return { count: value.length + 1, value: [...value, WIQL] };
          }
          if (url.startsWith('/other')) {
            return { workItems: [{ id: 7 }] };
          }
          // the library looks for the address of the service first
          if (/ResourceAreas/i.test(url)) {
            return answerOf('azure-devops')(method, url);
          }
          return { count: 1, value: [{ id: 7, fields: { 'System.Title': 't' } }] };
        },
        ...scenario,
      }
    );

  /** The query in the body of a search; the library chooses the layout of the JSON */
  const queryOf = (key: string): string => JSON.parse(key.slice(key.indexOf('{'))).query;

  it.each([301, 302, 303, 307, 308])(
    'with the status %i to another host or port: a request that writes ends there',
    async (status) => {
      for (const location of [...OTHER_HOSTS, `http://${HOST}/x`, 'http://[', '']) {
        const { writes, hosts, error } = await remove({
          headers: { location },
          write: (count) => (count === 1 ? status : 200),
        });
        expect([location, writes.length]).toEqual([location, 1]);
        expect([location, hosts.filter((host) => host !== HOST)]).toEqual([location, []]);
        expect(error?.message).toContain(`${TEXT} (HTTP status ${status})`);
        expect(error?.message).not.toContain('example.com');
      }
    }
  );

  it.each([307, 308])(
    'with the status %i at the same host: a request that writes follows with the login',
    async (status) => {
      for (const location of SAME_HOST) {
        const { writes, hosts, logins, error } = await remove({
          headers: { location },
          write: (count) => (count === 1 ? status : 200),
        });
        expect([location, writes.length, error]).toEqual([location, 2, undefined]);
        expect([location, hosts.filter((host) => host !== HOST)]).toEqual([location, []]);
        expect(logins).not.toContain(false);
      }
    }
  );

  it.each([301, 302, 303, 307, 308])(
    'with the status %i to another host or port: a search ends there, as it is a POST request',
    async (status) => {
      for (const location of OTHER_HOSTS) {
        const { writes, hosts, error } = await search({
          headers: { location },
          write: (count) => (count === 1 ? status : 200),
        });
        expect([location, writes.length]).toEqual([location, 1]);
        expect(writes[0]).toMatch(/^POST .*\/wiql/);
        expect(queryOf(writes[0])).toMatch(/^SELECT /);
        expect([location, hosts.filter((host) => host !== HOST)]).toEqual([location, []]);
        expect(error?.message).toContain(`${TEXT} (HTTP status ${status})`);
      }
    }
  );

  it.each([301, 302, 303])(
    'with the status %i at the same host: a search goes on as a GET request without the body',
    async (status) => {
      const { writes, reads, hosts, logins, result, error } = await search({
        headers: { location: '/other' },
        write: () => status,
      });
      expect(error).toBeUndefined();
      expect(writes).toHaveLength(1);
      expect(reads.filter((key) => key.includes('/other'))).toEqual(['GET /other ']);
      expect(result).toEqual([expect.objectContaining({ id: 7, Title: 't' })]);
      expect(hosts.filter((host) => host !== HOST)).toEqual([]);
      expect(logins).not.toContain(false);
    }
  );

  it.each([307, 308])(
    'with the status %i at the same host: a search is sent there again with its body',
    async (status) => {
      const { writes, result, error } = await search({
        headers: { location: '/other' },
        write: (count) => (count === 1 ? status : 200),
      });
      expect(error).toBeUndefined();
      expect(writes).toHaveLength(2);
      const [first, second] = writes.map(queryOf);
      expect(writes[1]).toMatch(/^POST \/other \{/);
      expect(second).toMatch(/^SELECT /);
      expect(second).toBe(first);
      expect(result).toEqual([expect.objectContaining({ id: 7, Title: 't' })]);
    }
  );

  it('whose own answer is long: it is not read to its end', async () => {
    const first = (count: number) => (count === 1 ? 'long 307' : 200);
    const followed = await remove({ headers: { location: '/other' }, write: first });
    expect([followed.writes.length, followed.error, followed.cut]).toEqual([2, undefined, [true]]);

    const ended = await remove({ headers: { location: OTHER_HOSTS[0] }, write: first });
    expect([ended.writes.length, ended.cut]).toEqual([1, [true]]);
    expect(ended.error?.message).toContain(`${TEXT} (HTTP status 307)`);

    const read = await list({ headers: { location: OTHER_HOSTS[0] }, read: first });
    expect([read.logins, read.cut]).toEqual([[true, false], [true]]);
  });

  it.each<TOutcome>(['break 307', 'gzip 307'])(
    'whose own answer can not be read (%s): it is followed at the same host, and no other error takes its place',
    async (outcome) => {
      const first = (count: number) => (count === 1 ? outcome : 200);
      const followed = await remove({ headers: { location: '/other' }, write: first });
      expect([followed.writes.length, followed.error]).toEqual([2, undefined]);

      const ended = await remove({ headers: { location: OTHER_HOSTS[0] }, write: first });
      expect(ended.writes).toHaveLength(1);
      expect(ended.error?.message).toContain(`${TEXT} (HTTP status 307)`);

      const read = await list({ headers: { location: OTHER_HOSTS[0] }, read: first });
      expect(read.logins).toEqual([true, false]);
    }
  );

  it('again and again: a request that writes ends after five', async () => {
    const { writes, error } = await remove({ headers: { location: '/other' }, write: () => 307 });
    expect(writes).toHaveLength(6);
    expect(error?.message).toContain(`${TEXT} (HTTP status 307)`);
  });

  it('that is followed, and then no answer: the service had the request that writes', async () => {
    const { writes, error } = await remove({
      headers: { location: '/other' },
      write: (count) => (count === 1 ? 307 : 'refuse'),
    });
    expect(writes).toHaveLength(2);
    expect(error?.message).toContain(TEXT);
  });

  it.each([301, 302, 303, 307, 308])(
    'with the status %i: a request that reads has the login only at the same host',
    async (status) => {
      for (const location of [...SAME_HOST, ...OTHER_HOSTS]) {
        const { reads, logins } = await list({
          headers: { location },
          read: (count) => (count === 1 ? status : 200),
        });
        expect([location, reads.length]).toEqual([location, 2]);
        expect([location, logins]).toEqual([
          location,
          [true, SAME_HOST.slice(1).includes(location)],
        ]);
      }
    }
  );

  it('to another host and back: a request that reads has no login any more', async () => {
    const { reads, logins } = await list({
      headers: { location: 'https://service.example.com/x' },
      read: (count) => (count <= 2 ? 302 : 200),
    });
    expect([reads.length, logins]).toEqual([3, [true, false, false]]);
  });

  it('from https to http, or to no address: a request that reads ends there', async () => {
    for (const location of ['http://vssps.dev.azure.com/x', 'http://[', 'ftp://127.0.0.1/x', '']) {
      const { reads, error } = await list({ headers: { location }, read: () => 302 });
      expect([location, reads.length]).toEqual([location, 1]);
      expect(error).toBeDefined();
    }
  });

  it('again and again: a request that reads ends after 20', async () => {
    const { reads, error } = await list({ headers: { location: '/other' }, read: () => 302 });
    expect(reads).toHaveLength(21);
    expect(error).toBeDefined();
  });
});
