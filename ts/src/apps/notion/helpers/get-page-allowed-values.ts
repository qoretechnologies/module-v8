// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { PageObjectResponse } from '@notionhq/client/build/src/api-endpoints';
import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { nextListPosition } from '../../../global/helpers/list-position';
import { NotionError } from '../constants';
import { createNotionClient } from './constants';

export const getNotionPageAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context) => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    ErrorClass: NotionError,
  });

  try {
    const notion = createNotionClient(token);
    const allPages: IQoreAllowedValue<string>[] = [];
    const positions = new Set<string>();
    let nextCursor: string | undefined = undefined;
    let hasMore = true;

    while (hasMore && allPages.length < 1000) {
      const pagesResponse = await notion.search({
        filter: {
          property: 'object',
          value: 'page',
        },
        sort: {
          direction: 'descending',
          timestamp: 'last_edited_time',
        },
        page_size: 100,
        ...(nextCursor && { start_cursor: nextCursor }),
      });

      for (const page of pagesResponse.results as PageObjectResponse[]) {
        let pageTitle = `Page ${page.id.substring(0, 8)}`;

        if (page.properties) {
          const titleProp =
            page.properties.title ||
            page.properties.Name ||
            page.properties.Title ||
            page.properties.name;

          if (titleProp && 'title' in titleProp && titleProp.title?.length > 0) {
            pageTitle = titleProp.title[0].plain_text || pageTitle;
          }
        }

        const createdTime = new Date(page.created_time).toLocaleString();
        const lastEditedTime = new Date(page.last_edited_time).toLocaleString();

        let createdBy = 'Unknown';
        if (page.created_by?.object === 'user') {
          if ('name' in page.created_by && page.created_by.name) {
            createdBy = page.created_by.name as string;
          } else if ('id' in page.created_by) {
            createdBy = `User ${page.created_by.id.substring(0, 8)}`;
          }
        }

        const pageUrl = page.url || `https://notion.so/${page.id.replace(/-/g, '')}`;

        allPages.push({
          value: page.id,
          display_name: pageTitle,
          desc:
            `ID: ${page.id}\n` +
            `Created: ${createdTime}\n` +
            `Created by: ${createdBy}\n` +
            `Last edited: ${lastEditedTime}\n` +
            `URL: ${pageUrl}`,
        });
      }

      hasMore = pagesResponse.has_more;

      if (hasMore && allPages.length < 1000) {
        nextCursor = nextListPosition(
          pagesResponse.next_cursor,
          positions,
          'Notion, pages',
          pagesResponse.results.length
        );
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }

    return allPages;
  } catch (error) {
    throw new NotionError(`Failed to fetch pages: ${error.message || error}`);
  }
};
