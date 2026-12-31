import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { readChoices } from '../../../global/helpers/choice-list';
import { YouTubeError } from '../constants';
import { createYouTubeClient } from './constants';

export const getYouTubeUserVideosAllowedValues: TQoreGetAllowedValuesFunction<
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
    const userChannelResponse = await client.channels.list({
      mine: true,
      part: ['contentDetails'],
    });

    const uploadsPlaylistId =
      userChannelResponse.data.items?.[0].contentDetails?.relatedPlaylists?.uploads;

    if (!uploadsPlaylistId) {
      throw new YouTubeError('No uploads playlist found for the user.');
    }

    return await readChoices(
      'YouTube, videos',
      async (pageToken) => {
        const { data } = await client.playlistItems.list({
          part: ['contentDetails', 'snippet', 'status'],
          playlistId: uploadsPlaylistId,
          maxResults: 50,
          pageToken,
        });
        return { items: data.items, next: data.nextPageToken };
      },
      (item): IQoreAllowedValue<string> => ({
        value: item.snippet!.resourceId!.videoId!,
        display_name: item.snippet?.title || 'No title',
        ...(item.snippet?.thumbnails?.default && {
          image: item.snippet.thumbnails.default.url as string,
        }),
      })
    );
  } catch (error) {
    throw new YouTubeError(`Failed to fetch video categories: ${error.message || error}`);
  }
};
