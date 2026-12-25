// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/** A stored value is loaded again after this time (milliseconds) */
export const EXPIRING_STORE_LIFETIME = 5 * 60_000;

/**
 * Keeps what an app has loaded for 5 minutes, for each connection on its own, such as the fields of a table: what is
 * added in the service appears after this time.
 *
 * Use it where nothing tells that something is missing in the stored value. For a value in which names are looked up,
 * a ConnectionStore loads a new name earlier.
 */
export class ExpiringStore<T> {
  private readonly entries = new Map<string, { value: T; loadedAt: number }>();

  /**
   * Returns the stored value, or loads and stores it. After a request that failed nothing is stored.
   *
   * @param key what the value belongs to: the server or account, the token, as two connections of one account can have
   *   different rights, and the table or the like; it is held in memory only
   * @param load makes the requests and returns the complete value
   * @param isFinal returns false for a value that is not to be stored, as the next call can get a better one
   */
  async get(
    key: readonly (string | undefined)[],
    load: () => Promise<T>,
    isFinal: (value: T) => boolean = () => true
  ): Promise<T> {
    const id = JSON.stringify(key);
    const entry = this.entries.get(id);

    if (entry && this.isValid(entry)) {
      return entry.value;
    }

    const value = await load();

    // a token that was replaced is not used again: its values would stay
    for (const [oldId, old] of this.entries) {
      if (!this.isValid(old)) {
        this.entries.delete(oldId);
      }
    }
    if (isFinal(value)) {
      this.entries.set(id, { value, loadedAt: Date.now() });
    }

    return value;
  }

  /** Forgets all values */
  clear(): void {
    this.entries.clear();
  }

  private isValid({ loadedAt }: { loadedAt: number }): boolean {
    const age = Date.now() - loadedAt;
    // the age is negative after the clock was set back
    return age >= 0 && age < EXPIRING_STORE_LIFETIME;
  }
}
