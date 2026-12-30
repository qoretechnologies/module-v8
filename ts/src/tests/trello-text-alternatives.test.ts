// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { TRELLO_BOARDS_ALLOWED_PATHS } from '../apps/trello/allowed-paths/boards';
import { TRELLO_CARDS_ALLOWED_PATHS } from '../apps/trello/allowed-paths/cards';
import { TRELLO_CHECKLISTS_ALLOWED_PATHS } from '../apps/trello/allowed-paths/checklists';
import { TRELLO_LABELS_ALLOWED_PATHS } from '../apps/trello/allowed-paths/labels';
import { TRELLO_LISTS_ALLOWED_PATHS } from '../apps/trello/allowed-paths/lists';
import { TRELLO_MEMBERS_ALLOWED_PATHS } from '../apps/trello/allowed-paths/members';
import { TRELLO_ORGANIZATIONS_ALLOWED_PATHS } from '../apps/trello/allowed-paths/organizations';
import { TRELLO_SEARCH_ALLOWED_PATHS } from '../apps/trello/allowed-paths/search';
import { appContract, normalizeSchema } from '../schema-cache/apps';

// Trello describes some fields as "oneOf" an ID and any text. An ID is also a text, and "oneOf" refuses a value that
// fits two alternatives, so these fields refused each ID from their own list of values

type TValues = Record<string, any>;

const ALLOWED_PATHS: TValues = {
  ...TRELLO_BOARDS_ALLOWED_PATHS,
  ...TRELLO_CARDS_ALLOWED_PATHS,
  ...TRELLO_CHECKLISTS_ALLOWED_PATHS,
  ...TRELLO_LABELS_ALLOWED_PATHS,
  ...TRELLO_LISTS_ALLOWED_PATHS,
  ...TRELLO_MEMBERS_ALLOWED_PATHS,
  ...TRELLO_ORGANIZATIONS_ALLOWED_PATHS,
  ...TRELLO_SEARCH_ALLOWED_PATHS,
};

const ID = { type: 'string', pattern: '^[0-9a-fA-F]{24}$' };
const ID_REFERENCE = { $ref: '#/components/schemas/TrelloID' };
const TEXT = { type: 'string' };
const POSITION = { oneOf: [{ type: 'string', enum: ['top', 'bottom'] }, { type: 'number' }] };

/** The fields with a list of allowed values, by operation */
const fields: [string, string, string][] = Object.entries(ALLOWED_PATHS).flatMap(
  ([path, operations]) =>
    Object.entries<TValues>(operations).flatMap(([method, { override_options = {} }]) =>
      Object.entries<TValues>(override_options)
        .filter(([, option]) => option.get_allowed_values)
        .map(([name]): [string, string, string] => [method.toLowerCase(), path, name])
    )
);

/** A description of all operations of the app, in which each field with a list has the given schema */
const describeFields = (schema: TValues): TValues => {
  const paths: TValues = {};
  for (const { path, method } of appContract('trello').operations) {
    (paths[path] ||= {})[method] = {
      parameters: fields
        .filter(([fieldMethod, fieldPath]) => fieldMethod === method && fieldPath === path)
        .map(([, , name]) => ({ name, in: path.includes(`{${name}}`) ? 'path' : 'query', schema })),
      responses: { 200: { description: 'OK' } },
    };
  }
  return {
    openapi: '3.0.0',
    info: { title: 'fixture', version: '1' },
    paths,
    components: { schemas: { TrelloID: ID } },
  };
};

const getSchema = (document: TValues, [method, path, name]: [string, string, string]) =>
  document.paths[path][method].parameters.find((parameter: TValues) => parameter.name === name)
    .schema;

/** Returns how many alternatives of a schema take a text; "oneOf" needs exactly one */
const countAlternatives = (document: TValues, schema: TValues, value: string): number =>
  (schema.oneOf ?? [schema])
    .map((entry: TValues) => (entry.$ref ? document.components.schemas.TrelloID : entry))
    .filter(
      ({ type, pattern, enum: words }: TValues) =>
        type === 'string' &&
        (!pattern || new RegExp(pattern).test(value)) &&
        (!words || words.includes(value))
    ).length;

describe('Trello: fields with a list of IDs', () => {
  it('finds the fields that the app gives a list', () => {
    expect(fields).toEqual(
      expect.arrayContaining([
        ['get', '/members/{id}', 'id'],
        ['delete', '/organizations/{id}/members/{idMember}', 'id'],
        ['put', '/organizations/{id}/members/{idMember}', 'idMember'],
      ])
    );
    expect(fields.length).toBeGreaterThan(30);
  });

  it.each([
    ['an ID or a text', { oneOf: [ID_REFERENCE, TEXT] }],
    ['a text or an ID', { oneOf: [TEXT, ID_REFERENCE] }],
    ['an ID or a text with a description', { oneOf: [ID, { ...TEXT, description: 'Name' }] }],
    ['an ID', ID_REFERENCE],
    ['a text', TEXT],
  ])('takes an ID exactly once if a field is described as %s', (_name, schema) => {
    const document = normalizeSchema('trello', describeFields(schema));
    for (const field of fields) {
      const stored = getSchema(document, field);
      expect([field, countAlternatives(document, stored, '5f0000000000000000000001')]).toEqual([
        field,
        1,
      ]);
      // a field that takes any text also takes a name
      if (schema !== ID_REFERENCE) {
        expect([field, countAlternatives(document, stored, 'someone')]).toEqual([field, 1]);
      }
    }
  });

  it.each([
    ['a word or a number', POSITION],
    ['one alternative', { oneOf: [ID_REFERENCE] }],
    ['two kinds of ID', { oneOf: [ID, { type: 'string', pattern: '^[0-9]+$' }] }],
    ['a word or an ID', { oneOf: [{ type: 'string', enum: ['me'] }, ID_REFERENCE] }],
    ['a text or a number', { oneOf: [TEXT, { type: 'number' }] }],
  ])('keeps the description of %s', (_name, schema) => {
    const document = normalizeSchema('trello', describeFields(schema));
    for (const field of fields) {
      expect(getSchema(document, field)).toEqual(schema);
    }
  });

  it('corrects nested fields, and neither the given document nor another app', () => {
    const input = describeFields({ type: 'array', items: { oneOf: [ID_REFERENCE, TEXT] } });
    const before = structuredClone(input);
    const document = normalizeSchema('trello', input);
    expect(getSchema(document, fields[0])).toEqual({ type: 'array', items: TEXT });
    expect(input).toEqual(before);
    expect(normalizeSchema('trello', document)).toEqual(document);

    const paths: TValues = {};
    for (const { path, method } of appContract('zendesk').operations) {
      (paths[path] ||= {})[method] = {
        parameters: [{ name: 'id', in: 'query', schema: { oneOf: [ID_REFERENCE, TEXT] } }],
        responses: { 200: { description: 'OK' } },
      };
    }
    const other = normalizeSchema('zendesk', { ...describeFields(TEXT), paths });
    expect(JSON.stringify(other)).toContain('"oneOf"');
  });
});
