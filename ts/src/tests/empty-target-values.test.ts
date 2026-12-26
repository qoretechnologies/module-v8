// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import * as adminApiClient from '@shopify/admin-api-client';
import axios from 'axios';
import createFirestoreApp from '../apps/firestore';
import createGoogleAdsApp from '../apps/google-ads';
import createShopifyApp from '../apps/shopify';
import createZoomApp from '../apps/zoom';

// A value that chooses what is changed is an error when it is empty or unknown, and never stands for something else

const mockShopifyRequest = jest.fn();
jest.mock('@shopify/admin-api-client', () => ({
  createAdminApiClient: jest.fn(() => ({ request: mockShopifyRequest })),
}));

const find = (app: any, name: string): any => {
  const found = app.actions.find((entry: any) => entry.action === name);
  if (!found) {
    throw new Error(`no action ${name}`);
  }
  return found;
};

describe('Firestore: update a document', () => {
  let requests: { method: string; query: string; body: any }[];

  beforeEach(() => {
    requests = [];
    jest.spyOn(global, 'fetch').mockImplementation(async (input: any, init?: any) => {
      requests.push({
        method: init?.method ?? 'GET',
        query: new URL(String(input)).search,
        body: init?.body && JSON.parse(init.body),
      });
      return new Response(JSON.stringify({ name: 'd', fields: {} }), {
        headers: { 'Content-Type': 'application/json' },
      });
    });
    // the client sends a change with axios
    jest.spyOn(axios, 'patch').mockImplementation(async (url: string, body: any) => {
      requests.push({ method: 'PATCH', query: new URL(url).search, body });
      return { status: 200, headers: {}, data: { name: 'd', fields: {} } };
    });
  });
  afterEach(() => jest.restoreAllMocks());

  const run = (opts: any) =>
    find(createFirestoreApp('en'), 'update_document').api_function(
      { project_id: 'p', collection_path: 'c', document_id: 'd', ...opts },
      {},
      { conn_opts: { token: 't' } }
    );
  const changes = () => requests.filter(({ method }) => method !== 'GET');

  it.each([
    ['no field', { data: {} }, /At least one field/],
    ['no field, with merge', { data: {}, merge: true, additional_data: {} }, /At least one field/],
    ['null as merge', { data: { a: 1 }, merge: null }, /"merge" must be true or false/],
    ['a text as merge', { data: { a: 1 }, merge: '' }, /"merge" must be true or false/],
  ])('changes nothing with %s', async (_name, opts, message) => {
    await expect(run(opts)).rejects.toThrow(message);
    expect(changes()).toEqual([]);
  });

  it.each([
    ['a field', { data: { a: '' } }, '?updateMask.fieldPaths=a'],
    ['only additional data', { data: {}, additional_data: { b: 1 } }, '?updateMask.fieldPaths=b'],
    ['no merge and a field', { data: { a: 1 }, merge: false }, ''],
    ['no merge and no field, an empty document', { data: {}, merge: false }, ''],
  ])('changes the document with %s', async (_name, opts, query) => {
    await run(opts);
    expect(changes()).toMatchObject([{ method: 'PATCH', query }]);
  });
});

describe('Google Ads: update a keyword', () => {
  const run = (opts: any) =>
    find(createGoogleAdsApp('en'), 'update_keyword').api_function(
      { customer_id: '1', ad_group_id: '2', criterion_id: '3', ...opts },
      {},
      { conn_opts: { token: 't' }, opts: { customer_id: '1' } }
    );
  let sent: any[];

  beforeEach(() => {
    sent = [];
    jest.spyOn(global, 'fetch').mockImplementation(async (_input: any, init?: any) => {
      sent.push(JSON.parse(init.body).mutateOperations[0].adGroupCriterionOperation);
      return new Response('{}', { headers: { 'Content-Type': 'application/json' } });
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it.each(['', '   ', 'enabled', 'DELETED', 'toString'])(
    'refuses the status %j',
    async (status) => {
      await expect(run({ status })).rejects.toThrow(/one of ENABLED, PAUSED, REMOVED/);
      await expect(run({ status, cpc_bid: 1 })).rejects.toThrow(/one of ENABLED, PAUSED, REMOVED/);
      expect(sent).toEqual([]);
    }
  );

  it.each(['ENABLED', 'PAUSED', 'REMOVED'])('sends the status %s', async (status) => {
    await run({ status });
    expect(sent).toMatchObject([{ update: { status }, updateMask: 'status' }]);
  });

  it('sends no status if none is given', async () => {
    await run({ cpc_bid: 1 });
    expect(sent).toMatchObject([{ updateMask: 'cpcBidMicros' }]);
    expect(sent[0].update).not.toHaveProperty('status');
  });
});

describe('Shopify: create a fulfillment', () => {
  const run = (opts: any) =>
    find(createShopifyApp('en'), 'create-fulfillment').api_function(
      { fulfillmentOrderId: '1', ...opts },
      {},
      { conn_opts: { token: 't', shop: 's' } }
    );
  const sent = () =>
    mockShopifyRequest.mock.calls[0][1].variables.fulfillment.lineItemsByFulfillmentOrder;

  beforeEach(() =>
    mockShopifyRequest.mockReset().mockResolvedValue({
      data: { fulfillmentCreateV2: { fulfillment: { id: 'f' }, userErrors: [] } },
    })
  );

  it.each([[[]], [null]])('refuses the list %j', async (fulfillmentOrderLineItems) => {
    await expect(run({ fulfillmentOrderLineItems })).rejects.toThrow(/list of line items is empty/);
    expect(adminApiClient.createAdminApiClient).not.toHaveBeenCalled();
    expect(mockShopifyRequest).not.toHaveBeenCalled();
  });

  it('fulfills all items without a list', async () => {
    await run({});
    expect(sent()).toEqual([{ fulfillmentOrderId: 'gid://shopify/FulfillmentOrder/1' }]);
  });

  it('fulfills the items of the list', async () => {
    await run({ fulfillmentOrderLineItems: [{ id: '5', quantity: 2 }] });
    expect(sent()[0].fulfillmentOrderLineItems).toEqual([
      { id: 'gid://shopify/FulfillmentOrderLineItem/5', quantity: 2 },
    ]);
  });
});

describe.each(['meetingDelete', 'meetingUpdate', 'webinarDelete', 'webinarUpdate'])(
  'Zoom: %s',
  (name) => {
    const convert = (request: any) =>
      find(createZoomApp('en'), name).request_data_converter(request, {});

    it.each(['', '   ', null, undefined])('refuses the occurrence ID %j', (occurrence_id) => {
      expect(() => convert({ query: { occurrence_id } })).toThrow(/occurrence ID is empty/);
    });

    it.each([
      [undefined],
      [{}],
      [{ body: { topic: '' } }],
      [{ query: { occurrence_id: '1648194360000' } }],
      [{ query: { occurrence_id: 1648194360000 } }],
      [{ query: { schedule_for_reminder: false } }],
    ])('sends %j as it is', (request) => {
      expect(convert(request)).toEqual(request);
    });
  }
);

it.each(['meetingDelete', 'webinarDelete'])('the text of %s names the whole series', (name) => {
  expect(find(createZoomApp('en'), name).desc).toMatch(
    /(whole|entire recurring) series (is|will be) deleted/
  );
});
