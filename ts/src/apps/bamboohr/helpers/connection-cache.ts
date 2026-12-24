// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { IBambooHRConnectionOptions } from '../types';

/** Cache duration: 5 minutes */
const CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * Keeps lists of BambooHR for 5 minutes, for each connection on its own.
 *
 * Two accounts of one company can have different rights, so the key has the token beside the company domain. The
 * token is held in memory only. Only a list that was loaded is stored: a request that fails stores nothing.
 */
export class BambooHRConnectionCache<T> {
  private readonly entries = new Map<string, { value: T; timestamp: number }>();

  /**
   * Returns the stored list of a connection, or loads and stores it.
   *
   * @param options - Connection options (token, company_domain)
   * @param load - Makes the request
   * @param item - What the list belongs to, if a connection has more than one (ex: an employee ID)
   */
  async get(
    { token, company_domain }: IBambooHRConnectionOptions,
    load: () => Promise<T>,
    item?: string
  ): Promise<T> {
    const key = JSON.stringify([company_domain, token, item]);
    const entry = this.entries.get(key);

    if (entry && this.isValid(entry)) {
      return entry.value;
    }

    const value = await load();

    // a token that was replaced is not used again: its lists would stay
    for (const [oldKey, old] of this.entries) {
      if (!this.isValid(old)) {
        this.entries.delete(oldKey);
      }
    }
    this.entries.set(key, { value, timestamp: Date.now() });

    return value;
  }

  /** Forgets all lists */
  clear(): void {
    this.entries.clear();
  }

  private isValid({ timestamp }: { timestamp: number }): boolean {
    return Date.now() - timestamp < CACHE_TTL_MS;
  }
}
