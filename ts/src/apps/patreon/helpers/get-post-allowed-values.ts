import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { QueryBuilder } from 'patreon-api.ts';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { PatreonError } from '../constants';
import { createPatreonClient, toPatreonChoicePage } from './constants';
import { readChoices } from '../../../global/helpers/choice-list';
import { encodePathId } from '../../../global/helpers/path-id';

type PatreonPost = {
  id: string;
  attributes: {
    title: string | null;
    content: string | null;
    published_at: string | null;
    url: string | null;
    is_paid: boolean | null;
    is_public: boolean | null;
  };
};

const mapPatreonPostToAllowedValue = (item: PatreonPost): IQoreAllowedValue<string> => {
  const accessLabel = item.attributes.is_public
    ? 'Public'
    : item.attributes.is_paid
      ? 'Paid Only'
      : 'Private';

  const publishedDate = item.attributes.published_at
    ? new Date(item.attributes.published_at).toLocaleDateString()
    : 'Not Published';

  return {
    value: item.id,
    display_name: item.attributes.title || 'Untitled Post',
    desc: `Access: ${accessLabel}\n` + `Published: ${publishedDate}\n`,
  };
};

export const getPatreonPostAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context) => {
  const { token, campaignId } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    optionFields: ['campaignId'],
    ErrorClass: PatreonError,
  });

  const campaign = encodePathId(campaignId, 'campaignId', PatreonError);

  try {
    const client = createPatreonClient(token);
    const getQuery = (cursor?: string) =>
      QueryBuilder.campaignPosts
        .setAttributes({
          post: ['title', 'content', 'published_at', 'url', 'is_paid', 'is_public'],
        })
        .setRequestOptions({
          count: 100,
          ...(cursor && { cursor }),
        });

    return await readChoices(
      'Patreon, posts of a campaign',
      async (position) =>
        toPatreonChoicePage(await client.fetchCampaignPosts(campaign, getQuery(position))),
      mapPatreonPostToAllowedValue
    );
  } catch (error) {
    throw new PatreonError('Failed to fetch post allowed values: ' + error);
  }
};
