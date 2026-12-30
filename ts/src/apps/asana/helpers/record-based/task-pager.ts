/**
 * Asana Task Pager
 *
 * Asana's task search has no pages: it returns at most 100 tasks and no offset for more.  Its documentation ("Search
 * tasks in a workspace") says to sort by the creation time and to exclude the tasks that were seen already with
 * "created_at.after" or "created_at.before".
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import { AsanaError, MAX_PAGE_SIZE } from './constants';

/** Gets all tasks that match a search, ordered by their creation time */
export class AsanaTaskPager<Task extends { gid: string; created_at?: string }> {
  /** Set when there are no more tasks */
  public done = false;

  /** The creation time of the last task */
  private last?: number;
  /** The tasks of the last page: the next page starts with those that have the last creation time */
  private seen = new Set<string>();

  constructor(
    private readonly fetchTasks: (params: Record<string, string>) => Promise<Task[]>,
    private readonly ascending: boolean
  ) {}

  /** Returns the next tasks; none only if there are no more */
  async next(): Promise<Task[]> {
    if (this.done) {
      return [];
    }

    // The tasks with the last creation time are asked for again, one millisecond wider, as some of them can be missing
    // in the last page
    const params: Record<string, string> = {
      sort_by: 'created_at',
      sort_ascending: String(this.ascending),
      limit: String(MAX_PAGE_SIZE),
    };
    if (this.last !== undefined) {
      params[this.ascending ? 'created_at.after' : 'created_at.before'] = new Date(
        this.last + (this.ascending ? -1 : 1)
      ).toISOString();
    }

    const page = await this.fetchTasks(params);
    const tasks = page.filter((task) => !this.seen.has(task.gid));
    if (page.length < MAX_PAGE_SIZE) {
      this.done = true;
      return tasks;
    }

    const last = Date.parse(page[page.length - 1].created_at ?? '');
    if (Number.isNaN(last)) {
      throw new AsanaError('Asana gave a task without a creation time: the search cannot go on');
    }
    // A full page that does not get past the creation time where it started would be asked for again and again
    if (last === this.last || Date.parse(page[0].created_at ?? '') === last) {
      throw new AsanaError(
        `Asana gives at most ${MAX_PAGE_SIZE} tasks with the same creation time (${new Date(last).toISOString()}), ` +
          'and there can be more: use a narrower filter'
      );
    }
    this.last = last;
    this.seen = new Set(page.map((task) => task.gid));

    return tasks;
  }

  /** Returns true if more than the given number of tasks match */
  async hasMoreThan(count: number): Promise<boolean> {
    let total = 0;
    while (!this.done && total <= count) {
      total += (await this.next()).length;
    }
    return total > count;
  }
}
