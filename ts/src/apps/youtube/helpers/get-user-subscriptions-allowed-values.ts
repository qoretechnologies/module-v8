import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { readChoices } from '../../../global/helpers/choice-list';
import { YouTubeError } from '../constants';
import { createYouTubeClient } from './constants';

export const getYouTubeUserSubscriptionsAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context) => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    ErrorClass: YouTubeError,
  });

  const client = createYouTubeClient(token);
  try {
    return await readChoices(
      'YouTube, subscriptions',
      async (pageToken) => {
        const { data } = await client.subscriptions.list({
          mine: true,
          part: ['snippet'],
          maxResults: 50,
          pageToken,
        });
        return { items: data.items, next: data.nextPageToken };
      },
      (item): IQoreAllowedValue<string> => ({
        // snippet.channelId is the channel of the subscriber
        value: item.snippet!.resourceId!.channelId!,
        display_name: item.snippet?.title || 'No title',
        ...(item.snippet?.thumbnails?.default && {
          image: item.snippet.thumbnails.default.url as string,
        }),
        ...(item.snippet?.description && {
          desc: item.snippet.description,
        }),
      })
    );
  } catch (error) {
    throw new YouTubeError(`Failed to fetch user subscriptions: ${error.message || error}`);
  }
};
