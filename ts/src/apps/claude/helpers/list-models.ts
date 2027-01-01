// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { ModelInfo } from '@anthropic-ai/sdk/resources/models';
import { nextListPosition } from '../../../global/helpers/list-position';
import { ClaudeError } from '../constants';
import { createClaudeClient } from './constants';

const MAX_PAGES = 100;
// the most that the service gives on a page
const PAGE_SIZE = 1000;

/**
 * Gives every model once.  A list that cannot be read to its end is an error.
 */
export const listClaudeModels = async (token: string): Promise<ModelInfo[]> => {
  const client = createClaudeClient(token);
  const models = new Map<string, ModelInfo>();
  const positions = new Set<string>();
  let position: string | undefined;

  for (let page = 0; page < MAX_PAGES; ++page) {
    const response = await client.models.list({
      limit: PAGE_SIZE,
      ...(position ? { after_id: position } : {}),
    });
    response.data.forEach((model) => models.set(model.id, model));
    if (!response.has_more) {
      return [...models.values()];
    }
    position = nextListPosition(response.last_id, positions);
  }

  throw new ClaudeError(`The list of models is incomplete: it was cut after ${MAX_PAGES} pages`);
};
