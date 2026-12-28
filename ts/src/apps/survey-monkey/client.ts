/**
 * SurveyMonkey API Client
 *
 * Extends QoreApiClient with SurveyMonkey-specific configuration:
 * - Bearer token authentication (default)
 * - Page-based pagination (page/per_page parameters)
 * - Response structure with 'data' array
 * - Pagination metadata: page, per_page, total
 */

import { QoreApiClient, PaginatedRequestOptions } from '../../global/helpers/QoreApiClient';

export class SurveyMonkeyApiClient extends QoreApiClient {
  constructor() {
    super({
      baseUrl: 'https://api.surveymonkey.com/v3',
      appName: 'survey-monkey',
    });
  }

  /**
   * Items are in 'data' array
   */
  protected getDefaultItemsPath(): string {
    return 'data';
  }

  /**
   * Check if more pages exist based on pagination metadata
   */
  protected hasMorePages(
    response: any,
    currentParams: any,
    items: any[],
    options: PaginatedRequestOptions
  ): boolean {
    const total = response?.total;
    const maxResults = options.maxResults || 500;

    const currentPageItems = response?.data?.length || 0;
    if (!currentPageItems) {
      return false;
    }

    const perPage = response?.per_page || currentParams.per_page || 100;
    if (total !== undefined) {
      // The service total includes pages before the requested starting page.
      const offset = ((response?.page || currentParams.page || 1) - 1) * perPage;
      return offset + currentPageItems < total && items.length < maxResults;
    }

    return currentPageItems >= perPage && items.length < maxResults;
  }

  /**
   * Page-based pagination
   */
  protected getNextPageParams(_response: any, params: any): Record<string, any> {
    const page = (params.page || 1) + 1;
    return { ...params, page };
  }

  /**
   * Initial pagination params with page and per_page
   */
  protected getInitialPaginationParams(options: PaginatedRequestOptions): Record<string, any> {
    return {
      page: 1,
      per_page: options.limit || 100,
      ...options.params,
    };
  }

  /**
   * Default page size
   */
  protected getDefaultPageSize(): number {
    return 100;
  }
}

// Export singleton instance
export const surveyMonkeyClient = new SurveyMonkeyApiClient();
