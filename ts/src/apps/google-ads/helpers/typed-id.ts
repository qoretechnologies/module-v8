// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { GoogleAdsError } from '../constants';

/** The options that have an ID of Google Ads; each of them can be typed */
const ID_OPTIONS = [
  'campaign_id',
  'ad_group_id',
  'ad_id',
  'criterion_id',
  'budget_id',
  'strategy_id',
  'conversion_action_id',
  'user_list_id',
];

/**
 * Checks an ID of Google Ads and returns it as text without the spaces around it.
 *
 * The IDs are whole numbers of up to 64 bits, more than a number of JavaScript holds exactly, so that they stay text.
 * They stand in queries and in resource names, where any other text would mean something else.
 *
 * @param id the ID that the caller gave
 * @param option the name of the option, for the error
 */
export const googleAdsId = (id: unknown, option: string): string => {
  const text = typeof id === 'string' || typeof id === 'number' ? String(id).trim() : '';

  if (!/^[1-9]\d{0,18}$/.test(text)) {
    throw new GoogleAdsError(
      `The option "${option}" needs an ID, a whole number from 1 on; got ${JSON.stringify(id) ?? 'no value'}`
    );
  }

  return text;
};

/** Checks every ID that the options have; one without a value is the matter of the action */
export const checkGoogleAdsIds = (opts: Record<string, unknown> | undefined): void => {
  for (const option of ID_OPTIONS) {
    const id = opts?.[option];

    if (id !== undefined && id !== null && id !== '') {
      googleAdsId(id, option);
    }
  }
};
