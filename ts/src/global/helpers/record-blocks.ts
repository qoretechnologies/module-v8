/**
 * The blocks of a record search
 *
 * The caller asks for a number of records and takes a block with fewer of them for the last one.  Pages of a service
 * are smaller, or have fewer records left after a filter, so a block is filled from as many pages as it takes.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

/** A page of a service: its records, and whether another one can follow */
export interface IRecordPage<T> {
  records: T[];
  hasMore: boolean;
}

/**
 * Returns a function that gives the next records of a search: as many as it is asked for, fewer only at the end or at
 * the limit, and null after the last one
 *
 * An error ends the block; the next call reads the refused page again.
 *
 * @param ErrorClass the error class of the app
 * @param limit the greatest number of records of the search
 * @param readPage reads the next page; it gets the number of records that are still needed
 */
export const createBlockReader = <T>(
  ErrorClass: new (message: string) => Error,
  limit: number,
  readPage: (wanted: number) => Promise<IRecordPage<T>>
): ((blockSize: number) => Promise<T[] | null>) => {
  let buffer: T[] = [];
  let returned = 0;
  let hasMore = true;
  let isReading = false;
  let isGivenUp = false;

  return async (blockSize) => {
    // the caller has given up a block that is still being read, for example after its time limit: the records of that
    // block would be missing in the next ones
    isGivenUp ||= isReading;
    if (isGivenUp) {
      throw new ErrorClass('A block of records was not read in time; start the search again');
    }
    isReading = true;
    try {
      const wanted = Math.min(blockSize, limit - returned);
      while (hasMore && buffer.length < wanted) {
        const page = await readPage(wanted - buffer.length);
        buffer = buffer.concat(page.records);
        hasMore = page.hasMore;
      }
      const block = buffer.slice(0, Math.max(wanted, 0));
      buffer = buffer.slice(block.length);
      returned += block.length;
      return block.length ? block : null;
    } finally {
      isReading = false;
    }
  };
};

/**
 * Returns a function that refuses a page which has been read before: a service that answers with the same page again
 * would keep a search running for ever, or end it too early.  This is for a service that is asked by the number or the
 * offset of a page; use nextListPosition() if the service names the next position.
 *
 * @param ErrorClass the error class of the app
 */
export const createPageCheck = (
  ErrorClass: new (message: string) => Error
): ((position: unknown) => void) => {
  const seen = new Set<string>();

  return (position) => {
    const key = typeof position === 'string' ? position : JSON.stringify(position);
    if (seen.has(key)) {
      throw new ErrorClass('The list is incomplete: the service gave the same page again');
    }
    seen.add(key);
  };
};

/** What tells a page of a service without positions of its own from the others: its first and its last record */
export const getPageKey = <T>(records: T[]): unknown => [records[0], records[records.length - 1]];

/** Returns a function that gives the records of a list in blocks */
export const createListBlockReader = <T>(
  ErrorClass: new (message: string) => Error,
  limit: number,
  records: T[]
): ((blockSize: number) => Promise<T[] | null>) =>
  createBlockReader(ErrorClass, limit, async () => ({ records, hasMore: false }));
