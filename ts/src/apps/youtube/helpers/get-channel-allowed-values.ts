// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { TCustomConnOptions, TQoreGetAllowedValuesFunction } from '@qoretechnologies/ts-toolkit';
import { uniqBy } from 'lodash';
import { MAX_CHOICES } from '../../../global/helpers/choice-list';
import { getYouTubeUserChannelsAllowedValues } from './get-user-channel-allowed-values';
import { getYouTubeUserSubscriptionsAllowedValues } from './get-user-subscriptions-allowed-values';

/** The channels of the user and then the ones that the user has subscribed to, at most MAX_CHOICES in all */
export const getYouTubeChannelAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context) => {
  const [channels, subscriptions] = await Promise.all([
    getYouTubeUserChannelsAllowedValues(context),
    getYouTubeUserSubscriptionsAllowedValues(context),
  ]);

  return uniqBy([...channels, ...subscriptions], 'value').slice(0, MAX_CHOICES);
};
