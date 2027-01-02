import { youtube_v3 } from '@googleapis/youtube';
import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { pick, pickBy } from 'lodash';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { idText } from '../../../global/helpers/path-id';
import { YOUTUBE_APP_NAME, YouTubeError } from '../constants';
import { createYouTubeClient } from '../helpers/constants';
import { getYouTubeCategoryAllowedValues } from '../helpers/get-category-allowed-values';
import { getYouTubeUserVideosAllowedValues } from '../helpers/get-user-video-allowed-values';

const action = 'update_video_details';

// the values of a video that an update can set, by the part that has them; containsSyntheticMedia is missing, as the
// service does not return it
const SNIPPET_VALUES = [
  'title',
  'description',
  'tags',
  'categoryId',
  'defaultLanguage',
  'defaultAudioLanguage',
] as const;
const STATUS_VALUES = [
  'privacyStatus',
  'publishAt',
  'license',
  'embeddable',
  'publicStatsViewable',
  'selfDeclaredMadeForKids',
] as const;

/** Returns the entries that have a value */
const given = <T extends object>(values: T): Partial<T> =>
  pickBy(values, (value) => value !== undefined && value !== null) as Partial<T>;

/**
 * Returns whether the video is still to be published at a set time: only a private video can have such a time, and
 * YouTube publishes a video at once if the time has passed.
 */
const isPending = ({ privacyStatus, publishAt }: youtube_v3.Schema$VideoStatus): boolean =>
  privacyStatus === 'private' && !!publishAt && Date.parse(publishAt) > Date.now();

const options = {
  title: {
    type: 'string',
    required: false,
  },
  video: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getYouTubeUserVideosAllowedValues,
  },
  category: {
    type: 'string',
    required: false,
    get_allowed_values: getYouTubeCategoryAllowedValues,
  },
  privacy: {
    type: 'string',
    required: false,
    allowed_values: [
      { value: 'public', display_name: 'Public' },
      { value: 'private', display_name: 'Private' },
      { value: 'unlisted', display_name: 'Unlisted' },
    ],
  },
  description: {
    type: 'string',
    required: false,
  },
  forKids: {
    type: 'bool',
    required: false,
  },
  tags: {
    type: {
      type: 'list',
      element_type: 'string',
    },
    required: false,
  },
} satisfies TQoreOptions;

const updateVideoDetails = QoreAppCreator.createLocalizedAction<typeof options>({
  app: YOUTUBE_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { token, video: givenVideo } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token'],
      optionFields: ['video'],
      ErrorClass: YouTubeError,
    });

    const video = idText(givenVideo, 'video', YouTubeError);

    const client = createYouTubeClient(token);
    const { forKids, description, tags, category, privacy, title } = obj || {};

    // an empty list of tags is no value: it does not clear the tags of the video
    const newTags = Array.isArray(tags) && tags.length > 0 ? tags : undefined;
    const givenSnippet = given({ title, description, tags: newTags, categoryId: category });
    const givenStatus = given({
      privacyStatus: privacy,
      // the property madeForKids is what YouTube decides; this one is the declaration of the owner
      selfDeclaredMadeForKids: typeof forKids === 'boolean' ? forKids : undefined,
    });

    const parts: string[] = [];
    if (Object.keys(givenSnippet).length) parts.push('snippet');
    if (Object.keys(givenStatus).length) parts.push('status');

    if (!parts.length) {
      throw new YouTubeError(
        'Nothing to update: provide at least one of title, description, tags, category, privacy, or forKids.'
      );
    }

    if (givenSnippet.categoryId !== undefined) {
      if (!/^\d+$/.test(String(category).trim())) {
        throw new YouTubeError(
          'Invalid category: must be a numeric video category ID (string of digits).'
        );
      }
      givenSnippet.categoryId = String(category).trim();
    }

    const fail = (error: any) =>
      new YouTubeError(`Failed to ${humanizeNameTitle(action)}: ${error?.message || error}`);

    // YouTube replaces each part as a whole and clears or resets what the request leaves out, so the current values are
    // sent as well.  What somebody else changes between the two requests is overwritten.
    let current: youtube_v3.Schema$Video | undefined;
    try {
      const response = await client.videos.list({ part: parts, id: [video] });
      current = response.data.items?.[0];
    } catch (error: any) {
      throw fail(error);
    }

    if (!current) {
      throw new YouTubeError(`Video with ID ${video} not found`);
    }

    const requestBody: youtube_v3.Schema$Video = { id: video };

    if (parts.includes('snippet')) {
      requestBody.snippet = { ...given(pick(current.snippet, SNIPPET_VALUES)), ...givenSnippet };
      if (!requestBody.snippet.categoryId) {
        throw new YouTubeError(
          'Could not resolve current categoryId. Provide a valid numeric category ID.'
        );
      }
    }

    if (parts.includes('status')) {
      requestBody.status = { ...given(pick(current.status, STATUS_VALUES)), ...givenStatus };
      if (!isPending(requestBody.status)) {
        delete requestBody.status.publishAt;
      }
    }

    try {
      const response = await client.videos.update({ part: parts, requestBody });

      return response.data;
    } catch (error: any) {
      throw fail(error);
    }
  },
  response_type: {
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
                },
              },
            },
            channelTitle: { type: 'string' },
            categoryId: { type: 'string' },
            liveBroadcastContent: { type: 'string' },
            localized: {
              type: {
                type: 'hash',
                fields: {
                  title: { type: 'string' },
                  description: { type: 'string' },
                },
              },
            },
            defaultAudioLanguage: { type: 'string' },
          },
        },
      },
    },
  },
});

export default updateVideoDetails;
