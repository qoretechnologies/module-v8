/**
 * Front API Client
 *
 * Extends QoreApiClient with Front-specific configuration:
 * - Bearer token authentication (default)
 * - Fixed base URL: https://api2.frontapp.com
 * - Cursor-based pagination using page_token from _pagination.next URL
 * - Response items in '_results' by default
 * - Removes '_links' from responses
 * - Sends an addition to a merged conversation to the conversation it was merged into
 */

import { isEmpty, omit } from 'lodash';
import {
  BaseRequestOptions,
  PaginatedRequestOptions,
  QoreApiClient,
  RequestOptions,
} from '../../global/helpers/QoreApiClient';
import { apiPath } from '../../global/helpers/path-id';
import { FRONT_APP_NAME } from './constants';

const isConversationId = (id: unknown): id is string =>
  typeof id === 'string' && id.startsWith('cnv_');

/** What a conversation has, and what Front answers when something was added to it */
interface IFrontAdditions {
  messages: { status?: string; message_uid?: string };
  drafts: Record<string, any>;
  comments: Record<string, any>;
  tags: Record<string, never>;
  followers: Record<string, never>;
}

export class FrontApiClient extends QoreApiClient {
  constructor() {
    super({
      baseUrl: 'https://api2.frontapp.com',
      appName: FRONT_APP_NAME,
    });
  }

  /**
   * Add something to a conversation
   *
   * Front redirects the request for a merged conversation with the status 301, and fetch() follows it for a POST with
   * a GET: nothing is added, and the answer is the list or the conversation that the redirect leads to. The request is
   * then sent once more, to the conversation that Front returns for the merged one.
   *
   * @returns The answer of Front, and the ID of the conversation that was changed
   * @throws Error if nothing was added, or if Front did not confirm it
   */
  async addToConversation<List extends keyof IFrontAdditions>(
    conversationId: string,
    list: List,
    body: Record<string, any>,
    options: BaseRequestOptions
  ): Promise<{ answer: IFrontAdditions[List]; conversationId: string }> {
    const answer = await this.requestAddition(conversationId, list, body, options);
    if (answer) {
      return { answer, conversationId };
    }

    const { id } = await this.get<{ id?: unknown }>(apiPath`conversations/${conversationId}`, options);
    const other = isConversationId(id) && id !== conversationId ? id : undefined;
    const next = other && (await this.requestAddition(other, list, body, options));
    if (!next) {
      throw new Error(
        `Nothing was changed in Front: the conversation ${conversationId} was merged into ${other ?? 'another one'}; choose that one`
      );
    }
    return { answer: next, conversationId: other };
  }

  /** Send the request of an addition; the result is undefined if Front only read something */
  private async requestAddition<List extends keyof IFrontAdditions>(
    conversationId: string,
    list: List,
    body: Record<string, any>,
    options: BaseRequestOptions
  ): Promise<IFrontAdditions[List] | undefined> {
    const answer = await this.post<any>(apiPath`conversations/${conversationId}/${list}`, body, options);
    // no answer to an addition has a list or the ID of a conversation
    if (Array.isArray(answer._results) || isConversationId(answer.id)) {
      return undefined;
    }
    // Front confirms these two without a text
    if ((list === 'tags' || list === 'followers') && !isEmpty(answer)) {
      throw new Error(`Front did not confirm the change of the conversation ${conversationId}`);
    }
    return answer;
  }

  /**
   * Front returns items in '_results' by default
   */
  protected getDefaultItemsPath(): string {
    return '_results';
  }

  /**
   * Default page size for Front
   */
  protected getDefaultPageSize(): number {
    return 100;
  }

  /**
   * Front uses cursor-based pagination with page_token extracted from _pagination.next URL
   */
  protected hasMorePages(
    response: any,
    _params: Record<string, any>,
    items: any[],
    options: PaginatedRequestOptions
  ): boolean {
    const maxResults = options.maxResults || 500;
    const nextUrl = response?._pagination?.next;
    return items.length < maxResults && !!nextUrl;
  }

  /**
   * Extract page_token from the _pagination.next URL
   */
  protected getNextPageParams(
    response: any,
    currentParams: Record<string, any>,
    _options: PaginatedRequestOptions
  ): Record<string, any> | null {
    const nextUrl = response?._pagination?.next;
    if (!nextUrl) {
      return null;
    }

    try {
      const urlObj = new URL(nextUrl);
      const pageToken = urlObj.searchParams.get('page_token');
      if (pageToken) {
        return { ...currentParams, page_token: pageToken };
      }
    } catch {
      // Invalid URL, no more pages
    }

    return null;
  }

  /**
   * Initial pagination params with size
   */
  protected getInitialPaginationParams(options: PaginatedRequestOptions): Record<string, any> {
    return {
      size: options.limit || 100,
      ...options.params,
    };
  }

  /**
   * Override processResponse to remove _links from Front API responses
   */
  protected processResponse<T>(response: any, options: RequestOptions): T {
    const processed = super.processResponse<T>(response, options);

    if (processed && typeof processed === 'object' && !Array.isArray(processed)) {
      return omit(processed as Record<string, any>, ['_links']) as T;
    }

    return processed;
  }

  /**
   * Override extractItems to also remove _links from each item
   */
  protected extractItems<T>(response: any, options: PaginatedRequestOptions): T[] {
    const items = super.extractItems<T>(response, options);

    return items.map((item) => {
      if (item && typeof item === 'object') {
        return omit(item as Record<string, any>, ['_links']) as T;
      }
      return item;
    });
  }
}

// Export singleton instance
export const frontClient = new FrontApiClient();
