// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import { composePipedriveSchemas, normalizeSchema, appContract, schemaCompatibilityDigest } from '../schema-cache/apps';
import { fetchPipedrivePaginatedRecords, pipedriveApiClient, pipedriveRecordPages } from '../apps/pipedrive/helpers/client';
import { pipedriveRecordBody, pipedriveTablePath } from '../apps/pipedrive/helpers/record-based/constants';
import { searchPipedriveRecords } from '../apps/pipedrive/helpers/record-based/search-records';
import { createPipedriveRecords } from '../apps/pipedrive/helpers/record-based/create-records';
import { updatePipedriveRecords } from '../apps/pipedrive/helpers/record-based/update-records';
import { getPipedriveDealRecordType } from '../apps/pipedrive/helpers/record-based/get-deal-record-type';
import { getPipedrivePersonRecordType } from '../apps/pipedrive/helpers/record-based/get-person-record-type';
import { getPipedriveAttendeeAllowedValues } from '../apps/pipedrive/helpers/get-attendee-allowed-values';
import appCompatibility from '../schema-cache/app-compatibility.json';

function bundle(): Record<string, any> {
  return Object.fromEntries(['v1', 'v2'].map(version => {
    const prefix = version === 'v1' ? '/v1' : '/api/v2';
    const paths: Record<string, any> = {};
    for (const op of appContract('pipedrive').operations.filter(op => op.path.startsWith(prefix + '/'))) {
      (paths[op.path.slice(prefix.length)] ||= {})[op.method] = {
        security: [{ key: [], token: [] }],
        responses: { '200': { description: 'Synthetic response', content: { 'application/json': {
          schema: { $ref: '#/components/schemas/Record' },
        } } } },
      };
    }
    return [version, { openapi: '3.0.1', info: { title: 'Synthetic provider', version: '1' },
      servers: [{ url: `https://api.pipedrive.com${prefix}` }], paths,
      components: { schemas: { Record: { type: 'object', properties: { id: { type: version === 'v1' ? 'string' : 'integer' } } } },
        securitySchemes: { key: { type: 'apiKey', in: 'query', name: 'key' }, token: { type: 'apiKey', in: 'query', name: 'token' } } },
    }];
  }));
}


/** Pipedrive's answer to each creation: the created record; the creation sends its requests with fetch() */
const mockCreation = (record: object) =>
  jest
    .spyOn(global, 'fetch')
    .mockImplementation(async () => new Response(JSON.stringify({ success: true, data: record }), { status: 201 }));

/** The address and the body of the first creation */
const getCreation = (post: jest.SpiedFunction<typeof fetch>) => {
  const [url, init] = post.mock.calls[0];
  return { url: String(url), body: JSON.parse(String(init?.body)) };
};

describe('Pipedrive API migration', () => {
  afterEach(() => jest.restoreAllMocks());
  const ctx = { conn_opts: { token: 'synthetic-token' } };
  const reply = (data: unknown[], additional_data: object = {}) => ({ data: { data, additional_data } });

  it('retains all identities, versioned routes, independent references and AND security', () => {
    const input = bundle();
    const original = structuredClone(input);
    const doc = normalizeSchema('pipedrive', input);
    expect(input).toEqual(original);
    expect(appContract('pipedrive').actions).toHaveLength(47);
    for (const op of appContract('pipedrive').operations) {
      expect(doc.paths[op.path][op.method].operationId).toBe(op.operationId);
    }
    expect(doc.paths['/api/v2/deals/{id}'].patch).toBeDefined();
    expect(doc.paths['/v1/notes/{id}'].put).toBeDefined();
    expect(doc.paths['/v1/leads/{id}'].patch).toBeDefined();
    expect(doc.paths['/api/v2/deals'].get.security).toEqual([{ v2_key: [], v2_token: [] }]);
    expect(doc.paths['/v1/leads'].get.responses['200'].content['application/json'].schema.$ref)
      .toBe('#/components/schemas/v1_Record');
    expect(doc.components.schemas.v1_Record.properties.id.type).toBe('string');
    expect(doc.components.schemas.v2_Record.properties.id.type).toBe('integer');
  });

  it('rejects missing generations, operations, remote references and changed servers', () => {
    const mutations = [
      (d: any) => { delete d.v2; },
      (d: any) => { d.extra = {}; },
      (d: any) => { delete d.v2.paths['/deals']; },
      (d: any) => { d.v2.servers[0].url = 'https://example.invalid'; },
      (d: any) => { d.v2.paths['/deals'].servers = [{ url: 'https://example.invalid' }]; },
      (d: any) => { d.v2.components.schemas.Record.$ref = 'https://example.invalid/schema'; },
    ];
    for (const mutate of mutations) {
      const input = bundle(); mutate(input);
      expect(() => normalizeSchema('pipedrive', input)).toThrow(/APP-SCHEMA-/);
    }
    expect(() => composePipedriveSchemas(null)).toThrow(/INVALID/);
  });

  it('preserves optional nullable lead archive reasons in request and response schemas', () => {
    const input = bundle();
    const previous = schemaCompatibilityDigest(normalizeSchema('pipedrive', input));
    const field = { type: 'string', nullable: true, description: 'Synthetic archive explanation' };
    const lead = { type: 'object', properties: { archive_reason: field } };
    input.v1.paths['/leads/{id}'].patch.requestBody = {
      content: { 'application/json': { schema: structuredClone(lead) } },
    };
    for (const [route, method] of [['/leads', 'get'], ['/leads', 'post'], ['/leads/{id}', 'get'],
      ['/leads/{id}', 'patch']]) {
      input.v1.paths[route][method].responses['200'].content['application/json'] = {
        schema: structuredClone(lead), example: { archive_reason: null },
      };
    }
    const original = structuredClone(input);
    const doc = normalizeSchema('pipedrive', input);
    expect(input).toEqual(original);
    expect(doc.paths['/v1/leads/{id}'].patch.requestBody.content['application/json'].schema).toEqual(lead);
    for (const [route, method] of [['/v1/leads', 'get'], ['/v1/leads', 'post'], ['/v1/leads/{id}', 'get'],
      ['/v1/leads/{id}', 'patch']]) {
      expect(doc.paths[route][method].responses['200'].content['application/json'])
        .toEqual({ schema: lead, example: { archive_reason: null } });
    }
    const reviewed = schemaCompatibilityDigest(doc);
    expect(reviewed).not.toBe(previous);
    for (const change of [
      (schema: Record<string, any>) => { schema.properties.archive_reason.type = 'integer'; },
      (schema: Record<string, any>) => { schema.properties.archive_reason.nullable = false; },
      (schema: Record<string, any>) => { schema.required = ['archive_reason']; },
      (schema: Record<string, any>) => { delete schema.properties.archive_reason; },
    ]) {
      const changed = structuredClone(doc);
      change(changed.paths['/v1/leads/{id}'].patch.requestBody.content['application/json'].schema);
      expect(schemaCompatibilityDigest(changed)).not.toBe(reviewed);
    }
  });

  // The revision published on 2026-10-07 documents the bounds of the v2 list operations' `limit`
  // parameter; the client has enforced the same bounds all along.
  it('preserves the published limit bounds of v2 list operations, which the client enforces', async () => {
    const input = bundle();
    const previous = schemaCompatibilityDigest(normalizeSchema('pipedrive', input));
    const lists = ['/activities', '/deals', '/organizations', '/persons', '/projects', '/tasks'];
    const limit = { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 500 } };
    for (const route of lists) {
      input.v2.paths[route].get.parameters = [structuredClone(limit)];
    }
    const original = structuredClone(input);
    const doc = normalizeSchema('pipedrive', input);
    expect(input).toEqual(original);
    for (const route of lists) {
      expect(doc.paths['/api/v2' + route].get.parameters).toEqual([limit]);
    }
    const reviewed = schemaCompatibilityDigest(doc);
    expect(reviewed).not.toBe(previous);
    for (const change of [
      (schema: Record<string, any>) => { schema.maximum = 1000; },
      (schema: Record<string, any>) => { delete schema.minimum; },
      (schema: Record<string, any>) => { schema.type = 'string'; },
    ]) {
      const changed = structuredClone(doc);
      change(changed.paths['/api/v2/deals'].get.parameters[0].schema);
      expect(schemaCompatibilityDigest(changed)).not.toBe(reviewed);
    }
    for (const outside of [0, 501]) {
      await expect(fetchPipedrivePaginatedRecords({ token: 'test', path: 'deals', limit: outside, maxResults: 1 }))
        .rejects.toThrow('Invalid Pipedrive pagination limits');
    }
  });

  // The revision published on 2026-10-11 types the `ids` of the v2 list operations as integers, which they are
  // in every record; they were documented as strings.
  it('types the ids of v2 list operations as integers', () => {
    const lists = ['/activities', '/deals', '/organizations', '/persons'];
    const ids = (type: string) => ({ in: 'query', name: 'ids', style: 'form', explode: false,
      schema: { type: 'array', uniqueItems: true, maxItems: 100, items: { type } } });
    const withIds = (type: string) => {
      const input = bundle();
      for (const route of lists) {
        input.v2.paths[route].get.parameters = [ids(type)];
      }
      return input;
    };
    const previous = schemaCompatibilityDigest(normalizeSchema('pipedrive', withIds('string')));
    const input = withIds('integer');
    const original = structuredClone(input);
    const doc = normalizeSchema('pipedrive', input);
    expect(input).toEqual(original);
    for (const route of lists) {
      expect(doc.paths['/api/v2' + route].get.parameters).toEqual([ids('integer')]);
    }
    const reviewed = schemaCompatibilityDigest(doc);
    expect(reviewed).not.toBe(previous);
    for (const change of [
      (parameter: Record<string, any>) => { parameter.schema.items.type = 'string'; },
      (parameter: Record<string, any>) => { parameter.schema.maxItems = 500; },
      (parameter: Record<string, any>) => { parameter.explode = true; },
    ]) {
      const changed = structuredClone(doc);
      change(changed.paths['/api/v2/persons'].get.parameters[0]);
      expect(schemaCompatibilityDigest(changed)).not.toBe(reviewed);
    }
  });

  // The 2026-10-11 revision documents more lead sort fields (ex: label_ids, value, custom fields) and no longer
  // restricts the sort to an enumeration of nine of them.
  it('accepts every documented lead sort field', async () => {
    const sort = (values?: string[]) => ({ in: 'query', name: 'sort', schema: {
      type: 'string', ...(values ? { enum: values } : {}) } });
    const withSort = (values?: string[]) => {
      const input = bundle();
      input.v1.paths['/leads'].get.parameters = [sort(values)];
      return input;
    };
    const previous = schemaCompatibilityDigest(normalizeSchema('pipedrive', withSort(['id', 'title'])));
    const doc = normalizeSchema('pipedrive', withSort());
    expect(doc.paths['/v1/leads'].get.parameters).toEqual([sort()]);
    expect(schemaCompatibilityDigest(doc)).not.toBe(previous);
    // a record search sorts leads by a field outside the former enumeration
    const get = jest.spyOn(QorusRequest, 'get').mockResolvedValue(reply([]));
    const iterator = await searchPipedriveRecords(ctx, undefined, { table: 'leads',
      orderBy: { column: 'label_ids', ascending: false } });
    expect(await iterator(ctx, 1)).toBeNull();
    expect(get.mock.calls[0][0]).toMatchObject({ path: '/v1/leads', params: { sort: 'label_ids DESC' } });
  });

  // The 2026-10-11 revision declares the deal of a note directly instead of as the only member of an allOf;
  // both describe the same nullable object with the deal's title.
  it('keeps the deal of a note as a nullable object with its title', () => {
    const title = { type: 'string', description: 'The title of the deal this note is attached to' };
    const direct = { type: 'object', nullable: true, description: 'The deal this note is attached to',
      properties: { title } };
    const composed = { type: 'object', nullable: true, allOf: [{ type: 'object',
      description: 'The deal this note is attached to', properties: { title } }] };
    const withDeal = (deal: Record<string, any>) => {
      const input = bundle();
      for (const [route, method] of [['/notes', 'get'], ['/notes', 'post'], ['/notes/{id}', 'get'],
        ['/notes/{id}', 'put']]) {
        input.v1.paths[route][method].responses['200'].content['application/json'].schema = {
          type: 'object', properties: { data: { type: 'object', properties: { deal: structuredClone(deal) } } },
        };
      }
      return input;
    };
    const previous = schemaCompatibilityDigest(normalizeSchema('pipedrive', withDeal(composed)));
    const doc = normalizeSchema('pipedrive', withDeal(direct));
    for (const [route, method] of [['/v1/notes', 'get'], ['/v1/notes', 'post'], ['/v1/notes/{id}', 'get'],
      ['/v1/notes/{id}', 'put']]) {
      expect(doc.paths[route][method].responses['200'].content['application/json'].schema.properties.data
        .properties.deal).toEqual(direct);
    }
    const reviewed = schemaCompatibilityDigest(doc);
    expect(reviewed).not.toBe(previous);
    const changed = structuredClone(doc);
    changed.paths['/v1/notes'].get.responses['200'].content['application/json'].schema.properties.data.properties
      .deal.nullable = false;
    expect(schemaCompatibilityDigest(changed)).not.toBe(reviewed);
  });

  // The revision published on 2026-10-24 changes only operations that the catalogue does not support: v1 mail
  // threads and messages (nullable parties, drafts and timestamps; archived_flag becomes a nullable integer) and the
  // prices of v2 product variations (typed items instead of untyped objects). The snapshot stays the same.
  it('keeps the snapshot when only unsupported operations change', () => {
    const archived = (revised: boolean) => revised
      ? { type: 'integer', nullable: true, enum: [0, 1], description: 'Whether the mail thread is archived' }
      : { allOf: [{ title: 'numberBooleanDefault0', type: 'number', default: 0, enum: [0, 1] }],
        description: 'Whether the mail thread is archived' };
    const thread = (revised: boolean) => ({ type: 'object', properties: { archived_flag: archived(revised),
      snippet_sent: { type: 'string', ...(revised ? { nullable: true } : {}) } } });
    const prices = (revised: boolean) => ({ type: 'array', items: revised
      ? { title: 'ProductVariationPrice', allOf: [{ type: 'object', properties: { product_variation_id:
        { type: 'integer' } } }, { title: 'BaseProductVariationPrice', type: 'object', properties: {
        price: { type: 'number' }, currency: { type: 'string' } } }] }
      : { type: 'object' } });
    const response = (schema: Record<string, any>) => ({ '200': { description: 'Synthetic response',
      content: { 'application/json': { schema } } } });
    const withRevision = (revised: boolean) => {
      const input = bundle();
      input.v1.paths['/mailbox/mailThreads/{id}'] = {
        get: { responses: response(thread(revised)) },
        put: { requestBody: { content: { 'application/x-www-form-urlencoded': { schema: { type: 'object',
          properties: { deal_id: { type: 'integer', ...(revised ? { nullable: true } : {}) } } } } } },
        responses: response(thread(revised)) },
      };
      input.v2.paths['/products/{id}/variations'] = {
        get: { responses: response({ type: 'object', properties: { prices: prices(revised) } }) },
      };
      return input;
    };
    const previousInput = withRevision(false);
    const revisedInput = withRevision(true);
    expect(revisedInput).not.toEqual(previousInput);
    const previous = normalizeSchema('pipedrive', previousInput);
    const doc = normalizeSchema('pipedrive', revisedInput);
    expect(doc.paths).not.toHaveProperty(['/v1/mailbox/mailThreads/{id}']);
    expect(doc.paths).not.toHaveProperty(['/api/v2/products/{id}/variations']);
    expect(JSON.stringify(doc)).toBe(JSON.stringify(previous));
    const reviewed = schemaCompatibilityDigest(doc);
    expect(reviewed).toBe(schemaCompatibilityDigest(previous));
    // the same change in a supported operation changes the supported surface
    const supported = structuredClone(revisedInput);
    supported.v1.paths['/leads/{id}'].get.responses = response(thread(true));
    expect(schemaCompatibilityDigest(normalizeSchema('pipedrive', supported))).not.toBe(reviewed);
  });

  // The 2026-11-06 revision adds optional nullable marketing fields to deal creation and updates;
  // origin_id is accepted only when creating a deal.
  it('preserves optional nullable deal marketing fields without changing responses or routes', () => {
    const input = bundle();
    const fields = {
      channel: { type: 'integer', nullable: true, description: 'Synthetic marketing channel' },
      channel_id: { type: 'string', nullable: true, description: 'Synthetic channel identifier' },
      origin_id: { type: 'string', nullable: true, description: 'Synthetic origin identifier' },
    };
    for (const [route, method] of [['/deals', 'post'], ['/deals/{id}', 'patch']]) {
      input.v2.paths[route][method].requestBody = { content: { 'application/json': { schema: {
        type: 'object', properties: { title: { type: 'string' } },
        ...(method === 'post' ? { required: ['title'] } : {}),
      } } } };
    }
    const previous = normalizeSchema('pipedrive', input);
    for (const [route, method] of [['/deals', 'post'], ['/deals/{id}', 'patch']]) {
      Object.assign(input.v2.paths[route][method].requestBody.content['application/json'].schema.properties,
        method === 'post' ? fields : { channel: fields.channel, channel_id: fields.channel_id });
    }
    const original = structuredClone(input);
    const doc = normalizeSchema('pipedrive', input);
    expect(input).toEqual(original);
    expect(Object.keys(doc.paths)).toEqual(Object.keys(previous.paths));
    for (const [route, method] of [['/api/v2/deals', 'post'], ['/api/v2/deals/{id}', 'patch']]) {
      const operation = doc.paths[route][method];
      const schema = operation.requestBody.content['application/json'].schema;
      expect(schema.properties.channel).toEqual(fields.channel);
      expect(schema.properties.channel_id).toEqual(fields.channel_id);
      expect(schema.required).toEqual(method === 'post' ? ['title'] : undefined);
      expect(schema.properties.origin_id).toEqual(method === 'post' ? fields.origin_id : undefined);
      expect(operation.responses).toEqual(previous.paths[route][method].responses);
      expect(operation.security).toEqual(previous.paths[route][method].security);
      expect(operation.operationId).toBe(previous.paths[route][method].operationId);
    }
    const reviewed = schemaCompatibilityDigest(doc);
    expect(reviewed).not.toBe(schemaCompatibilityDigest(previous));
    for (const change of [
      (schema: Record<string, any>) => { schema.properties.channel.type = 'string'; },
      (schema: Record<string, any>) => { schema.properties.channel_id.nullable = false; },
      (schema: Record<string, any>) => { schema.required.push('origin_id'); },
      (schema: Record<string, any>) => { delete schema.properties.origin_id; },
    ]) {
      const changed = structuredClone(doc);
      change(changed.paths['/api/v2/deals'].post.requestBody.content['application/json'].schema);
      expect(schemaCompatibilityDigest(changed)).not.toBe(reviewed);
    }
  });

  // The 2026-11-25 revision adds optional email tracking consent enums to person requests and responses, and to the
  // include_fields values of the person read operations.
  it('preserves optional person email tracking consent enums without changing requirements or routes', () => {
    const input = bundle();
    const consent = ['no_preference_set', 'consent_given', 'consent_declined'];
    const field = (description: string) => ({ type: 'string', description, enum: [...consent] });
    const includeFields = (values: string[]) => ({ name: 'include_fields', in: 'query', required: false,
      schema: { type: 'array', items: { type: 'string', enum: values } }, style: 'form', explode: false });
    const people = [['/persons', 'get'], ['/persons', 'post'], ['/persons/{id}', 'get'], ['/persons/{id}', 'patch']];
    for (const [route, method] of people) {
      const op = input.v2.paths[route][method];
      op.responses['200'].content['application/json'].schema = { type: 'object', properties: {
        data: { type: 'object', properties: { name: { type: 'string' } } } } };
      if (method === 'post' || method === 'patch') {
        op.requestBody = { content: { 'application/json': { schema: {
          type: 'object', properties: { name: { type: 'string' } },
          ...(method === 'post' ? { required: ['name'] } : {}),
        } } } };
      } else {
        op.parameters = [includeFields(['marketing_status', 'smart_bcc_email'])];
      }
    }
    const previous = normalizeSchema('pipedrive', input);
    for (const [route, method] of people) {
      const op = input.v2.paths[route][method];
      Object.assign(op.responses['200'].content['application/json'].schema.properties.data.properties,
        { track_open: field('Synthetic open tracking consent'), track_click: field('Synthetic click tracking consent') });
      if (method === 'post' || method === 'patch') {
        Object.assign(op.requestBody.content['application/json'].schema.properties,
          { track_open: field('Synthetic open consent'), track_click: field('Synthetic click consent') });
      } else {
        op.parameters = [includeFields(['marketing_status', 'track_open', 'track_click', 'smart_bcc_email'])];
      }
    }
    const original = structuredClone(input);
    const doc = normalizeSchema('pipedrive', input);
    expect(input).toEqual(original);
    expect(Object.keys(doc.paths)).toEqual(Object.keys(previous.paths));
    for (const [route, method] of people) {
      const path = '/api/v2' + route;
      const operation = doc.paths[path][method];
      const prior = previous.paths[path][method];
      const data = operation.responses['200'].content['application/json'].schema.properties.data;
      for (const name of ['track_open', 'track_click']) {
        expect(data.properties[name]).toMatchObject({ type: 'string', enum: consent });
        expect(data.required ?? []).not.toContain(name);
      }
      if (method === 'post' || method === 'patch') {
        const schema = operation.requestBody.content['application/json'].schema;
        for (const name of ['track_open', 'track_click']) {
          expect(schema.properties[name]).toMatchObject({ type: 'string', enum: consent });
        }
        expect(schema.required).toEqual(method === 'post' ? ['name'] : undefined);
      } else {
        expect(operation.parameters.find((p: Record<string, any>) => p.name === 'include_fields').schema.items.enum)
          .toEqual(['marketing_status', 'track_open', 'track_click', 'smart_bcc_email']);
      }
      expect(operation.security).toEqual(prior.security);
      expect(operation.operationId).toBe(prior.operationId);
    }
    const reviewed = schemaCompatibilityDigest(doc);
    expect(reviewed).not.toBe(schemaCompatibilityDigest(previous));
    for (const change of [
      (schema: Record<string, any>) => { schema.properties.track_open.enum.pop(); },
      (schema: Record<string, any>) => { schema.properties.track_click.type = 'integer'; },
      (schema: Record<string, any>) => { schema.required.push('track_open'); },
      (schema: Record<string, any>) => { delete schema.properties.track_click; },
    ]) {
      const changed = structuredClone(doc);
      change(changed.paths['/api/v2/persons'].post.requestBody.content['application/json'].schema);
      expect(schemaCompatibilityDigest(changed)).not.toBe(reviewed);
    }
  });

  it('preserves activity custom-field selection, writes, and results across the four v2 operations', () => {
    const input = bundle();
    const fields = { type: 'object', additionalProperties: true };
    const activity = { type: 'object', properties: { custom_fields: fields } };
    const selection = [
      { in: 'query', name: 'custom_fields', style: 'form', explode: false,
        schema: { type: 'array', uniqueItems: true, maxItems: 15, items: { type: 'string' } } },
      { in: 'query', name: 'include_option_labels', schema: { type: 'boolean' } },
    ];
    const operations = [['/activities', 'get'], ['/activities', 'post'],
      ['/activities/{id}', 'get'], ['/activities/{id}', 'patch']];
    for (const [path, method] of operations) {
      const op = input.v2.paths[path][method];
      if (method === 'get') op.parameters = selection;
      else op.requestBody = { content: { 'application/json': { schema: activity } } };
      op.responses['200'].content['application/json'].schema = path === '/activities' && method === 'get'
        ? { type: 'array', items: activity } : activity;
    }
    const normalized = normalizeSchema('pipedrive', input);
    for (const [path, method] of operations) {
      const op = normalized.paths['/api/v2' + path][method];
      if (method === 'get') expect(op.parameters).toEqual(selection);
      else expect(op.requestBody.content['application/json'].schema).toEqual(activity);
      const result = op.responses['200'].content['application/json'].schema;
      expect(result.items ?? result).toEqual(activity);
    }
    const key = 'a'.repeat(40);
    expect(pipedriveRecordBody('activities', { [key]: null }, 'update')).toEqual({ custom_fields: { [key]: null } });
  });

  it('preserves integer deal probabilities and distinguishes create nullability from update nullability', () => {
    const input = bundle();
    const operations = [['/deals', 'get'], ['/deals', 'post'], ['/deals/{id}', 'get'], ['/deals/{id}', 'patch']];
    const probability = { type: 'integer' };
    const deal = { type: 'object', properties: { probability } };
    for (const [path, method] of operations) {
      const op = input.v2.paths[path][method];
      if (method !== 'get') {
        const field = method === 'post' ? { ...probability, nullable: true } : probability;
        op.requestBody = { content: { 'application/json': { schema: { properties: { probability: field } } } } };
      }
      op.responses['200'].content['application/json'].schema = path === '/deals' && method === 'get'
        ? { type: 'array', items: deal } : deal;
    }
    const normalized = normalizeSchema('pipedrive', input);
    for (const [path, method] of operations) {
      const op = normalized.paths['/api/v2' + path][method];
      const result = op.responses['200'].content['application/json'].schema;
      expect((result.items ?? result).properties.probability).toEqual(probability);
      if (method !== 'get') {
        expect(op.requestBody.content['application/json'].schema.properties.probability)
          .toEqual(method === 'post' ? { type: 'integer', nullable: true } : probability);
      }
    }
    // Since the 2026-12-09 revision an update also accepts null, which clears the probability, and both operations
    // bound it to a percentage.
    for (const operation of ['create', 'update'] as const) {
      for (const probability of [0, 1, 99, 100, null]) {
        expect(pipedriveRecordBody('deals', { probability }, operation)).toEqual({ probability });
      }
      for (const probability of [4.5, -1, 101, '50', true, NaN, Infinity, [50], {}]) {
        expect(() => pipedriveRecordBody('deals', { probability }, operation))
          .toThrow('Deal probability must be an integer from 0 to 100 or null');
      }
      expect(pipedriveRecordBody('deals', { title: 'Deal' }, operation)).toEqual({ title: 'Deal' });
    }
  });

  it('validates every deal probability before creating or updating any record', async () => {
    const post = mockCreation({ id: 1, title: 'A' });
    await expect(createPipedriveRecords(ctx, { title: ['A', 'B'], probability: [50, 101] }, { table: 'deals' }))
      .rejects.toThrow('Deal probability must be an integer from 0 to 100 or null');
    expect(post).not.toHaveBeenCalled();
    const patch = jest.spyOn(QorusRequest, 'patch').mockResolvedValue({ data: { data: { id: 1 } } });
    await expect(updatePipedriveRecords(ctx, { probability: -1 }, undefined, { table: 'deals' }))
      .rejects.toThrow('Deal probability must be an integer from 0 to 100 or null');
    expect(patch).not.toHaveBeenCalled();
    jest.spyOn(QorusRequest, 'get').mockResolvedValue(reply([{ id: 1 }]));
    await updatePipedriveRecords(ctx, { probability: null }, undefined, { table: 'deals' });
    expect(patch.mock.calls[0][0]).toMatchObject({ path: '/api/v2/deals/1', data: { probability: null } });
  });

  it('keeps the nullable create fields in the compatibility fingerprint', () => {
    const input = bundle();
    const createFields = {
      owner_id: { type: 'integer' }, pipeline_id: { type: 'integer' }, stage_id: { type: 'integer' },
      currency: { type: 'string' }, is_archived: { type: 'boolean' }, status: { type: 'string' },
      probability: { type: 'integer' }, lost_reason: { type: 'string' }, visible_to: { type: 'integer' },
      close_time: { type: 'string' }, won_time: { type: 'string' }, lost_time: { type: 'string' },
      expected_close_date: { type: 'string', format: 'date' }, label_ids: { type: 'array', items: { type: 'integer' } },
    };
    const properties = Object.fromEntries(Object.entries(createFields).map(([field, schema]) =>
      [field, { ...schema, nullable: true }]));
    input.v2.paths['/deals'].post.requestBody = {
      content: { 'application/json': { schema: { type: 'object', properties } } },
    };
    const doc = normalizeSchema('pipedrive', input);
    const actual = doc.paths['/api/v2/deals'].post.requestBody.content['application/json'].schema.properties;
    expect(actual).toEqual(properties);
    const digest = schemaCompatibilityDigest(doc);
    for (const field of Object.keys(createFields)) {
      delete actual[field].nullable;
      expect(schemaCompatibilityDigest(doc)).not.toBe(digest);
      actual[field].nullable = true;
    }
  });

  it('advertises integer deal probability even when the v1 field catalog reports a double', async () => {
    const get = jest.spyOn(QorusRequest, 'get').mockResolvedValue(reply([
      { key: 'probability', name: 'Probability', field_type: 'double' },
    ]));
    expect(await getPipedriveDealRecordType(ctx)).toMatchObject({ fields: { probability: { type: 'int' } } });
    expect(get.mock.calls[0][0].path).toBe('/v1/dealFields');
  });

  // The 2026-12-04 revision lets a person be created and updated with first_name and last_name instead of name; the
  // API refuses a mix of name and the name parts, which the schema cannot express, so name is no longer required.
  it('accepts optional person name parts and no longer requires name when creating a person', () => {
    const input = bundle();
    const people = [['/persons', 'post'], ['/persons/{id}', 'patch']];
    for (const [route, method] of people) {
      input.v2.paths[route][method].requestBody = { content: { 'application/json': { schema: {
        type: 'object', properties: { name: { type: 'string' }, email: { type: 'string' } },
        ...(method === 'post' ? { required: ['name'] } : {}),
      } } } };
    }
    const previous = normalizeSchema('pipedrive', input);
    const parts = { first_name: { type: 'string', description: 'Synthetic first name' },
      last_name: { type: 'string', description: 'Synthetic last name' } };
    for (const [route, method] of people) {
      const schema = input.v2.paths[route][method].requestBody.content['application/json'].schema;
      Object.assign(schema.properties, parts);
      delete schema.required;
    }
    const original = structuredClone(input);
    const doc = normalizeSchema('pipedrive', input);
    expect(input).toEqual(original);
    expect(Object.keys(doc.paths)).toEqual(Object.keys(previous.paths));
    for (const [route, method] of people) {
      const path = '/api/v2' + route;
      const operation = doc.paths[path][method];
      const prior = previous.paths[path][method];
      const schema = operation.requestBody.content['application/json'].schema;
      expect(schema.properties.first_name).toEqual(parts.first_name);
      expect(schema.properties.last_name).toEqual(parts.last_name);
      expect(schema.properties.name).toEqual({ type: 'string' });
      expect(schema.required).toBeUndefined();
      expect(operation.responses).toEqual(prior.responses);
      expect(operation.security).toEqual(prior.security);
      expect(operation.operationId).toBe(prior.operationId);
    }
    const reviewed = schemaCompatibilityDigest(doc);
    expect(reviewed).not.toBe(schemaCompatibilityDigest(previous));
    for (const change of [
      (schema: Record<string, any>) => { schema.required = ['name']; },
      (schema: Record<string, any>) => { schema.required = ['first_name', 'last_name']; },
      (schema: Record<string, any>) => { schema.properties.last_name.type = 'integer'; },
      (schema: Record<string, any>) => { delete schema.properties.first_name; },
    ]) {
      const changed = structuredClone(doc);
      change(changed.paths['/api/v2/persons'].post.requestBody.content['application/json'].schema);
      expect(schemaCompatibilityDigest(changed)).not.toBe(reviewed);
    }
  });

  it('accepts every reviewed Pipedrive revision, including the custom field format revision', () => {
    const fingerprints: string[] = appCompatibility.apps.pipedrive;
    expect(new Set(fingerprints).size).toBe(fingerprints.length);
    expect(fingerprints.slice(-5)).toEqual([
      '9b4969e36a9520377b6532e2fd246953fb1cf49e74b4a47f76ba297f014838c1',
      'b6e86650d1e355283772361c706719c9d65b102163666550f5a11b3f935056b3',
      'f1fad2cb12ca9037172ea7ee9f1db26ad17cc811fef06d352329a2435c90c3b8',
      'b2dc9ec3832736f8ea97e53a066491fc1390829694e1ad87b6610fc3247656c5',
      '9abd328851564b23530067615fdc68c5c5088940247dc3a596869102b544195c',
    ]);
  });

  // The 2026-12-08 revision documents that optional fields of the activity, person and project responses can be null
  // (as a person's birthday or a project's end date); requests, routes and the fields' types are unchanged.
  it('keeps optional response fields of activities, persons and projects nullable without changing requests', () => {
    const input = bundle();
    const fields: Record<string, Record<string, any>> = {
      activities: { subject: { type: 'string' }, due_date: { type: 'string', format: 'date' },
        attendees: { type: 'array', items: { type: 'object', properties: { person_id: { type: 'integer' } } } } },
      persons: { birthday: { type: 'string', format: 'date' }, org_id: { type: 'integer' } },
      projects: { description: { type: 'string' }, end_date: { type: 'string', format: 'date' } },
    };
    const operations = Object.keys(fields).flatMap(entity =>
      [[`/${entity}`, 'get'], [`/${entity}`, 'post'], [`/${entity}/{id}`, 'get'], [`/${entity}/{id}`, 'patch']]
        .map(([route, method]) => ({ entity, route, method })));
    const respond = (entity: string, nullable: boolean) => {
      const properties = structuredClone(fields[entity]);
      if (nullable) {
        for (const field of Object.values(properties)) {
          (field.items ? field.items.properties.person_id : field).nullable = true;
        }
      }
      return { '200': { description: 'Synthetic response', content: { 'application/json': { schema: {
        type: 'object', properties: { success: { type: 'boolean' }, data: { type: 'object', properties } },
      } } } } };
    };
    for (const { entity, route, method } of operations) {
      input.v2.paths[route][method].responses = respond(entity, false);
      if (method !== 'get') {
        input.v2.paths[route][method].requestBody = { content: { 'application/json': { schema: {
          type: 'object', properties: { name: { type: 'string' } } } } } };
      }
    }
    const previous = normalizeSchema('pipedrive', input);
    for (const { entity, route, method } of operations) {
      input.v2.paths[route][method].responses = respond(entity, true);
    }
    const original = structuredClone(input);
    const doc = normalizeSchema('pipedrive', input);
    expect(input).toEqual(original);
    expect(Object.keys(doc.paths)).toEqual(Object.keys(previous.paths));
    for (const { entity, route, method } of operations) {
      const path = '/api/v2' + route;
      const operation = doc.paths[path][method];
      const data = operation.responses['200'].content['application/json'].schema.properties.data;
      // optional: nothing becomes required, and each field keeps its type
      expect(data.required).toBeUndefined();
      for (const [name, field] of Object.entries<any>(fields[entity])) {
        const normalized = data.properties[name];
        expect(normalized.type).toBe(field.type);
        expect(field.items ? normalized.items.properties.person_id.nullable : normalized.nullable).toBe(true);
      }
      expect(operation.requestBody).toEqual(previous.paths[path][method].requestBody);
      expect(operation.security).toEqual(previous.paths[path][method].security);
      expect(operation.operationId).toBe(previous.paths[path][method].operationId);
    }
    const reviewed = schemaCompatibilityDigest(doc);
    expect(reviewed).not.toBe(schemaCompatibilityDigest(previous));
    // a field that is no longer nullable, or that changes its type, is a further change
    for (const change of [
      (data: Record<string, any>) => { data.properties.birthday.nullable = false; },
      (data: Record<string, any>) => { data.properties.org_id.type = 'string'; },
    ]) {
      const changed = structuredClone(doc);
      change(changed.paths['/api/v2/persons/{id}'].get.responses['200'].content['application/json'].schema
        .properties.data);
      expect(schemaCompatibilityDigest(changed)).not.toBe(reviewed);
    }
  });

  // The 2026-12-09 revision documents the bounds that Pipedrive enforces on activity, deal and person writes (lengths,
  // minimum ids, the time formats of an activity, the deal statuses and the probability percentage), lets optional
  // activity and person fields and an update's deal probability be cleared with null, and lets a deal list or deal
  // include next_activity_date; responses, routes, requiredness and types are unchanged.
  it('keeps the documented request bounds and nullability of activity, deal and person writes', () => {
    const input = bundle();
    const writes: Record<string, Record<string, any>> = {
      activities: {
        subject: { type: 'string' }, note: { type: 'string' }, public_description: { type: 'string' },
        due_time: { type: 'string' }, duration: { type: 'string' }, lead_id: { type: 'string', format: 'uuid' },
        deal_id: { type: 'integer' }, owner_id: { type: 'integer' }, priority: { type: 'integer' },
        busy: { type: 'boolean' }, attendees: { type: 'array', items: { type: 'object' } },
      },
      deals: { title: { type: 'string' }, lost_reason: { type: 'string' }, probability: { type: 'integer' },
        status: { type: 'string' } },
      persons: { name: { type: 'string' }, org_id: { type: 'integer' } },
    };
    const bounds: Record<string, Record<string, Record<string, any>>> = {
      activities: {
        subject: { minLength: 1, maxLength: 255, nullable: true }, note: { minLength: 1, maxLength: 100000, nullable: true },
        public_description: { maxLength: 10000, nullable: true },
        due_time: { pattern: '^(([01]?[0-9]|2[0-3]):[0-5][0-9])?$', nullable: true },
        duration: { pattern: '^([0-9]{1,4}:[0-5][0-9])?$', nullable: true },
        lead_id: { minLength: 36, maxLength: 36, nullable: true }, deal_id: { minimum: 1, nullable: true },
        owner_id: { minimum: 1 }, priority: { minimum: 1, nullable: true }, busy: { nullable: true },
        attendees: { nullable: true },
      },
      deals: { title: { minLength: 1, maxLength: 255 }, lost_reason: { maxLength: 255 },
        probability: { minimum: 0, maximum: 100 }, status: { enum: ['open', 'won', 'lost'] } },
      persons: { org_id: { minimum: 1, nullable: true } },
    };
    const include = (extra: string[]) => ({ name: 'include_fields', in: 'query', style: 'form', explode: false,
      schema: { type: 'array', items: { type: 'string', enum: ['first_won_time', ...extra, 'source_lead_id'] } } });
    const body = (properties: Record<string, any>) =>
      ({ content: { 'application/json': { schema: { type: 'object', required: [], properties } } } });
    const writeOperations = Object.keys(writes).flatMap(entity =>
      [[`/${entity}`, 'post'], [`/${entity}/{id}`, 'patch']].map(([route, method]) => ({ entity, route, method })));
    const revise = (reviewed: boolean) => {
      for (const { entity, route, method } of writeOperations) {
        const properties = structuredClone(writes[entity]);
        if (reviewed) {
          for (const [field, bound] of Object.entries(bounds[entity])) Object.assign(properties[field], bound);
        }
        // creation already accepted a null probability; an update now does too
        if (entity === 'deals' && (method === 'post' || reviewed)) properties.probability.nullable = true;
        input.v2.paths[route][method].requestBody = body(properties);
      }
      for (const route of ['/deals', '/deals/{id}']) {
        input.v2.paths[route].get.parameters = [include(reviewed ? ['next_activity_date'] : [])];
      }
    };
    revise(false);
    const previous = normalizeSchema('pipedrive', input);
    revise(true);
    const original = structuredClone(input);
    const doc = normalizeSchema('pipedrive', input);
    expect(input).toEqual(original);
    expect(Object.keys(doc.paths)).toEqual(Object.keys(previous.paths));
    for (const { entity, route, method } of writeOperations) {
      const path = '/api/v2' + route;
      const schema = doc.paths[path][method].requestBody.content['application/json'].schema;
      // nothing becomes required, each field keeps its type, and every bound reaches the request schema unchanged
      expect(schema.required).toEqual([]);
      for (const [field, written] of Object.entries<any>(writes[entity])) {
        expect(schema.properties[field].type).toBe(written.type);
        expect(schema.properties[field]).toMatchObject(bounds[entity][field] ?? {});
      }
      expect(schema.properties.probability?.nullable).toBe(entity === 'deals' ? true : undefined);
      expect(doc.paths[path][method].responses).toEqual(previous.paths[path][method].responses);
      expect(doc.paths[path][method].security).toEqual(previous.paths[path][method].security);
      expect(doc.paths[path][method].operationId).toBe(previous.paths[path][method].operationId);
    }
    for (const route of ['/deals', '/deals/{id}']) {
      expect(doc.paths['/api/v2' + route].get.parameters[0].schema.items.enum)
        .toEqual(['first_won_time', 'next_activity_date', 'source_lead_id']);
    }
    const reviewed = schemaCompatibilityDigest(doc);
    expect(reviewed).not.toBe(schemaCompatibilityDigest(previous));
    // loosening or dropping any bound, or an update probability that may no longer be cleared, is a further change
    const field = (changed: Record<string, any>, route: string, method: string, name: string) =>
      changed.paths['/api/v2' + route][method].requestBody.content['application/json'].schema.properties[name];
    for (const change of [
      (changed: Record<string, any>) => { delete field(changed, '/activities', 'post', 'due_time').pattern; },
      (changed: Record<string, any>) => { field(changed, '/activities/{id}', 'patch', 'subject').maxLength = 256; },
      (changed: Record<string, any>) => { field(changed, '/deals/{id}', 'patch', 'probability').maximum = 1000; },
      (changed: Record<string, any>) => { delete field(changed, '/deals/{id}', 'patch', 'probability').nullable; },
      (changed: Record<string, any>) => { field(changed, '/deals', 'post', 'status').enum.push('deleted'); },
      (changed: Record<string, any>) => { field(changed, '/persons', 'post', 'org_id').minimum = 0; },
      (changed: Record<string, any>) => { changed.paths['/api/v2/deals'].get.parameters[0].schema.items.enum.pop(); },
    ]) {
      const changed = structuredClone(doc);
      change(changed);
      expect(schemaCompatibilityDigest(changed)).not.toBe(reviewed);
    }
  });

  // The 2026-12-11 revision keeps a lead that was converted to a deal: a lead's responses give the deal in deal_id, and
  // listing leads returns converted leads only with converted=true, so the default listing is unchanged. Activity
  // responses also give the user who last updated the activity. Both fields are optional and nullable, and requests,
  // routes and the other fields are unchanged.
  it('keeps the optional deal of a converted lead and the optional updating user of an activity', async () => {
    const input = bundle();
    const sort = { in: 'query', name: 'sort', schema: { type: 'string' } };
    const converted = { in: 'query', name: 'converted', schema: { type: 'boolean', default: false } };
    const added: Record<string, [string, Record<string, any>]> = {
      leads: ['v1', { type: 'integer', nullable: true }],
      activities: ['v2', { type: 'integer', nullable: true }],
    };
    const fieldName = (entity: string) => entity === 'leads' ? 'deal_id' : 'update_user_id';
    const operations = Object.keys(added).flatMap(entity =>
      [[`/${entity}`, 'get'], [`/${entity}`, 'post'], [`/${entity}/{id}`, 'get'], [`/${entity}/{id}`, 'patch']]
        .map(([route, method]) => ({ entity, route, method, version: added[entity][0] })));
    const revise = (reviewed: boolean) => {
      for (const { entity, route, method, version } of operations) {
        const properties: Record<string, any> = { id: { type: entity === 'leads' ? 'string' : 'integer' } };
        if (reviewed) properties[fieldName(entity)] = structuredClone(added[entity][1]);
        const data = route === `/${entity}` && method === 'get' ? { type: 'array', items: { type: 'object', properties } }
          : { type: 'object', properties };
        input[version].paths[route][method].responses = { '200': { description: 'Synthetic response', content: {
          'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, data } } } } } };
      }
      input.v1.paths['/leads'].get.parameters = reviewed ? [converted, sort] : [sort];
    };
    revise(false);
    const previous = normalizeSchema('pipedrive', input);
    revise(true);
    const original = structuredClone(input);
    const doc = normalizeSchema('pipedrive', input);
    expect(input).toEqual(original);
    expect(Object.keys(doc.paths)).toEqual(Object.keys(previous.paths));
    for (const { entity, route, method, version } of operations) {
      const path = (version === 'v1' ? '/v1' : '/api/v2') + route;
      const recordOf = (document: Record<string, any>) => {
        const data = document.paths[path][method].responses['200'].content['application/json'].schema.properties.data;
        return data.items ?? data;
      };
      const record = recordOf(doc);
      // optional and nullable, and the record's other fields are unchanged
      expect(record.required).toBeUndefined();
      expect(record.properties[fieldName(entity)]).toEqual(added[entity][1]);
      const { [fieldName(entity)]: _added, ...others } = record.properties;
      expect(others).toEqual(recordOf(previous).properties);
      expect(doc.paths[path][method].requestBody).toEqual(previous.paths[path][method].requestBody);
      expect(doc.paths[path][method].security).toEqual(previous.paths[path][method].security);
      expect(doc.paths[path][method].operationId).toBe(previous.paths[path][method].operationId);
    }
    expect(doc.paths['/v1/leads'].get.parameters).toEqual([converted, sort]);
    const reviewed = schemaCompatibilityDigest(doc);
    expect(reviewed).not.toBe(schemaCompatibilityDigest(previous));
    // returning converted leads by default, a required or non-nullable field, or another type is a further change
    const lead = (changed: Record<string, any>) =>
      changed.paths['/v1/leads/{id}'].get.responses['200'].content['application/json'].schema.properties.data;
    for (const change of [
      (changed: Record<string, any>) => { changed.paths['/v1/leads'].get.parameters[0].schema.default = true; },
      (changed: Record<string, any>) => { lead(changed).required = ['deal_id']; },
      (changed: Record<string, any>) => { delete lead(changed).properties.deal_id.nullable; },
      (changed: Record<string, any>) => { lead(changed).properties.deal_id.type = 'string'; },
    ]) {
      const changed = structuredClone(doc);
      change(changed);
      expect(schemaCompatibilityDigest(changed)).not.toBe(reviewed);
    }
    // a lead record search keeps the default listing, without converted leads
    const get = jest.spyOn(QorusRequest, 'get').mockResolvedValue(reply([]));
    const iterator = await searchPipedriveRecords(ctx, undefined, { table: 'leads' });
    expect(await iterator(ctx, 1)).toBeNull();
    expect(get.mock.calls[0][0].path).toBe('/v1/leads');
    expect(Object.hasOwn(get.mock.calls[0][0].params ?? {}, 'converted')).toBe(false);
  });

  // The 2026-12-15 revision no longer documents null for the address, website, LinkedIn profile, industry, annual
  // revenue and employee count of an organization update or the postal address of a person update: an address is
  // cleared with an empty object, which the address schema (all of its fields optional) accepts. Creation, responses,
  // routes, requiredness and the fields' types and properties are unchanged.
  it('keeps the update fields of organizations and persons that are no longer nullable, with clearable addresses', () => {
    const input = bundle();
    const address = (title: string) => ({ type: 'object', title, properties: {
      value: { type: 'string' }, country: { type: 'string', nullable: true }, postal_code: { type: 'string', nullable: true },
    } });
    const updates: Record<string, Record<string, any>> = {
      organizations: { name: { type: 'string' }, address: address('OrganizationItemAddress'),
        website: { type: 'string' }, linkedin: { type: 'string' }, industry: { type: 'integer' },
        annual_revenue: { type: 'integer' }, employee_count: { type: 'integer' } },
      persons: { name: { type: 'string' }, postal_address: address('PersonItemAddress') },
    };
    const reviewedFields: Record<string, string[]> = {
      organizations: ['address', 'website', 'linkedin', 'industry', 'annual_revenue', 'employee_count'],
      persons: ['postal_address'],
    };
    const body = (properties: Record<string, any>) =>
      ({ content: { 'application/json': { schema: { type: 'object', properties } } } });
    const revise = (reviewed: boolean) => {
      for (const entity of Object.keys(updates)) {
        const create = structuredClone(updates[entity]);
        const update = structuredClone(updates[entity]);
        for (const field of reviewedFields[entity]) {
          create[field].nullable = true;
          if (!reviewed) {
            update[field].nullable = true;
          } else if (update[field].type === 'object') {
            update[field].title = 'Update' + update[field].title;
          }
        }
        input.v2.paths[`/${entity}`].post.requestBody = body(create);
        input.v2.paths[`/${entity}/{id}`].patch.requestBody = body(update);
      }
    };
    revise(false);
    const previous = normalizeSchema('pipedrive', input);
    revise(true);
    const original = structuredClone(input);
    const doc = normalizeSchema('pipedrive', input);
    expect(input).toEqual(original);
    expect(Object.keys(doc.paths)).toEqual(Object.keys(previous.paths));
    const properties = (document: Record<string, any>, path: string, method: string) =>
      document.paths[path][method].requestBody.content['application/json'].schema;
    for (const entity of Object.keys(updates)) {
      // creation still accepts null
      expect(properties(doc, `/api/v2/${entity}`, 'post')).toEqual(properties(previous, `/api/v2/${entity}`, 'post'));
      const update = properties(doc, `/api/v2/${entity}/{id}`, 'patch');
      expect(update.required).toBeUndefined();
      for (const [field, schema] of Object.entries<any>(updates[entity])) {
        const actual = update.properties[field];
        expect(actual.nullable).toBeUndefined();
        expect(actual.type).toBe(schema.type);
        // an address keeps its fields, none of them required, so an empty object (which clears it) is valid
        if (schema.type === 'object') {
          expect(actual.properties).toEqual(schema.properties);
          expect(actual.required).toBeUndefined();
        }
      }
      for (const route of [`/${entity}`, `/${entity}/{id}`]) {
        for (const method of Object.keys(doc.paths['/api/v2' + route]).filter(method => method !== 'parameters')) {
          const operation = doc.paths['/api/v2' + route][method];
          expect(operation.responses).toEqual(previous.paths['/api/v2' + route][method].responses);
          expect(operation.security).toEqual(previous.paths['/api/v2' + route][method].security);
          expect(operation.operationId).toBe(previous.paths['/api/v2' + route][method].operationId);
        }
      }
    }
    const reviewed = schemaCompatibilityDigest(doc);
    expect(reviewed).not.toBe(schemaCompatibilityDigest(previous));
    // a nullable update field again, a required address field or another type is a further change
    for (const change of [
      (changed: Record<string, any>) => {
        properties(changed, '/api/v2/organizations/{id}', 'patch').properties.website.nullable = true;
      },
      (changed: Record<string, any>) => {
        properties(changed, '/api/v2/persons/{id}', 'patch').properties.postal_address.required = ['value'];
      },
      (changed: Record<string, any>) => {
        properties(changed, '/api/v2/organizations/{id}', 'patch').properties.employee_count.type = 'string';
      },
    ]) {
      const changed = structuredClone(doc);
      change(changed);
      expect(schemaCompatibilityDigest(changed)).not.toBe(reviewed);
    }
  });

  // The 2026-12-18 revision documents that address components are rejected without the full address in value (an
  // empty object still clears an address on update); the request schemas are unchanged.
  it('requires the full address in value when an organization or person address has components', async () => {
    for (const [table, field] of [['organizations', 'address'], ['persons', 'postal_address']]) {
      for (const value of [undefined, null]) {
        for (const operation of ['create', 'update'] as const) {
          expect(() => pipedriveRecordBody(table, { name: 'Ada', [field]: { value, country: 'CZ', postal_code: '11000' } },
            operation)).toThrow(`${field} needs the full address in value when it has components (country, postal_code)`);
        }
      }
      const full = { value: 'Main Street 1, Prague', country: 'CZ', postal_code: '11000' };
      expect(pipedriveRecordBody(table, { name: 'Ada', [field]: full }, 'create')).toEqual({ name: 'Ada', [field]: full });
      expect(pipedriveRecordBody(table, { [field]: { value: 'Main Street 1, Prague' } }, 'update'))
        .toEqual({ [field]: { value: 'Main Street 1, Prague' } });
      // an empty object clears the address on update; null and absent addresses are left to the API's own validation
      expect(pipedriveRecordBody(table, { [field]: {} }, 'update')).toEqual({ [field]: {} });
      expect(pipedriveRecordBody(table, { [field]: null }, 'update')).toEqual({ [field]: null });
      expect(pipedriveRecordBody(table, { name: 'Ada' }, 'create')).toEqual({ name: 'Ada' });
    }
    // only each table's own address field is checked: another table's field name is not an address there
    const other = { country: 'CZ' };
    expect(pipedriveRecordBody('persons', { address: other }, 'update')).toEqual({ address: other });
    expect(pipedriveRecordBody('organizations', { postal_address: other }, 'update')).toEqual({ postal_address: other });
    expect(pipedriveRecordBody('deals', { address: other }, 'update')).toEqual({ address: other });
    // every record is checked before any is created
    const post = mockCreation({ id: 1 });
    await expect(createPipedriveRecords(ctx, { name: ['Acme', 'Beta'], address: [{ value: 'Main 1' }, { country: 'CZ' }] },
      { table: 'organizations' })).rejects.toThrow('address needs the full address in value');
    expect(post).not.toHaveBeenCalled();
  });

  // The 2026-12-18 revision documents the value formats of custom fields for v2 writes: a monetary value is an object
  // with its currency, options are integer IDs, a date range is a value with an end date (until) and users, persons
  // and organizations are integer IDs; the record types offer these formats.
  it('types custom fields in the value formats the v2 API documents', async () => {
    const key = (n: number) => n.toString(16).padStart(40, 'f');
    const types = ['monetary', 'enum', 'set', 'daterange', 'user', 'org', 'people', 'double', 'date', 'varchar', 'address'];
    const get = jest.spyOn(QorusRequest, 'get').mockResolvedValue(reply(types.map((field_type, i) => ({
      id: 100 + i, key: key(i + 1), name: field_type, field_type, edit_flag: true,
      ...(['enum', 'set'].includes(field_type) ? { options: [{ id: 7, label: 'Seven' }, { id: 9, label: 'Nine' }] } : {}),
    }))));
    const { fields } = await getPipedriveDealRecordType(ctx) as any;
    expect(get.mock.calls[0][0].path).toBe('/v1/dealFields');
    const typeOf = (field_type: string) => fields[key(types.indexOf(field_type) + 1)];
    expect(typeOf('monetary').type).toEqual({ type: 'hash', fields: {
      value: { type: 'number', required: true }, currency: { type: 'string' } } });
    expect(typeOf('enum')).toMatchObject({ type: 'integer',
      allowed_values: [{ value: 7, display_name: 'Seven' }, { value: 9, display_name: 'Nine' }] });
    expect(typeOf('set')).toMatchObject({ type: { type: 'list', element_type: 'integer' },
      element_allowed_values: [{ value: 7, display_name: 'Seven' }, { value: 9, display_name: 'Nine' }] });
    expect(typeOf('daterange').type).toEqual({ type: 'hash', fields: { value: { type: 'string' }, until: { type: 'string' } } });
    for (const field_type of ['user', 'org', 'people']) {
      expect(typeOf(field_type).type).toBe('integer');
      expect(typeOf(field_type).get_allowed_values).toEqual(expect.any(Function));
    }
    expect(typeOf('double').type).toBe('number');
    expect(typeOf('date').type).toBe('string');
    expect(typeOf('varchar').type).toBe('string');
    expect(typeOf('address').type).toMatchObject({ type: 'hash', fields: { value: { type: 'string' } } });
    // custom values are passed through unchanged, nested under custom_fields
    const monetary = { value: 1500, currency: 'USD' };
    expect(pipedriveRecordBody('deals', { title: 'Deal', [key(1)]: monetary, [key(3)]: [7, 9] }, 'create'))
      .toEqual({ title: 'Deal', custom_fields: { [key(1)]: monetary, [key(3)]: [7, 9] } });
  });

  // The 2026-11-07 revision removes is_deleted from deal creation and documents that an update accepts only false.
  it('drops is_deleted from deal creation and keeps it, redescribed, for updates', () => {
    const input = bundle();
    const isDeleted = { description: 'Whether the deal is deleted or not', type: 'boolean' };
    for (const [route, method] of [['/deals', 'post'], ['/deals/{id}', 'patch']]) {
      input.v2.paths[route][method].requestBody = { content: { 'application/json': { schema: {
        type: 'object', properties: { title: { type: 'string' }, is_deleted: { ...isDeleted } },
        ...(method === 'post' ? { required: ['title'] } : {}),
      } } } };
    }
    const previous = normalizeSchema('pipedrive', input);
    const restore = 'Only used to restore a previously deleted deal. The only accepted value is `false`; omit the field '
      + 'otherwise.';
    delete input.v2.paths['/deals'].post.requestBody.content['application/json'].schema.properties.is_deleted;
    input.v2.paths['/deals/{id}'].patch.requestBody.content['application/json'].schema.properties.is_deleted
      .description = restore;
    const original = structuredClone(input);
    const doc = normalizeSchema('pipedrive', input);
    expect(input).toEqual(original);
    expect(Object.keys(doc.paths)).toEqual(Object.keys(previous.paths));
    const create = doc.paths['/api/v2/deals'].post;
    const update = doc.paths['/api/v2/deals/{id}'].patch;
    const createSchema = create.requestBody.content['application/json'].schema;
    const updateSchema = update.requestBody.content['application/json'].schema;
    expect(Object.hasOwn(createSchema.properties, 'is_deleted')).toBe(false);
    expect(createSchema.properties.title).toEqual({ type: 'string' });
    expect(createSchema.required).toEqual(['title']);
    expect(updateSchema.properties.is_deleted).toEqual({ type: 'boolean', description: restore });
    expect(updateSchema.required).toBeUndefined();
    for (const [route, method] of [['/api/v2/deals', 'post'], ['/api/v2/deals/{id}', 'patch']]) {
      expect(doc.paths[route][method].responses).toEqual(previous.paths[route][method].responses);
      expect(doc.paths[route][method].security).toEqual(previous.paths[route][method].security);
    }
    // Both the removal and the description are part of the reviewed surface.
    const reviewed = schemaCompatibilityDigest(doc);
    expect(reviewed).not.toBe(schemaCompatibilityDigest(previous));
    const redescribedOnly = structuredClone(previous);
    redescribedOnly.paths['/api/v2/deals/{id}'].patch.requestBody.content['application/json'].schema.properties
      .is_deleted.description = restore;
    expect(schemaCompatibilityDigest(redescribedOnly)).not.toBe(reviewed);
    expect(schemaCompatibilityDigest(redescribedOnly)).not.toBe(schemaCompatibilityDigest(previous));
    const readded = structuredClone(doc);
    readded.paths['/api/v2/deals'].post.requestBody.content['application/json'].schema.properties.is_deleted = isDeleted;
    expect(schemaCompatibilityDigest(readded)).not.toBe(reviewed);
  });

  it('applies the deal deletion contract to record bodies', () => {
    expect(pipedriveRecordBody('deals', { title: 'Deal', is_deleted: false }, 'create')).toEqual({ title: 'Deal' });
    expect(pipedriveRecordBody('deals', { title: 'Deal', is_deleted: null }, 'create')).toEqual({ title: 'Deal' });
    expect(pipedriveRecordBody('deals', { title: 'Deal', is_deleted: undefined }, 'update')).toEqual({ title: 'Deal' });
    expect(pipedriveRecordBody('deals', { is_deleted: false }, 'update')).toEqual({ is_deleted: false });
    expect(() => pipedriveRecordBody('deals', { title: 'Deal', is_deleted: true }, 'create'))
      .toThrow(/cannot be created as deleted/);
    expect(() => pipedriveRecordBody('deals', { is_deleted: true }, 'update')).toThrow(/only be set to false/);
    expect(() => pipedriveRecordBody('deals', { is_deleted: 'false' }, 'update')).toThrow(/must be a boolean/);
    expect(() => pipedriveRecordBody('deals', { is_deleted: 0 }, 'create')).toThrow(/must be a boolean/);
    // The contract is specific to deals; other tables pass the field through unchanged.
    expect(pipedriveRecordBody('persons', { name: 'P', is_deleted: true }, 'create')).toEqual({ name: 'P', is_deleted: true });
    const record = { title: 'Deal', is_deleted: false };
    pipedriveRecordBody('deals', record, 'create');
    expect(record).toEqual({ title: 'Deal', is_deleted: false });
  });

  it('validates every deal record before creating any and follows the deletion contract on update', async () => {
    // the creation sends its requests itself, to know the status of the answer
    const post = mockCreation({ id: 1, title: 'A' });
    await expect(createPipedriveRecords(ctx, { title: ['A', 'B'], is_deleted: [false, true] }, { table: 'deals' }))
      .rejects.toThrow(/cannot be created as deleted/);
    expect(post).not.toHaveBeenCalled();
    expect(await createPipedriveRecords(ctx, { title: ['A'], is_deleted: [false] }, { table: 'deals' }))
      .toEqual({ id: [1], title: ['A'] });
    expect(getCreation(post)).toEqual({ url: 'https://api.pipedrive.com/api/v2/deals', body: { title: 'A' } });
    const patch = jest.spyOn(QorusRequest, 'patch').mockResolvedValue({ data: { data: { id: 1 } } });
    await expect(updatePipedriveRecords(ctx, { is_deleted: true }, undefined, { table: 'deals' }))
      .rejects.toThrow(/only be set to false/);
    expect(patch).not.toHaveBeenCalled();
    jest.spyOn(QorusRequest, 'get').mockResolvedValue(reply([{ id: 1 }]));
    await updatePipedriveRecords(ctx, { is_deleted: false }, undefined, { table: 'deals' });
    expect(patch.mock.calls[0][0]).toMatchObject({ path: '/api/v2/deals/1', data: { is_deleted: false } });
  });

  it('keeps component dictionaries separate from object prototypes', () => {
    const input = bundle();
    Object.defineProperty(input.v2.components, '__proto__', {
      value: { synthetic: { type: 'string' } }, enumerable: true,
    });
    const doc = composePipedriveSchemas(input);
    expect(Object.getPrototypeOf(doc.components)).toBeNull();
    expect(doc.components.__proto__.v2_synthetic).toEqual({ type: 'string' });
    expect(Object.prototype).not.toHaveProperty('v2_synthetic');
  });

  it('reads nested v2 cursors, respects limits and stops exactly at the result cap', async () => {
    const get = jest.spyOn(QorusRequest, 'get')
      .mockResolvedValueOnce(reply([{ id: 1 }, { id: 2 }], { next_cursor: 'opaque' }))
      .mockResolvedValueOnce(reply([{ id: 3 }, { id: 4 }], { next_cursor: 'unused' }));
    expect(await fetchPipedrivePaginatedRecords({ token: 'test', path: 'deals', limit: 2, maxResults: 3 }))
      .toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(get.mock.calls.map(call => call[0])).toMatchObject([
      { path: '/api/v2/deals', params: { limit: '2' } },
      { params: { limit: '1', cursor: 'opaque' } },
    ]);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('uses v1 next_start instead of calculating the next offset from the page size', async () => {
    const get = jest.spyOn(QorusRequest, 'get')
      .mockResolvedValueOnce(reply([{ id: 1 }], { pagination: { more_items_in_collection: true, next_start: 19 } }))
      .mockResolvedValueOnce(reply([{ id: 2 }], { pagination: { more_items_in_collection: false } }));
    expect(await fetchPipedrivePaginatedRecords({ token: 'test', path: 'v1/notes' })).toHaveLength(2);
    expect(get.mock.calls[1][0]).toMatchObject({ path: '/v1/notes', params: { start: '19' } });
  });

  it('excludes consumer processing time from the pagination budget', async () => {
    let now = 0;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    jest.spyOn(QorusRequest, 'get')
      .mockResolvedValueOnce(reply([{ id: 1 }], { next_cursor: 'next' }))
      .mockResolvedValueOnce(reply([{ id: 2 }]));
    const pages = pipedriveRecordPages({ token: 'test', path: 'deals', timeout: 10 });
    expect((await pages.next()).value).toEqual([{ id: 1 }]);
    now = 1000;
    expect((await pages.next()).value).toEqual([{ id: 2 }]);
    expect((await pages.next()).done).toBe(true);
  });

  it('fails on repeated cursors, invalid offsets, malformed pages and request errors', async () => {
    const get = jest.spyOn(QorusRequest, 'get');
    get.mockResolvedValue(reply([{ id: 1 }], { next_cursor: 'same' }));
    await expect(fetchPipedrivePaginatedRecords({ token: 'test', path: 'deals' })).rejects.toThrow(/cursor/);
    get.mockResolvedValue(reply([{ id: 1 }], { pagination: { more_items_in_collection: true, next_start: 0 } }));
    await expect(fetchPipedrivePaginatedRecords({ token: 'test', path: 'v1/notes' })).rejects.toThrow(/offset/);
    get.mockResolvedValue({ data: { data: {} } });
    await expect(fetchPipedrivePaginatedRecords({ token: 'test', path: 'deals' })).rejects.toThrow(/expected records/);
    get.mockRejectedValue(new Error('synthetic transport failure'));
    await expect(fetchPipedrivePaginatedRecords({ token: 'test', path: 'deals' })).rejects.toThrow(/transport/);
    get.mockClear();
    expect(await fetchPipedrivePaginatedRecords({ token: 'test', path: 'deals', maxResults: 0 })).toEqual([]);
    expect(get).not.toHaveBeenCalled();
    await expect(fetchPipedrivePaginatedRecords({ token: 'test', path: 'deals', limit: -1 })).rejects.toThrow(/limits/);
  });

  it('uses the native request bridge for PATCH', async () => {
    const patch = jest.spyOn(QorusRequest, 'patch').mockResolvedValue(reply([{ id: 1 }]));
    await pipedriveApiClient({ token: 'test', path: 'deals/1', method: 'PATCH', body: { title: 'Changed' } });
    expect(patch).toHaveBeenCalledWith(expect.objectContaining({ path: '/api/v2/deals/1', data: { title: 'Changed' } }),
      expect.objectContaining({ endpointId: 'Pipedrive' }));
  });

  it('retains v2 record fields absent from v1 metadata and emits v2 attendee keys', async () => {
    const get = jest.spyOn(QorusRequest, 'get')
      .mockResolvedValueOnce(reply([{ id: 1, key: 'name', name: 'Person name', field_type: 'varchar' }]))
      .mockResolvedValueOnce(reply([{ id: 2, name: 'Ada', emails: [{ value: 'ada@example.invalid' }] },
        { id: 3, name: 'No email' }]));
    const type = await getPipedrivePersonRecordType(ctx);
    expect(type).toMatchObject({ fields: { name: { required: true }, emails: { type: 'list' }, phones: { type: 'list' } } });
    expect(get.mock.calls[0][0].path).toBe('/v1/personFields');
    expect(await getPipedriveAttendeeAllowedValues(ctx)).toEqual([
      expect.objectContaining({ value: { email: 'ada@example.invalid', person_id: 2 } }),
    ]);
  });

  it('propagates search failures and returns an empty search only once', async () => {
    const get = jest.spyOn(QorusRequest, 'get').mockResolvedValue(reply([]));
    const empty = await searchPipedriveRecords(ctx, undefined, { table: 'notes' });
    expect(await empty(ctx, 5)).toBeNull();
    expect(await empty(ctx, 5)).toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
    get.mockRejectedValue(new Error('synthetic read failure'));
    const broken = await searchPipedriveRecords(ctx, undefined, { table: 'deals' });
    await expect(broken(ctx, 5)).rejects.toThrow(/synthetic read failure/);
    // a search that failed never looks like one that has given all its records
    await expect(broken(ctx, 5)).rejects.toThrow(/synthetic read failure/);
    await expect(searchPipedriveRecords(ctx, undefined, { table: '../bad' })).rejects.toThrow(/supported/);
    get.mockClear();
    // a legacy where shape, deliberately outside the toolkit's conditions type: the search must refuse it
    await expect(searchPipedriveRecords(ctx, { content: 'Example' } as any, { table: 'notes' }))
      .rejects.toThrow(/conditions is not supported/);
    expect(get).not.toHaveBeenCalled();
  });

  it('returns the final search page before exhaustion and never repeats a page', async () => {
    const get = jest.spyOn(QorusRequest, 'get')
      .mockResolvedValueOnce(reply([{ id: 1 }], { next_cursor: 'next' }))
      .mockResolvedValueOnce(reply([{ id: 2 }]));
    const iterator = await searchPipedriveRecords(ctx, undefined, { table: 'deals', limit: 2,
      orderBy: { column: 'id', ascending: false } });
    expect(await iterator(ctx, 1)).toEqual({ id: [1] });
    expect(await iterator(ctx, 1)).toEqual({ id: [2] });
    expect(await iterator(ctx, 1)).toBeNull();
    expect(await iterator(ctx, 1)).toBeNull();
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[0][0].params).toMatchObject({ sort_by: 'id', sort_direction: 'desc' });
  });

  it('removes a temporary filter before returning the last capped search block', async () => {
    jest.spyOn(QorusRequest, 'get')
      .mockResolvedValueOnce(reply([{ id: 7, key: 'title', name: 'Title', field_type: 'varchar' }]))
      .mockResolvedValueOnce(reply([{ id: 1, title: 'Example' }], { next_cursor: 'more' }));
    jest.spyOn(QorusRequest, 'post').mockResolvedValue({ data: { data: { id: 99 } } });
    const remove = jest.spyOn(QorusRequest, 'deleteReq').mockResolvedValue({ data: { success: true } });
    const iterator = await searchPipedriveRecords(ctx,
      { exp: '==', args: [{ field: 'title' }, { value: 'Example' }] }, { table: 'deals', limit: 1 });
    expect(await iterator(ctx, 1)).toEqual({ id: [1], title: ['Example'] });
    expect(remove.mock.calls[0][0]).toMatchObject({ path: '/v1/filters/99' });
    expect(await iterator(ctx, 1)).toBeNull();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('routes v1 creates and updates correctly and preserves per-record v2 custom fields', async () => {
    const custom = 'a'.repeat(40);
    expect(pipedriveRecordBody('deals', { title: 'Deal', [custom]: 2 }, 'create')).toEqual({ title: 'Deal', custom_fields: { [custom]: 2 } });
    expect(pipedriveRecordBody('leads', { custom_fields: { [custom]: 2 } }, 'create')).toEqual({ [custom]: 2 });
    expect(() => pipedriveTablePath('../deals')).toThrow(/supported/);
    expect(() => pipedriveRecordBody('deals', { custom_fields: [] }, 'update')).toThrow(/object/);
    const post = mockCreation({ id: 1 });
    await createPipedriveRecords(ctx, { title: ['Lead'] }, { table: 'leads' });
    expect(getCreation(post)).toEqual({ url: 'https://api.pipedrive.com/v1/leads', body: { title: 'Lead' } });
    expect(await createPipedriveRecords(ctx, {}, { table: 'deals' })).toEqual({});
    jest.spyOn(QorusRequest, 'get').mockResolvedValue(reply([{ id: 1 }]));
    const put = jest.spyOn(QorusRequest, 'put').mockResolvedValue({ data: { data: { id: 1 } } });
    await updatePipedriveRecords(ctx, { content: 'Changed' }, undefined, { table: 'notes' });
    expect(put.mock.calls[0][0]).toMatchObject({ path: '/v1/notes/1', data: { content: 'Changed' } });
  });
});
