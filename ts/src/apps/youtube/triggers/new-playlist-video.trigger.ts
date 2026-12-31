import { EQoreAppActionCode, QoreAppCreator } from '@qoretechnologies/ts-toolkit';
import {
  DEFAULT_TRIGGER_LIST_LIMIT,
  DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
} from '../../../global/constants';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { pollCreatedItemsForTrigger } from '../../../global/helpers/event-triggers';
import { listItemsForTrigger } from '../../../global/helpers/list-for-trigger';
import { YOUTUBE_APP_NAME, YouTubeError } from '../constants';
import { createYouTubeClient } from '../helpers/constants';

const YouTubeNewPlaylistVideoTrigger = QoreAppCreator.createLocalizedTrigger({
  app: YOUTUBE_APP_NAME,
  action: 'new_playlist_video',
  action_code: EQoreAppActionCode.EVENT,
  options: {
    playlist: {
      type: 'string',
      required: true,
    },
  },
  event_function: async (context, update, should_stop) => {
    const { token, playlist } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      optionFields: ['playlist'],
      ErrorClass: YouTubeError,
    });

    const getItems = () => {
      return fetchLatestVideos({
        token,
        uploadsPlaylistId: playlist,
      });
    };

    await pollCreatedItemsForTrigger({
      trigger_name: 'youtube_new_playlist_video',
      // all pages are read; before, only the first one was
      listLimit: DEFAULT_TRIGGER_LIST_LIMIT,
      listVersion: 2,
      uniqueField: 'id',
      getItems,
      update,
      should_stop,
    });
  },
  get_example_event_data: async (context) => {
    const { token, playlist } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      optionFields: ['playlist'],
      ErrorClass: YouTubeError,
    });

    const videos = await fetchLatestVideos({
      token,
      uploadsPlaylistId: playlist,
      limit: 1,
    });

    return videos?.length ? videos[0] : null;
  },
  event_info: {
    desc: 'YouTube New Playlist Video Trigger Event Info',
    type: {
      type: 'hash',
      fields: {
        kind: { type: 'string' },
        etag: { type: 'string' },
        id: { type: 'string' },
        snippet: {
          type: {
            type: 'hash',
            fields: {
              publishedAt: { type: 'string' },
              channelId: { type: 'string' },
              title: { type: 'string' },
              description: { type: 'string' },
              thumbnails: {
                type: {
                  type: 'hash',
                  fields: {
                    default: {
                      type: {
                        type: 'hash',
                        fields: {
                          url: { type: 'string' },
                          width: { type: 'integer' },
                          height: { type: 'integer' },
                        },
                      },
                    },
                    medium: {
                      type: {
                        type: 'hash',
                        fields: {
                          url: { type: 'string' },
                          width: { type: 'integer' },
                          height: { type: 'integer' },
                        },
                      },
                    },
                    high: {
                      type: {
                        type: 'hash',
                        fields: {
                          url: { type: 'string' },
                          width: { type: 'integer' },
                          height: { type: 'integer' },
                        },
                      },
                    },
                    standard: {
                      type: {
                        type: 'hash',
                        fields: {
                          url: { type: 'string' },
                          width: { type: 'integer' },
                          height: { type: 'integer' },
                        },
                      },
                    },
                    maxres: {
                      type: {
                        type: 'hash',
                        fields: {
                          url: { type: 'string' },
                          width: { type: 'integer' },
                          height: { type: 'integer' },
                        },
                      },
                    },
                  },
                },
              },
              channelTitle: { type: 'string' },
              playlistId: { type: 'string' },
              position: { type: 'integer' },
              resourceId: {
                type: {
                  type: 'hash',
                  fields: {
                    kind: { type: 'string' },
                    videoId: { type: 'string' },
                  },
                },
              },
              videoOwnerChannelTitle: { type: 'string' },
              videoOwnerChannelId: { type: 'string' },
            },
          },
        },
        contentDetails: {
          type: {
            type: 'hash',
            fields: {
              videoId: { type: 'string' },
              videoPublishedAt: { type: 'string' },
            },
          },
        },
        status: {
          type: {
            type: 'hash',
            fields: {
              privacyStatus: { type: 'string' },
            },
          },
        },
      },
    },
  },
});

const fetchLatestVideos = async (options: {
  token: string;
  uploadsPlaylistId: string | undefined;
  limit?: number;
}): Promise<Array<Record<string, any>>> => {
  const { token, uploadsPlaylistId, limit } = options;

  if (!uploadsPlaylistId) {
    throw new YouTubeError('No uploads playlist found for the channel.');
  }

  try {
    const client = createYouTubeClient(token);

    return await listItemsForTrigger(async (next) => {
      const { data } = await client.playlistItems.list({
        part: ['contentDetails', 'snippet', 'status'],
        playlistId: uploadsPlaylistId,
        maxResults: DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
        pageToken: next,
      });

      return { items: data.items, next: data.nextPageToken };
    }, limit);
  } catch (error) {
    throw new YouTubeError(`Failed to fetch latest videos: ${error.message || error}`);
  }
};

export default YouTubeNewPlaylistVideoTrigger;
