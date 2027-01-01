// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { encodePathId } from '../../../global/helpers/path-id';
import { FacebookPagesError } from '../constants';

type TFacebookIdOption = 'page_id' | 'post_id' | 'comment_id';

/** Checks the given IDs and returns each as one name of an address; the SDK writes an ID into the address as it is. */
export const encodeFacebookIds = <Option extends TFacebookIdOption>(
  ids: Record<Option, unknown>
): Record<Option, string> =>
  Object.fromEntries(
    Object.entries(ids).map(([option, id]) => [
      option,
      encodePathId(id, option, FacebookPagesError),
    ])
  ) as Record<Option, string>;
