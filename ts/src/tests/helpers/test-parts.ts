// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { readdirSync } from 'fs';
import { basename, dirname } from 'path';

// Tests of many apps that take long are in a file of their own, such as typed-ids.ts, which Jest does not run itself.
// It is imported by the files typed-ids-1.test.ts, typed-ids-2.test.ts and so on, and each of them runs the tests of
// its share of the apps.  The shares come from the files that there are, so that every app is in exactly one of them:
// for more parts, add a file (and its name to test/docker_test/jest-suites.json)

/**
 * Gives every app to one of the parts, so that the parts have about the same weight
 *
 * @param weights the apps, each with the weight of its tests
 * @param parts the number of parts
 */
export const divide = (weights: Record<string, number>, parts: number): string[][] => {
  const shares = Array.from({ length: parts }, () => ({ weight: 0, apps: [] as string[] }));
  const order = Object.entries(weights).sort(
    ([name, weight], [other, otherWeight]) => otherWeight - weight || (name < other ? -1 : 1)
  );
  for (const [app, weight] of order) {
    const share = shares.reduce((best, next) => (next.weight < best.weight ? next : best));
    share.apps.push(app);
    share.weight += weight;
  }

  return shares.map(({ apps }) => apps);
};

/** The place of a test file among the files of its series, counted from 0, and their number */
export const placeOf = (file: string, files: string[]): [number, number] => {
  const [, series] = /^(.+-)\d+\.test\.ts$/.exec(file) ?? [];
  if (!series) {
    throw new Error(`${file} is no part of a series of test files: its name needs a number`);
  }
  const all = files
    .filter((name) => name.startsWith(series) && /^\d+\.test\.ts$/.test(name.slice(series.length)))
    .sort();

  return [all.indexOf(file), all.length];
};

/** The apps whose tests the test file that runs has */
export const appsOfThisFile = (weights: Record<string, number>): Set<string> => {
  const path = expect.getState().testPath!;
  const [index, parts] = placeOf(basename(path), readdirSync(dirname(path)));

  return new Set(divide(weights, parts)[index]);
};

/**
 * it.each() or describe.each() for a table that can be empty in one of the parts, which Jest refuses; the time limit
 * of a test is in milliseconds
 */
export const eachOf =
  <T>(define: jest.It | jest.Describe, rows: readonly T[]) =>
  (
    name: string,
    body: (...args: T extends readonly any[] ? T : [T]) => unknown,
    timeout?: number
  ) => {
    if (rows.length) {
      (define.each as any)(rows)(name, body, timeout);
    }
  };
