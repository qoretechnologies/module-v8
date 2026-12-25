// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/** A stored value that is younger than this is not loaded again for something that is not in it (milliseconds) */
export const CONNECTION_STORE_RELOAD_AFTER = 60_000;

/**
 * Keeps what an app has loaded for the connection that it served last, such as the IDs of its tables by name.
 *
 * A value is stored only when it has been loaded completely: after a request that failed, the next call loads it
 * again. Callers use the value that a call returns, never one that is read from the store later, as another
 * connection's value can be there by then.
 */
export class ConnectionStore<T> {
  private stored: { key: string; value: T; loadedAt: number } | null = null;

  /**
   * Returns the stored value of a connection, or loads and stores it.
   *
   * @param key identifies the connection, for example its token; it is held in memory only
   * @param load makes the requests and returns the complete value
   */
  async get(key: string, load: () => Promise<T>): Promise<T> {
    return this.stored?.key === key ? this.stored.value : this.reload(key, load);
  }

  /**
   * Looks something up in the value of a connection.
   *
   * What is not in a stored value can have been created since: the value is loaded once more then, before the error
   * is raised. A value that was loaded less than a minute ago is not loaded again: a load can take many requests, and
   * a wrong name that is used again and again would otherwise use up the connection's request limit.
   *
   * @param key identifies the connection
   * @param load makes the requests and returns the complete value
   * @param find returns what is looked for in the value given, and throws an error if it is not there
   */
  async find<R>(key: string, load: () => Promise<T>, find: (value: T) => R): Promise<R> {
    if (this.stored?.key === key) {
      const { value, loadedAt } = this.stored;
      const age = Date.now() - loadedAt;
      try {
        return find(value);
      } catch (error) {
        // the age is negative after the clock was set back
        if (age >= 0 && age < CONNECTION_STORE_RELOAD_AFTER) {
          throw error;
        }
      }
    }
    return find(await this.reload(key, load));
  }

  /** Forgets the stored value */
  clear(): void {
    this.stored = null;
  }

  /** Loads and stores the value of a connection, also if one is stored */
  async reload(key: string, load: () => Promise<T>): Promise<T> {
    const value = await load();
    this.stored = { key, value, loadedAt: Date.now() };
    return value;
  }
}
