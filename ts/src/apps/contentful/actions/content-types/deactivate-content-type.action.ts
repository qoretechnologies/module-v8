import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../../global/helpers';
import { encodePathId } from '../../../../global/helpers/path-id';
import { getContentfulScopedClient } from '../../client';
import { CONTENTFUL_APP_NAME, ContentfulError } from '../../constants';
import { contentfulBaseWithContentTypeOptions } from '../../helpers/shared-options';
import { ContentfulContentTypeResponseType } from '../../response-types';
import { getGivenOption } from '../../../../global/helpers/given-option';

const action = 'deactivate_content_type';

const options = {
  ...contentfulBaseWithContentTypeOptions,
} satisfies TQoreOptions;

const DeactivateContentType = QoreAppCreator.createLocalizedAction<typeof options>({
  app: CONTENTFUL_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  response_type: ContentfulContentTypeResponseType,
  api_function: async (obj, _opts, context) => {
    const { space_id, content_type_id } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      optionFields: ['space_id', 'content_type_id'],
      ErrorClass: ContentfulError,
    });

    const environmentId =
      getGivenOption(obj, 'environment_id', 'use "master"', ContentfulError) || 'master';

    try {
      const client = getContentfulScopedClient(context, space_id, environmentId);
      const unpublished = await client.contentType.unpublish({
        contentTypeId: encodePathId(content_type_id, 'content_type_id', ContentfulError),
      });

      return {
        id: unpublished.sys.id,
        name: unpublished.name,
        description: unpublished.description,
        display_field: unpublished.displayField,
        fields: unpublished.fields.map((f) => ({
          id: f.id,
          name: f.name,
          type: f.type,
          required: f.required,
          localized: f.localized,
        })),
      };
    } catch (error) {
      throw new ContentfulError(`Failed to deactivate content type: ${error}`);
    }
  },
});

export default DeactivateContentType;
