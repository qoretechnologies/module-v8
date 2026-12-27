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
// "as_it_is" lists every use of rawPath() and pathNames(), which take more than one name, with its reason: a use is
// right only for an address of the app itself, and for a value that is made of names with "/" between them.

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

  const isText = (node: ts.Node): node is ts.StringLiteralLike => ts.isStringLiteralLike(node);
  const textOf = (node: ts.Node): string => (isText(node) ? node.text : '');
  // the parts of a + b + c
  const joined = (node: ts.Expression): ts.Expression[] =>
    ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken
      ? [...joined(node.left), ...joined(node.right)]
      : [node];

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

    // a value that is joined with a text by "+"
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const parts = joined(node);
      const hasValue = parts.some(
        (part, index) =>
          !isText(part) &&
          !isSafe(part.getText()) &&
          ((index > 0 &&
            isText(parts[index - 1]) &&
            /[^:/]\/$|^\/$/.test(textOf(parts[index - 1]))) ||
            (index + 1 < parts.length &&
              isText(parts[index + 1]) &&
              textOf(parts[index + 1]).startsWith('/')))
      );

      if (hasValue && !isMessage(node)) {
        found.push(node.getText());
      }
      parts.filter((part) => !isText(part)).forEach(visit);
      return;
    }

    ts.forEachChild(node, visit);
  };
  visit(file);

  return found;
};

/** The calls of rawPath() and pathNames() in a source, with their value, and how often each one is there. */
export const findValuesAsTheyAre = (name: string, source: string): Record<string, number> => {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);
  const found: Record<string, number> = {};
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ['rawPath', 'pathNames'].includes(node.expression.getText())) {
      const call = `${node.expression.getText()}(${node.arguments[0]?.getText() ?? ''})`;
      found[call] = (found[call] ?? 0) + 1;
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
    const listed: Record<string, number> = { ...known.open, ...known.not_an_address };
    const problems = sources.flatMap((name) => {
      const found = findRawAddresses(name, readFileSync(join(APPS, name), 'utf8'));
      const allowed = listed[name] ?? 0;
      if (found.length > allowed) {
        return [
          `${name} has ${found.length} addresses with a value that is not encoded, ${allowed} are in the list: ` +
            `${found.join(' and ')}. Write the address as one text with apiPath, such as apiPath\`tasks/\${id}/comments\`. ` +
            'Only if the text is no address of a request: add it to "not_an_address" in data/api-path-guard.json',
        ];
      }
      return found.length < allowed
        ? [`${name} has only ${found.length}: lower its number in data/api-path-guard.json`]
        : [];
    });
    const gone = Object.keys(listed).filter((name) => !sources.includes(name));

    expect(problems).toEqual([]);
    expect(gone).toEqual([]);
  });

  it('have a value that is not encoded as one ID only where the list says why', () => {
    const list: Record<string, Record<string, { uses: number; why: string }>> = known.as_it_is;
    const problems = sources.flatMap((name) => {
      const found = findValuesAsTheyAre(name, readFileSync(join(APPS, name), 'utf8'));
      const calls = new Set([...Object.keys(found), ...Object.keys(list[name] ?? {})]);

      return [...calls].flatMap((call) => {
        const { uses = 0, why = '' } = list[name]?.[call] ?? {};
        const count = found[call] ?? 0;
        if (count > uses) {
          return [
            `${name}: ${call} is there ${count} times, ${uses} are in the list. An ID needs neither rawPath() nor ` +
              'pathNames(): put it into the text of apiPath as it is, such as apiPath`tasks/${id}`. Only for an ' +
              'address of the app itself, or a value made of names with "/" between them: add the call with its ' +
              'reason to "as_it_is" in data/api-path-guard.json',
          ];
        }
        if (count < uses) {
          return [
            `${name}: ${call} is there ${count} times: lower its number in data/api-path-guard.json`,
          ];
        }
        return why.trim() ? [] : [`${name}: ${call} has no reason in data/api-path-guard.json`];
      });
    });
    const gone = Object.keys(list).filter((name) => !sources.includes(name));

    expect(problems).toEqual([]);
    expect(gone).toEqual([]);
  });

  it('are searched for values that are not encoded as one ID', () => {
    expect(
      findValuesAsTheyAre(
        'x.ts',
        'const a = apiPath`x/${rawPath(id)}/${pathNames(b, "b")}`; const b = [rawPath(id), my.rawPath(id), encodePathId(id)];'
      )
    ).toEqual({ 'rawPath(id)': 2, 'pathNames(b)': 1 });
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
    ["'task/' + id + '/comment'", 1],
    ["id + '/comment'", 1],
    ["base + '/' + id", 1],
    ["'task/' + encodePathId(id, 'id')", 0],
    ["'https://' + host", 0],
    ["'a' + id + 'b'", 0],
    ["fn('task/' + id) + 'x'", 1],
    ["new ClickUpError('Task not found: ' + list + '/' + id)", 0],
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
