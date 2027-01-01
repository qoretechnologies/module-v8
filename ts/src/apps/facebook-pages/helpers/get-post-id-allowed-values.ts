// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { Page } from 'facebook-nodejs-business-sdk';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { nextListPosition } from '../../../global/helpers/list-position';
import { FacebookPagesError } from '../constants';
import { createFacebookClient } from './constants';
import { encodeFacebookIds } from './typed-id';

export const getFacebookPostIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context) => {
  const { token, page_id } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    optionFields: ['page_id'],
    ErrorClass: FacebookPagesError,
  });

  const ids = encodeFacebookIds({ page_id });

  try {
    createFacebookClient(token);

    let page = new Page(ids.page_id);

    const pageInfo = await page.read(['id', 'name', 'access_token']);

    const api = createFacebookClient(pageInfo._data.access_token);
    page = new Page(ids.page_id, undefined, undefined, api);

    const posts: Record<string, any>[] = [];
    let hasMore = true;
    const positions = new Set<string>();
    let cursor: string | undefined;

    do {
      const pageCursor = await page.getPosts(['id', 'message', 'created_time', 'full_picture'], {
        limit: 100,
        ...(cursor && { after: cursor }),
      });

      posts.push(...pageCursor);

      hasMore = pageCursor.hasNext() && posts.length < 100;

      if (hasMore) {
        cursor = nextListPosition(
          pageCursor.paging?.cursors?.after,
          positions,
          'Facebook Pages, posts',
          pageCursor.length
        );
      }
    } while (hasMore);

    const allowedValues: IQoreAllowedValue<string>[] = posts.slice(0, 100).map((post: any) => {
      const message = post.message || 'No message';
      const truncatedMessage = message.length > 50 ? message.substring(0, 50) + '...' : message;

      return {
        value: post.id,
        display_name: truncatedMessage,
        desc: `Created: ${post.created_time}\nFull message: ${message}`,
        ...(post.full_picture && { image: post.full_picture }),
      };
    });

    return allowedValues;
  } catch (error) {
    throw new FacebookPagesError(`Failed to fetch post IDs: ${error.message || error}`);
  }
};
