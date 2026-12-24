// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import fs from 'fs';
import path from 'path';
import { ASANA_ALLOWED_PATHS } from '../apps/asana/constants';

type TNode = Record<string, any>;

const schema: TNode = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../schemas/asana.swagger.json'), 'utf8')
);

const resolve = (node: TNode): TNode =>
  node.$ref
    ? resolve(
        node.$ref
          .slice(2)
          .split('/')
          .reduce((o: TNode, key: string) => o[key], schema)
      )
    : node;

// the properties of an object that a request can have: Qore has no option for a read-only one
const getWritable = (node: TNode): string[] => {
  const object = resolve(node);
  return [
    ...(object.allOf ?? []).flatMap(getWritable),
    ...Object.entries<TNode>(object.properties ?? {})
      .filter(([, property]) => !property.readOnly && !resolve(property).readOnly)
      .map(([name]) => name),
  ];
};

const getOptions = (apiPath: string, method: string): string[] => {
  const item = schema.paths[apiPath];
  return [...(item.parameters ?? []), ...(item[method.toLowerCase()].parameters ?? [])]
    .map(resolve)
    .flatMap((parameter) => {
      if (parameter.in !== 'body') {
        return [parameter.name];
      }
      const names = getWritable(parameter.schema);
      const data = resolve(parameter.schema).properties?.data;
      return data ? [...names, ...getWritable(data)] : names;
    });
};

const actions = Object.entries<TNode>(ASANA_ALLOWED_PATHS).flatMap(([apiPath, methods]) =>
  Object.entries<TNode>(methods)
    .filter(([, action]) => action.override_options)
    .map(([method, { override_options }]) => ({ apiPath, method, override_options }))
);

describe('The options of the Asana actions', () => {
  it('has actions with changed options', () => {
    expect(actions.length).toBeGreaterThan(5);
  });

  it.each(actions)(
    '$method $apiPath: an option without a type is in the schema',
    ({ apiPath, method, override_options }) => {
      const names = Object.entries<TNode>(override_options)
        .filter(([, option]) => !option.type)
        .map(([name]) => name);
      expect(getOptions(apiPath, method)).toEqual(expect.arrayContaining(names));
    }
  );
});
