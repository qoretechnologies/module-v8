// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { apiPath, pathNames, rawPath } from '../global/helpers/path-id';
import known from './data/api-path-guard.json';

// Every address with a value in it is made by apiPath().  The files in data/api-path-guard.json are the exceptions:
// "open" lists the ones that are still to be changed, and "not_an_address" the ones with texts that only look like an
// address, each with the number of texts.  A number can only get lower: a new address without apiPath() fails here.

const APPS = join(__dirname, '../apps');

/** The texts of a source that put a value that is not encoded beside a slash and are not made by apiPath(). */
export const findRawAddresses = (name: string, source: string): string[] => {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];

  const isMessage = (node: ts.Node): boolean => {
    for (let parent = node.parent; parent && !ts.isStatement(parent); parent = parent.parent) {
      if (ts.isNewExpression(parent) && parent.expression.getText().endsWith('Error')) {
        return true;
      }
    }

    return false;
  };

  // a constant, or a value that is encoded already
  const isSafe = (value: string): boolean =>
    /^[A-Z][A-Z0-9_]*$/.test(value) || /^encode[A-Za-z]+\(/.test(value);

  const visit = (node: ts.Node): void => {
    if (ts.isTemplateExpression(node) && !ts.isTaggedTemplateExpression(node.parent)) {
      const values = node.templateSpans.map((span) => span.expression.getText());
      const texts = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];
      // what follows a "?" is the query
      const query = texts.findIndex((text) => text.includes('?'));
      const hasValue = values.some((value, index) => {
        const before = texts[index].endsWith('/') && !texts[index].endsWith('://');
        const after = texts[index + 1].startsWith('/') && !texts[index].endsWith('://');

        return (before || after) && (query < 0 || index < query) && !isSafe(value);
      });

      if (hasValue && !isMessage(node)) {
        found.push(node.getText());
      }
    }

    ts.forEachChild(node, visit);
  };
  visit(file);

  return found;
};

const sources = readdirSync(APPS, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts'))
  .map((name) => relative(APPS, join(APPS, name)).replaceAll('\\', '/'))
  .sort();

describe('The addresses of the actions', () => {
  it('are made by apiPath(), except for the ones in the list', () => {
    const found: Record<string, number> = {};
    for (const name of sources) {
      const count = findRawAddresses(name, readFileSync(join(APPS, name), 'utf8')).length;
      if (count) {
        found[name] = count;
      }
    }

    // a file that is not in the list, or has more than in it: use apiPath().  Fewer: lower the number in the list
    expect(found).toEqual({ ...known.open, ...known.not_an_address });
  });

  it('are in one part of the list only', () => {
    const both = Object.keys(known.open).filter((name) => name in known.not_an_address);
    expect(both).toEqual([]);
  });

  it.each([
    ['`tasks/${id}`', 1],
    ['`/v1/${id}/comments`', 1],
    ['`${id}/comments`', 1],
    ['`tasks/${id}?full=${full}`', 1],
    ['fn(cond ? `a/${id}` : `b/${id}`)', 2],
    ['apiPath`tasks/${id}`', 0],
    ['`tasks?id=/${id}`', 0],
    ['`tasks-${id}`', 0],
    ['"tasks/id"', 0],
    ['`${BASE_URL}/${VERSION}/tasks`', 0],
    ['`https://${host}/tasks`', 0],
    ['`https://${host}/tasks/${id}`', 1],
    ['`${BASE_URL}/tasks/${encodePathId(id, "id")}`', 0],
    ['`lists/${encodePathId(list, "list")}/tasks/${id}`', 1],
    ['new ClickUpError(`Task not found: ${list}/${id}`)', 0],
  ])('are found in %s', (text, count) => {
    expect(findRawAddresses('x.ts', `const x = ${text};`)).toHaveLength(count);
  });
});

describe('apiPath()', () => {
  it('sends every value as one name', () => {
    expect(apiPath`/lists/${'a/b'}/tasks/${7}`).toBe('/lists/a%2Fb/tasks/7');
    expect(apiPath`${'a?b'}/tasks`).toBe('a%3Fb/tasks');
    expect(apiPath`/tasks`).toBe('/tasks');
  });

  it('keeps the values that are allowed in a name', () => {
    for (const value of [
      'a,b;c',
      '2026-12-24T10:00:00+01:00',
      'anna+x@example.com',
      'v24',
      "o'n(1)!*~",
    ]) {
      expect(apiPath`/x/${value}`).toBe(`/x/${value}`);
    }
    expect(apiPath`/x/${'a%2Fb'}`).toBe('/x/a%2Fb');
  });

  it.each([undefined, null, '', '  ', '.', '..', '%2e%2E', {}, [], true, NaN])(
    'refuses %j',
    (value) => {
      expect(() => apiPath`/tasks/${value}/comments`).toThrow(
        'The value after "/tasks/" in the address needs an ID'
      );
    }
  );

  it('writes the value of rawPath() as it is', () => {
    expect(apiPath`${rawPath('https://x.example.com/v1')}/tasks/${'a/b'}`).toBe(
      'https://x.example.com/v1/tasks/a%2Fb'
    );
  });

  it.each(['https://chat.google.com/room/A', 'spaces//A', 'spaces/ /A', '/spaces/A', 'spaces/A/'])(
    'says that %j is not made of names',
    (value) => {
      expect(() => pathNames(value, 'space')).toThrow(
        `The option "space" needs names with one "/" between them and not a whole address; got "${value}"`
      );
    }
  );

  it('sends every name of pathNames() as one name', () => {
    expect(apiPath`/v1/${pathNames(' spaces/A/messages/B?x ')}/x`).toBe(
      '/v1/spaces/A/messages/B%3Fx/x'
    );
    for (const value of ['', 'spaces/', '/A', 'spaces//A', 'spaces/../A', 'spaces/%2e%2e/A']) {
      expect(() => apiPath`/v1/${pathNames(value, 'space')}`).toThrow('"space"');
    }
  });
});
