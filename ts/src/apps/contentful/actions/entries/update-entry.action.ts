import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../../global/helpers';
import { encodePathId } from '../../../../global/helpers/path-id';
import { getContentfulScopedClient } from '../../client';
import { CONTENTFUL_APP_NAME, ContentfulError } from '../../constants';
import { getContentfulEntryAllowedValues } from '../../helpers/get-entry-allowed-values';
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
import { getGivenOption } from '../../../../global/helpers/given-option';

const action = 'update_entry';

const options = {
  ...contentfulBaseWithContentTypeOptions,
  entry_id: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getContentfulEntryAllowedValues,
    depends_on: ['content_type_id'],
  },
  fields: {
    type: 'hash',
    required: true,
    required_groups: ['update_field'],
    get_dynamic_type: getContentfulEntryFieldOptions,
    depends_on: ['content_type_id'],
  },
} satisfies TQoreOptions;

const UpdateEntry = QoreAppCreator.createLocalizedAction<typeof options>({
  app: CONTENTFUL_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  response_type: ContentfulEntryResponseType,
  get_dynamic_response_type: getContentfulEntryDynamicResponseType,
  api_function: async (obj, _opts, context) => {
    const { space_id, entry_id, fields } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      optionFields: ['space_id', 'entry_id', 'fields'],
      ErrorClass: ContentfulError,
    });

    const environmentId =
      getGivenOption(obj, 'environment_id', 'use "master"', ContentfulError) || 'master';

    try {
      // the ID is checked before the first request, which reads the default locale
      const entryId = encodePathId(entry_id, 'entry_id', ContentfulError);
      const client = getContentfulScopedClient(context, space_id, environmentId);
      const defaultLocale = await getDefaultLocale(client);

      const currentEntry = await client.entry.get({ entryId });
      const updatedFields = wrapFieldsWithLocale(fields as Record<string, unknown>, defaultLocale);

      const mergedFields = {
        ...(currentEntry.fields as Record<string, Record<string, unknown>>),
        ...updatedFields,
      };

      const updatedEntry = await client.entry.update(
        { entryId },
        {
          sys: { version: currentEntry.sys.version } as any,
          fields: mergedFields,
        }
      );

      return flattenEntry(updatedEntry, defaultLocale);
    } catch (error) {
      throw new ContentfulError(`Failed to update entry: ${error}`);
    }
  },
});

export default UpdateEntry;
