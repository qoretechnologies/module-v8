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
