// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

// getQoreContextRequiredValues() returns only the values that the call names. A name that is taken from its result but
// not named in the call is undefined for every connection; the compiler does not see it if the call leaves out
// `optionFields` or `connectionFields`.
import { EC2Client } from '@aws-sdk/client-ec2';
import { IQoreAppActionWithFunction } from '@qoretechnologies/ts-toolkit';
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import { DescribeAmazonEc2Regions } from '../apps/amazon-ec2/actions';

const HELPER = 'getQoreContextRequiredValues';
const FIELD_LISTS = ['optionFields', 'connectionFields'];

const listTsFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return listTsFiles(file);
    return entry.name.endsWith('.ts') ? [file] : [];
  });

/** Returns the names that a source takes from the helper's result without asking for them, and the number of calls. */
const findNamesNotAskedFor = (
  source: string,
  fileName = 'source.ts'
): { names: string[]; calls: number } => {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const names: string[] = [];
  let calls = 0;

  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      node.initializer.expression.getText() === HELPER
    ) {
      const [options] = node.initializer.arguments;
      calls++;

      if (ts.isObjectLiteralExpression(options)) {
        const asked = options.properties.flatMap((property) =>
          ts.isPropertyAssignment(property) && FIELD_LISTS.includes(property.name.getText())
            ? // a list that the call does not spell out is left to the compiler, which knows its names
              ts.isArrayLiteralExpression(property.initializer)
              ? property.initializer.elements.map((element) =>
                  ts.isStringLiteral(element) ? element.text : '*'
                )
              : ['*']
            : []
        );

        for (const { name, propertyName, dotDotDotToken } of node.name.elements) {
          const taken = (propertyName ?? name).getText();

          if (!dotDotDotToken && !asked.includes(taken) && !asked.includes('*')) {
            const { line } = file.getLineAndCharacterOfPosition(node.getStart());
            names.push(`${fileName}:${line + 1} ${taken}`);
          }
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(file);
  return { names, calls };
};

describe('values that an app takes from its context', () => {
  it('finds a name that the call does not ask for', () => {
    expect(
      findNamesNotAskedFor(`
        const { token, key } = getQoreContextRequiredValues({ context, connectionFields: ['token'] });
        const { a, b: c } = getQoreContextRequiredValues({ context, optionFields: ['a', 'b'] });
        const { d } = getQoreContextRequiredValues({ context, optionFields: fields });
        const { e = 1 } = getQoreContextRequiredValues<TValues>({ context, optionFields: [] });
      `)
    ).toEqual({ names: ['source.ts:2 key', 'source.ts:5 e'], calls: 4 });
  });

  it('are all asked for', () => {
    const root = path.resolve(__dirname, '../apps');
    const found = listTsFiles(root).map((file) =>
      findNamesNotAskedFor(fs.readFileSync(file, 'utf8'), path.relative(root, file))
    );

    expect(found.flatMap(({ names }) => names)).toEqual([]);
    // the check has seen the apps
    expect(found.reduce((sum, { calls }) => sum + calls, 0)).toBeGreaterThan(1000);
  });
});

describe('Amazon EC2 "Describe regions"', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    [{ all_regions: true }, true],
    [{ all_regions: false }, false],
    [{}, false],
  ])('with %j asks for all regions: %j', async (options, expected) => {
    const inputs: unknown[] = [];
    jest.spyOn(EC2Client.prototype, 'send').mockImplementation(async (command: any) => {
      inputs.push(command.input);
      return { Regions: [{ RegionName: 'eu-central-1' }] } as never;
    });

    const action = DescribeAmazonEc2Regions as unknown as IQoreAppActionWithFunction;
    const regions = await action.api_function!(
      options as never,
      {} as never,
      {
        conn_opts: { access_key_id: 'fixture', secret_access_key: 'fixture' },
      } as never
    );

    expect(inputs).toEqual([{ AllRegions: expected }]);
    expect(regions).toEqual([{ region_name: 'eu-central-1' }]);
  });
});
