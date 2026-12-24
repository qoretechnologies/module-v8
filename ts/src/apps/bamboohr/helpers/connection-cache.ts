// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { ExpiringStore } from '../../../global/helpers/expiring-store';
import { IBambooHRConnectionOptions } from '../types';

/**
 * Keeps lists of BambooHR for 5 minutes, for each connection on its own.
 *
 * Two accounts of one company can have different rights, so the key has the token beside the company domain.
 */
export class BambooHRConnectionCache<T> {
  private readonly store = new ExpiringStore<T>();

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
    return this.store.get([company_domain, token, item], load);
  }

  /** Forgets all lists */
  clear(): void {
    this.store.clear();
  }
}
