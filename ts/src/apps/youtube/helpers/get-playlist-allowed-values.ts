import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { readChoices } from '../../../global/helpers/choice-list';
import { YouTubeError } from '../constants';
import { createYouTubeClient } from './constants';

export const getYouTubeUserPlaylistsAllowedValues: TQoreGetAllowedValuesFunction<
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
      'YouTube, playlists',
      async (pageToken) => {
        const { data } = await client.playlists.list({
          mine: true,
          part: ['snippet'],
          maxResults: 50,
          pageToken,
        });
        return { items: data.items, next: data.nextPageToken };
      },
      (item): IQoreAllowedValue<string> => ({
        value: item.id!,
        display_name: item.snippet?.title || 'No title',
        desc: item.snippet?.description || 'No description',
        ...(item.snippet?.thumbnails?.default && {
          image: item.snippet.thumbnails.default.url as string,
        }),
      })
    );
  } catch (error) {
    throw new YouTubeError(`Failed to fetch user playlists: ${error.message || error}`);
  }
};
