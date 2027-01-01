// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import axios from 'axios';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import {
  BackupFirestoreToGCS,
  CreateFirestoreDocument,
  DeleteFirestoreDocument,
  GetFirestoreCollection,
  GetFirestoreDocument,
  ListFirestoreCollections,
  ListFirestoreDocuments,
  QueryFirestoreDocuments,
  RestoreFirestoreFromGCS,
  UpdateFirestoreDocument,
} from '../apps/firestore/actions';
import { getFirestoreCollectionFieldAllowedValues } from '../apps/firestore/helpers/get-collection-fields';
import { getFirestoreCollectionIdAllowedValues } from '../apps/firestore/helpers/get-collection-id-allowed-values';
import { getFirestoreCollectionPathAllowedValues } from '../apps/firestore/helpers/get-collection-path-allowed-values';
import { getFirestoreDocumentIdAllowedValues } from '../apps/firestore/helpers/get-document-id-allowed-values';
import { FirestoreNewDocumentTrigger } from '../apps/firestore/triggers';

// The names of a request's path, against a server on the loopback interface that keeps documents by their decoded name

const SERVICE = 'https://firestore.googleapis.com';
const ROOT = '/v1/projects/p/databases/(default)/documents';
const context = { conn_opts: { token: 'made-up' } };

let server: Server;
let baseUrl: string;
let requests: { method: string; target: string; body: any }[];
let documents: Map<string, Record<string, any>>;

const targets = () => requests.map(({ method, target }) => `${method} ${target}`);
const run = (action: any, opts: Record<string, any>) =>
  action.api_function({ project_id: 'p', ...opts }, {}, context);

const answer = (method: string, target: string, body: any): [number, any] => {
  const url = new URL(target, baseUrl);
  // an encoded slash stays encoded, as in Google's mapping of a path to the name of a document
  const name = url.pathname
    .split('/')
    .map((part) => decodeURIComponent(part.replace(/%2F/gi, '%252F')))
    .join('/');
  const reply = (fields: any) => ({
    name: name.replace(/^\/v1\//, ''),
    fields,
    createTime: '2026-01-01T00:00:00Z',
    updateTime: '2026-01-01T00:00:00Z',
  });

  if (/:runQuery$/.test(url.pathname)) {
    const doc = reply({ state: { stringValue: 'open' } });
    return [200, [{ document: { ...doc, name: `${ROOT.slice(4)}/orders/a%23b` } }]];
  }
  if (/:listCollectionIds$/.test(url.pathname)) {
    return [200, { collectionIds: ['lines'] }];
  }
  if (/:(export|import)Documents$/.test(url.pathname)) {
    return [200, { name: 'operation' }];
  }
  if (method === 'POST') {
    return [200, { ...reply(body.fields), name: `${name.replace(/^\/v1\//, '')}/generated` }];
  }
  if (method === 'PATCH') {
    const mask = url.searchParams.getAll('updateMask.fieldPaths');
    documents.set(name, { ...(mask.length ? documents.get(name) : {}), ...body.fields });
  } else if (!documents.has(name)) {
    return [404, { error: { message: 'not found' } }];
  }
  const fields = documents.get(name);
  if (method === 'DELETE') {
    documents.delete(name);
    return [200, {}];
  }
  return [200, reply(fields)];
};

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString();
      const body = text ? JSON.parse(text) : undefined;
      requests.push({ method: req.method!, target: req.url!, body });
      let status = 400;
      let reply: any = { error: { message: 'the path is not valid' } };
      try {
        [status, reply] = answer(req.method!, req.url!, body);
      } catch {
        // a path with a percent sign that encodes nothing
      }
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(reply));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
});

beforeEach(() => {
  requests = [];
  documents = new Map();
  // only the host is replaced: the clients build the request from the address that the app gives them
  const local = (url: unknown) => {
    expect(String(url).startsWith(`${SERVICE}/`)).toBe(true);
    return baseUrl + String(url).slice(SERVICE.length);
  };
  const realFetch = global.fetch;
  const realPatch = axios.patch.bind(axios);
  jest.spyOn(global, 'fetch').mockImplementation((url, init) => realFetch(local(url), init));
  jest
    .spyOn(axios, 'patch')
    .mockImplementation((url, data, config) => realPatch(local(url), data, config) as any);
});

afterEach(() => {
  jest.restoreAllMocks();
});

// [collection path, document ID, the two in the path of a request]
const NAMES: [string, string, string][] = [
  ['orders', 'order1', 'orders/order1'],
  ['orders', 'Za8-_.~', 'orders/Za8-_.~'],
  ['orders', 'order#1', 'orders/order%231'],
  ['orders', 'order?1', 'orders/order%3F1'],
  ['orders', 'order?updateMask.fieldPaths=x', 'orders/order%3FupdateMask.fieldPaths%3Dx'],
  ['orders', '100%', 'orders/100%25'],
  ['orders', 'order%231', 'orders/order%25231'],
  ['orders', 'order 1', 'orders/order%201'],
  ['orders', 'žluť-注文', 'orders/%C5%BElu%C5%A5-%E6%B3%A8%E6%96%87'],
  ['orders', 'a;b&c=d:e@f+g', 'orders/a%3Bb%26c%3Dd%3Ae%40f%2Bg'],
  ['users/anna/orders', 'order1', 'users/anna/orders/order1'],
  ['users/anna#2/orders?', 'a#b', 'users/anna%232/orders%3F/a%23b'],
];

describe.each(NAMES)('collection "%s", document "%s"', (collection_path, document_id, path) => {
  const opts = { collection_path, document_id };
  const name = `${ROOT}/${collection_path}/${document_id}`;
  const beside = `${ROOT}/${collection_path}/order`;

  beforeEach(() => {
    documents.set(name, { state: { stringValue: 'open' }, kept: { stringValue: 'yes' } });
    documents.set(beside, { state: { stringValue: 'other' } });
  });

  afterEach(() => {
    // the other document of the collection is unchanged
    expect(documents.get(beside)).toEqual({ state: { stringValue: 'other' } });
  });

  it('is read', async () => {
    const result = await run(GetFirestoreDocument, opts);
    expect(targets()).toEqual([`GET ${ROOT}/${path}`]);
    expect(result).toMatchObject({ document_id, data: { state: 'open', kept: 'yes' } });
  });

  it('is created', async () => {
    documents.delete(name);
    const result = await run(CreateFirestoreDocument, { ...opts, data: { state: 'new' } });
    expect(targets()).toEqual([`PATCH ${ROOT}/${path}`]);
    expect(result).toMatchObject({ document_id, path: `${collection_path}/${document_id}` });
    expect(documents.get(name)).toEqual({ state: { stringValue: 'new' } });
  });

  it('is updated with a mask', async () => {
    await run(UpdateFirestoreDocument, { ...opts, data: { state: 'closed', 'a b': 1 } });
    expect(targets()).toEqual([
      `GET ${ROOT}/${path}`,
      `PATCH ${ROOT}/${path}?updateMask.fieldPaths=state&updateMask.fieldPaths=a%20b`,
    ]);
    expect(documents.get(name)).toEqual({
      state: { stringValue: 'closed' },
      'a b': { integerValue: '1' },
      kept: { stringValue: 'yes' },
    });
  });

  it('is replaced without a mask', async () => {
    await run(UpdateFirestoreDocument, { ...opts, data: { state: 'closed' }, merge: false });
    expect(targets()).toEqual([`GET ${ROOT}/${path}`, `PATCH ${ROOT}/${path}`]);
    expect(documents.get(name)).toEqual({ state: { stringValue: 'closed' } });
  });

  it('is deleted', async () => {
    await run(DeleteFirestoreDocument, opts);
    expect(targets().pop()).toBe(`DELETE ${ROOT}/${path}`);
    expect(documents.has(name)).toBe(false);
  });
});

it('creates a document with a generated ID in a subcollection', async () => {
  const result = await run(CreateFirestoreDocument, {
    collection_path: 'users/anna#2/orders',
    data: { state: 'new' },
  });
  expect(targets()).toEqual([`POST ${ROOT}/users/anna%232/orders`]);
  expect(result.document_id).toBe('generated');
});

describe('names that Firestore does not allow', () => {
  const actions = [
    GetFirestoreDocument,
    CreateFirestoreDocument,
    UpdateFirestoreDocument,
    DeleteFirestoreDocument,
  ];

  it.each(['a/b', 'a/lines/b', '/', '.', '..'])('the document ID "%s" is refused', async (id) => {
    for (const action of actions) {
      await expect(
        run(action, { collection_path: 'orders', document_id: id, data: { state: 'x' } })
      ).rejects.toThrow(
        /"document_id" needs an ID; .*(contains a slash; put the path of the subcollection|is not one|has a part)/
      );
    }
    expect(requests).toEqual([]);
  });

  it.each(['orders/a', 'orders//lines', 'orders/', '/'])(
    'the collection "%s", which is not the path of one, is refused',
    async (path) => {
      for (const action of [...actions, ListFirestoreDocuments, QueryFirestoreDocuments]) {
        await expect(
          run(action, { collection_path: path, document_id: 'a', data: { state: 'x' } })
        ).rejects.toThrow('"collection_path" must be the ID of a collection');
      }
      expect(requests).toEqual([]);
    }
  );

  it.each(['orders/a/..', 'orders/./lines'])('the collection "%s" is refused', async (path) => {
    for (const action of actions) {
      await expect(
        run(action, { collection_path: path, document_id: 'a', data: { state: 'x' } })
      ).rejects.toThrow('"collection_path" needs an ID; ');
    }
    expect(requests).toEqual([]);
  });
});

describe('the other requests', () => {
  const parent = { parent_document_path: 'users/anna#2' };
  const below = `${ROOT}/users/anna%232`;
  const opts = { project_id: 'p', collection_path: 'users/anna#2/orders?' };

  it.each<[string, () => Promise<any>, string]>([
    [
      'get_collection',
      () => run(GetFirestoreCollection, { collection_id: 'a#b', ...parent }),
      'runQuery',
    ],
    ['list_collections', () => run(ListFirestoreCollections, parent), 'listCollectionIds'],
    [
      'the lookup of collection IDs',
      async () =>
        getFirestoreCollectionIdAllowedValues({ ...context, opts: { ...opts, ...parent } } as any),
      'listCollectionIds',
    ],
    [
      'the lookup of collection paths',
      async () =>
        getFirestoreCollectionPathAllowedValues({
          ...context,
          opts: { ...opts, ...parent },
        } as any),
      'listCollectionIds',
    ],
  ])('%s encodes the path of the parent document', async (_name, call, operation) => {
    await call();
    expect(targets()).toEqual([`POST ${below}:${operation}`]);
  });

  it.each<[string, () => Promise<any>]>([
    ['list_documents', () => run(ListFirestoreDocuments, opts)],
    ['query_documents', () => run(QueryFirestoreDocuments, { ...opts, limit: 1 })],
    [
      'the trigger',
      async () => FirestoreNewDocumentTrigger.get_example_event_data!({ ...context, opts } as any),
    ],
    [
      'the lookup of fields',
      async () => getFirestoreCollectionFieldAllowedValues({ ...context, opts } as any),
    ],
    [
      'the lookup of documents',
      async () => getFirestoreDocumentIdAllowedValues({ ...context, opts } as any),
    ],
  ])('%s asks for the collection below its parent document', async (_name, call) => {
    await call();
    expect(targets()).toEqual([`POST ${below}:runQuery`]);
    expect(requests[0].body.structuredQuery.from).toEqual([{ collectionId: 'orders?' }]);
  });

  it.each([ListFirestoreDocuments, QueryFirestoreDocuments])(
    'a collection of the first level is read from the root, and its documents are given',
    async (action) => {
      const result = await run(action, { collection_path: 'orders' });
      expect(targets()).toEqual([`POST ${ROOT}:runQuery`]);
      expect(requests[0].body.structuredQuery.from).toEqual([{ collectionId: 'orders' }]);
      expect(result).toMatchObject({
        count: 1,
        documents: [{ document_id: 'a%23b', path: 'orders/a%23b', data: { state: 'open' } }],
      });
    }
  );

  it('a name in an answer is given as it is', async () => {
    const result = await run(ListFirestoreDocuments, opts);
    expect(result.documents[0]).toMatchObject({ document_id: 'a%23b', path: 'orders/a%23b' });
  });

  it('the project is one encoded name in every request', async () => {
    const project = {
      project_id: 'p#1/x',
      output_uri_prefix: 'gs://b',
      input_uri_prefix: 'gs://b',
    };
    await run(BackupFirestoreToGCS, project);
    await run(RestoreFirestoreFromGCS, project);
    await run(ListFirestoreCollections, project);
    const database = '/v1/projects/p%231%2Fx/databases/(default)';
    expect(targets()).toEqual([
      `POST ${database}:exportDocuments`,
      `POST ${database}:importDocuments`,
      `POST ${database}/documents:listCollectionIds`,
    ]);
  });
});
