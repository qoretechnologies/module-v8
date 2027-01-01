import { EQoreAppActionCode, QoreAppCreator } from '@qoretechnologies/ts-toolkit';
import { DEFAULT_TRIGGER_POLL_ITEM_LIMIT } from '../../../global/constants';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { pollCreatedItemsForTrigger } from '../../../global/helpers/event-triggers';
import { YOUTUBE_APP_NAME, YouTubeError } from '../constants';
import { getYouTubeUserVideosAllowedValues } from '../helpers/get-user-video-allowed-values';
import { createYouTubeClient } from '../helpers/constants';
import { typedId } from '../helpers/typed-id';

const YouTubeNewVideoCommentTrigger = QoreAppCreator.createLocalizedTrigger({
  app: YOUTUBE_APP_NAME,
  action: 'new_video_comment',
  action_code: EQoreAppActionCode.EVENT,
  options: {
    video: {
      type: 'string',
      required: true,
      allowed_values_creatable: true,
      get_allowed_values: getYouTubeUserVideosAllowedValues,
    },
  },
  event_function: async (context, update, should_stop) => {
    const { token, video } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      optionFields: ['video'],
      ErrorClass: YouTubeError,
    });

    const videoId = typedId(video, 'video');
    const getItems = () => {
      return fetchLatestComments({
        token,
        video: videoId,
      });
    };

    await pollCreatedItemsForTrigger({
      trigger_name: 'youtube_new_video_comment',
      listLimit: DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
      uniqueField: 'id',
      getItems,
      update,
      should_stop,
    });
  },
  get_example_event_data: async (context) => {
    const { token, video } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      optionFields: ['video'],
      ErrorClass: YouTubeError,
    });

    const comments = await fetchLatestComments({
      token,
      video: typedId(video, 'video'),
    });

    return comments?.length ? comments[0] : null;
  },
  event_info: {
    desc: 'YouTube New Video Comment Trigger Event Info',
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
              channelId: { type: 'string' },
              videoId: { type: 'string' },
              topLevelComment: {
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
                          channelId: { type: 'string' },
                          videoId: { type: 'string' },
                          textDisplay: { type: 'string' },
                          textOriginal: { type: 'string' },
                          authorDisplayName: { type: 'string' },
                          authorProfileImageUrl: { type: 'string' },
                          authorChannelUrl: { type: 'string' },
                          authorChannelId: {
                            type: {
                              type: 'hash',
                              fields: {
                                value: { type: 'string' },
                              },
                            },
                          },
                          canRate: { type: 'bool' },
                          viewerRating: { type: 'string' },
                          likeCount: { type: 'integer' },
                          publishedAt: { type: 'string' },
                          updatedAt: { type: 'string' },
                        },
                      },
                    },
                  },
                },
              },
              canReply: { type: 'bool' },
              totalReplyCount: { type: 'integer' },
              isPublic: { type: 'bool' },
            },
          },
        },
      },
    },
  },
});

const fetchLatestComments = async (options: {
  token: string;
  video: string;
}): Promise<Array<Record<string, any>>> => {
  const pageSize = DEFAULT_TRIGGER_POLL_ITEM_LIMIT;
  const { token, video } = options;

  try {
    const client = createYouTubeClient(token);

    const params = { order: 'time', textFormat: 'html', maxResults: pageSize };

    const response = await client.commentThreads.list({
      part: ['snippet', 'replies'],
      videoId: video,
      ...params,
    });

    return response.data.items || [];
  } catch (error) {
    throw new YouTubeError(`Failed to fetch latest video comments: ${error.message || error}`);
  }
};

export default YouTubeNewVideoCommentTrigger;
