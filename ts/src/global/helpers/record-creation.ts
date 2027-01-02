// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/** The greatest number of characters of a reason in the text of the error */
const MAX_REASON_LENGTH = 200;
/** The greatest number of created records that the text of the error lists; all of them are in its "created" */
const MAX_LISTED = 20;

/** The ID of a created record, as the service gives it */
export type TCreatedId = string | number;

/** Whether a value is a usable ID of a created record: a finite number or a nonblank string */
export const isUsableCreatedId = (id: unknown): id is TCreatedId =>
  (typeof id === 'number' && Number.isFinite(id)) ||
  (typeof id === 'string' && id.trim().length > 0);

/** A created record: its place in the given records, from 1, and its ID */
export interface ICreatedRecord {
  record: number;
  id: TCreatedId;
}

/** The class of an app's error: a message and, for some apps, a code */
export type TRecordCreationErrorClass = new (message: string, code?: string) => Error;

/** The places of records, from 1, in ranges: "1-3, 5" */
export const getRecordPlaces = (places: number[]): string => {
  const sorted = [...places].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let end = i;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) {
      ++end;
    }
    parts.push(end === i ? `${sorted[i]}` : `${sorted[i]}-${sorted[end]}`);
    i = end + 1;
  }

  return parts.join(', ');
};

/** A reason as one short line */
const cleanReason = (reason: unknown): string => {
  const line =
    String(reason ?? '')
      .replace(/\s+/g, ' ')
      .trim() || 'no reason given';

  return line.length > MAX_REASON_LENGTH ? `${line.slice(0, MAX_REASON_LENGTH - 3)}...` : line;
};

/**
 * What became of each record of a call that creates several records
 *
 * An app tells, for each record that it sent, whether the service created it (with its ID), refused it (with the
 * service's reason), or did not say (with what happened instead, such as a time limit or an answer without a result
 * for the record).  A record of which nothing is told was not sent if something failed before it, a record or
 * something afterwards (see afterwards()); without a failure, the app had no reason not to send it, so it may exist.
 *
 * finish() gives the IDs in the order of the records if every record was created; otherwise it throws the app's error
 * with the properties that the data provider gives to the caller (see "When only a part of the records is created" in
 * ts/design/record-based-app-development-guide.md):
 * - created: each created record, with its place and ID
 * - not_created: the places of the records that certainly do not exist: those that were refused or not sent
 *
 * A record that may exist is in neither list, and the text says so.
 *
 * @example
 * const creation = new RecordCreation('Leads', records.length);
 * answer.forEach((entry, i) =>
 *   entry.ok ? creation.created(i + 1, entry.id) : creation.refused(i + 1, entry.message)
 * );
 * const ids = creation.finish(MyAppError);
 */
export class RecordCreation {
  private readonly ids = new Map<number, TCreatedId>();
  private readonly refusals = new Map<number, string>();
  private readonly unclear = new Map<number, string>();
  /** The first record that was not created, with its reason, in the order in which the app told it */
  private first?: { record: number; reason: string };
  /** What failed after the records were created, such as reading them back */
  private after?: string;

  /**
   * @param table the name of the table, for the text of the error
   * @param total the number of the given records
   */
  constructor(
    private readonly table: string,
    private readonly total: number
  ) {}

  /** The service created the record at this place, from 1, with this ID */
  created(record: number, id: TCreatedId): void {
    this.check(record);
    this.ids.set(record, id);
  }

  /** The service refused the record at this place, from 1: it certainly does not exist */
  refused(record: number, reason: unknown): void {
    this.check(record);
    const text = cleanReason(reason);
    this.refusals.set(record, text);
    this.first ??= { record, reason: text };
  }

  /** The record at this place, from 1, was sent, and the service did not say whether it created it */
  notConfirmed(record: number, reason: unknown): void {
    this.check(record);
    const text = cleanReason(reason);
    this.unclear.set(record, text);
    this.first ??= { record, reason: text };
  }

  /** If a record was refused or not confirmed: the app sends no more records */
  get failed(): boolean {
    return this.first !== undefined || this.after !== undefined;
  }

  /**
   * Something failed after the records were created, such as reading the created records back: the records keep what
   * was told of them, and finish() throws the error
   */
  afterwards(reason: unknown): void {
    this.after ??= cleanReason(reason);
  }

  /**
   * Gives the IDs of all records in their order, or throws the app's error if a record was not created
   *
   * @param ErrorClass the class of the app's error
   * @param code the code of the error, if any, such as a code for duplicate records
   */
  finish(ErrorClass: TRecordCreationErrorClass, code?: string): TCreatedId[] {
    if (!this.failed && this.ids.size === this.total) {
      return Array.from({ length: this.total }, (_, i) => this.ids.get(i + 1)!);
    }

    const created: ICreatedRecord[] = [...this.ids]
      .sort(([a], [b]) => a - b)
      .map(([record, id]) => ({ record, id }));
    const untold = Array.from({ length: this.total }, (_, i) => i + 1).filter(
      (record) => !this.ids.has(record) && !this.refusals.has(record) && !this.unclear.has(record)
    );
    // only a failure, also one after a record was created, is a reason not to send a record
    const notSent = this.failed ? untold : [];
    const notCreated = [...this.refusals.keys(), ...notSent].sort((a, b) => a - b);
    const unclear = [...this.unclear.keys(), ...(this.failed ? [] : untold)].sort((a, b) => a - b);

    const parts = [
      created.length < this.total
        ? `Only ${created.length} of ${this.total} records were created in table "${this.table}"`
        : `All ${this.total} records were created in table "${this.table}"`,
    ];
    if (this.first) {
      parts.push(`the first failure: record ${this.first.record}: ${this.first.reason}`);
    } else if (created.length < this.total && !this.after) {
      parts.push('the service gave no result for some records');
    }
    if (this.after) {
      parts.push(`afterwards: ${this.after}`);
    }
    if (this.refusals.size) {
      parts.push(`refused: ${getRecordPlaces([...this.refusals.keys()])}`);
    }
    if (notSent.length) {
      parts.push(`not sent: ${getRecordPlaces(notSent)}`);
    }
    if (unclear.length) {
      parts.push(
        `may have been created, look them up before creating them again: ${getRecordPlaces(unclear)}`
      );
    }
    if (created.length) {
      const listed = created
        .slice(0, MAX_LISTED)
        .map(({ record, id }) => `${record} = ${id}`)
        .join(', ');
      const more = created.length > MAX_LISTED ? ` and ${created.length - MAX_LISTED} more` : '';
      parts.push(`created (record = ID): ${listed}${more}`);
    }

    throw Object.assign(new ErrorClass(parts.join('; '), code), {
      created,
      not_created: notCreated,
    });
  }

  private check(record: number) {
    if (!Number.isInteger(record) || record < 1 || record > this.total) {
      throw new RangeError(`record ${record} is not one of the ${this.total} records`);
    }
    if (this.ids.has(record) || this.refusals.has(record) || this.unclear.has(record)) {
      throw new RangeError(`the result of record ${record} was already given`);
    }
  }
}
