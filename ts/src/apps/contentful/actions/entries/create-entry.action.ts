import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../../global/helpers';
import { getContentfulScopedClient } from '../../client';
import { CONTENTFUL_APP_NAME, ContentfulError } from '../../constants';
import { contentfulBaseWithContentTypeOptions } from '../../helpers/shared-options';
import {
  flattenEntry,
  getDefaultLocale,
  wrapFieldsWithLocale,
} from '../../helpers/contentful-type-mapping';
import {
  getContentfulEntryFieldOptions,
  getContentfulEntryDynamicResponseType,
} from '../../helpers/get-dynamic-entry-type';
import { ContentfulEntryResponseType } from '../../response-types';
import { writeAfter } from '../../../../global/helpers/unconfirmed-request';
import { getGivenOption } from '../../../../global/helpers/given-option';
import { idText } from '../../../../global/helpers/path-id';

const action = 'create_entry';

const options = {
  ...contentfulBaseWithContentTypeOptions,
  fields: {
    type: 'hash',
    required: true,
    get_dynamic_type: getContentfulEntryFieldOptions,
    depends_on: ['content_type_id'],
  },
  publish: {
    type: 'bool',
    required: false,
    default_value: false,
  },
} satisfies TQoreOptions;

const CreateEntry = QoreAppCreator.createLocalizedAction<typeof options>({
  app: CONTENTFUL_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  response_type: ContentfulEntryResponseType,
  get_dynamic_response_type: getContentfulEntryDynamicResponseType,
  api_function: async (obj, _opts, context) => {
    const { space_id, content_type_id, fields } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      optionFields: ['space_id', 'content_type_id', 'fields'],
      ErrorClass: ContentfulError,
    });

    const environmentId =
      getGivenOption(obj, 'environment_id', 'use "master"', ContentfulError) || 'master';
    const shouldPublish = obj?.publish === true;

    try {
      // the ID is checked before the first request, which reads the default locale
      const contentTypeId = idText(content_type_id, 'content_type_id', ContentfulError);
      const client = getContentfulScopedClient(context, space_id, environmentId);
      const defaultLocale = await getDefaultLocale(client);
      const wrappedFields = wrapFieldsWithLocale(fields as Record<string, unknown>, defaultLocale);

      let entry = await client.entry.create({ contentTypeId }, { fields: wrappedFields });

      if (shouldPublish) {
        const { id, version } = entry.sys;
        entry = (await writeAfter('The entry was created', () =>
          client.entry.publish({ entryId: id }, { sys: { version } } as any)
        )) as any;
      }

      return flattenEntry(entry, defaultLocale);
    } catch (error) {
      throw new ContentfulError(`Failed to create entry: ${error}`);
    }
  },
});

export default CreateEntry;
