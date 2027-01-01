import { IQoreAllowedValue, TQoreGetAllowedValuesFunction } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { SENDGRID_CONN_OPTIONS, SendGridError } from '../constants';
import { createSendGridClient } from './constants';
import { readChoices } from '../../../global/helpers/choice-list';

interface ISendGridTemplate {
  id: string;
  name: string;
  versions: Array<{
    id: string;
    active: number;
    name: string;
    thumbnail_url: string;
  }>;
}

/** With a page size the service gives the templates in "result", and the address of the next page */
interface ISendGridTemplatesResponse {
  result?: ISendGridTemplate[];
  templates?: ISendGridTemplate[];
  _metadata?: { next?: string };
}

const PAGE_SIZE = 200;

/** The token of the next page stands in its address */
const getNextPageToken = (next?: string): string | undefined => {
  if (!next) {
    return undefined;
  }
  const token = new URL(next, 'https://api.sendgrid.com').searchParams.get('page_token');

  if (!token) {
    throw new SendGridError(
      'The list is incomplete: the service said that it has more entries, but not where they start'
    );
  }

  return token;
};

const mapTemplateToAllowedValue = (template: ISendGridTemplate): IQoreAllowedValue<string> => {
  const version = template.versions.find((v) => v.active === 1);

  return {
    value: template.id,
    display_name: `${template.name} (Version: ${version?.name || 'N/A'})`,
    ...(version?.thumbnail_url && { image: version.thumbnail_url }),
  };
};

export const getSendGridTemplateAllowedValues: TQoreGetAllowedValuesFunction<
  typeof SENDGRID_CONN_OPTIONS,
  string
> = async (context) => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    ErrorClass: SendGridError,
  });

  const client = createSendGridClient(token);

  try {
    return await readChoices(
      'SendGrid, templates',
      async (position) => {
        const [response] = await client.request({
          url: '/v3/templates',
          qs: {
            generations: 'dynamic',
            page_size: PAGE_SIZE,
            ...(position && { page_token: position }),
          },
          method: 'GET',
        });
        const data = response.body as ISendGridTemplatesResponse;

        return {
          items: data.result ?? data.templates,
          next: getNextPageToken(data._metadata?.next),
        };
      },
      mapTemplateToAllowedValue
    );
  } catch (error) {
    throw new SendGridError(
      `Failed to fetch allowed values for templates: ${error.message || error}`
    );
  }
};
