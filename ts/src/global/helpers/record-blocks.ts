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
