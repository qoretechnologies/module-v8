// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * The frame of the tests of apps that create or write several records: a stand-in service stores each record that it
 * accepts under the next ID and refuses each record whose name starts with "bad", as the service documents.
 * A test compares every ID and every place that the app gives with what the stand-in stored.
 */

/** If the stand-in refuses a record with this name */
export const isRefused = (name: unknown): boolean =>
  typeof name === 'string' && name.startsWith('bad');

/** The records that a stand-in stored, by their IDs, which are "1", "2", ... */
export class StoredRecords {
  readonly names = new Map<string, string>();
  private next = 0;

  /** Stores a record and gives its ID */
  add(name: string): string {
    const id = `${++this.next}`;
    this.names.set(id, name);
    return id;
  }
}

/** The names of records: "n1", "n2", ..., and "bad<place>" at each of the places given, counted from 1 */
export const getNames = (count: number, refused: number[] = []): string[] =>
  Array.from({ length: count }, (_, i) => (refused.includes(i + 1) ? `bad${i + 1}` : `n${i + 1}`));

/**
 * The cases of qoretechnologies/qore#10089 for a service that takes batches of the size given: a refused record at the
 * start, in the middle and at the end of a batch and in a batch after the first; all accepted; all refused; one record
 * only
 */
export const getWriteCases = (batchSize: number): [string, string[]][] => [
  ['all records are accepted', getNames(3)],
  ['the first record is refused', getNames(3, [1])],
  ['a record in the middle is refused', getNames(3, [2])],
  ['the last record is refused', getNames(3, [3])],
  ['a record of a later batch is refused', getNames(batchSize + 3, [batchSize + 2])],
  ['all records are refused', getNames(3, [1, 2, 3])],
  ['the only record is accepted', getNames(1)],
  ['the only record is refused', getNames(1, [1])],
];

/** The places of the records of the batch that has the first refused record, counted from 1 */
export const getFirstFailingBatch = (names: string[], batchSize: number): number[] => {
  const first = names.findIndex(isRefused);
  if (first < 0) {
    return [];
  }
  const start = first - (first % batchSize);
  return Array.from({ length: Math.min(batchSize, names.length - start) }, (_, i) => start + i + 1);
};

/** What a call that creates records ended with */
export interface ICreationOutcome {
  result?: any;
  error?: any;
}

/**
 * Checks the outcome of creating the records with these names against what the stand-in stored: an app sends its
 * records in batches of the size given and sends no batch after the first one with a refused record
 *
 * Every ID that the app gives, in its result or in the "created" of its error, must be that of the record at its place;
 * "not_created" must have every refused record and every record that was not sent, and no other one.
 *
 * @param idColumn the column of the result with the IDs
 * @param ordered if the app sends the records one after the other, so that the stand-in stores them in their order;
 * false for an app that sends records at the same time
 */
export const expectCreation = (
  { result, error }: ICreationOutcome,
  names: string[],
  stored: StoredRecords,
  batchSize: number,
  idColumn = 'id',
  ordered = true
): void => {
  const batch = getFirstFailingBatch(names, batchSize);
  const sent = batch.length ? batch[batch.length - 1] : names.length;
  // the stand-in stored each accepted record that was sent, in the order of the records if they are sent so
  const accepted = names.slice(0, sent).filter((name) => !isRefused(name));
  const storedNames = [...stored.names.values()];
  expect(ordered ? storedNames : [...storedNames].sort()).toEqual(
    ordered ? accepted : [...accepted].sort()
  );

  if (!batch.length) {
    expect(error).toBeUndefined();
    const ids: unknown[] = result?.[idColumn];
    expect(ids).toHaveLength(names.length);
    ids.forEach((id, i) => expect(stored.names.get(String(id))).toBe(names[i]));
    return;
  }

  expect(result).toBeUndefined();
  expect(error).toBeInstanceOf(Error);
  const created: { record: number; id: unknown }[] = error.created;
  expect(created.map(({ record }) => record)).toEqual(
    names.slice(0, sent).flatMap((name, i) => (isRefused(name) ? [] : [i + 1]))
  );
  created.forEach(({ record, id }) => expect(stored.names.get(String(id))).toBe(names[record - 1]));
  expect(error.not_created).toEqual(
    names.flatMap((name, i) => (i >= sent || isRefused(name) ? [i + 1] : []))
  );
  expect(error.message).toContain(`the first failure: record ${names.findIndex(isRefused) + 1}: `);
};
