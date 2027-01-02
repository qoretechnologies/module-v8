import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../../global/helpers';
import { encodePathId } from '../../../../global/helpers/path-id';
import { getContentfulScopedClient } from '../../client';
import { CONTENTFUL_APP_NAME, ContentfulError } from '../../constants';
import { contentfulBaseOptions } from '../../helpers/shared-options';
import { getContentfulAssetAllowedValues } from '../../helpers/get-asset-allowed-values';
import { getGivenOption } from '../../../../global/helpers/given-option';

const action = 'unpublish_asset';

const options = {
  ...contentfulBaseOptions,
  asset_id: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getContentfulAssetAllowedValues,
  },
} satisfies TQoreOptions;

const UnpublishAsset = QoreAppCreator.createLocalizedAction<typeof options>({
  app: CONTENTFUL_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  response_type: {
    type: 'hash',
    fields: {
      id: { type: 'string', short_desc: 'Asset ID' },
      version: { type: 'int', short_desc: 'Current version number' },
    },
  },
  api_function: async (obj, _opts, context) => {
    const { space_id, asset_id } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      optionFields: ['space_id', 'asset_id'],
      ErrorClass: ContentfulError,
    });

    const environmentId =
      getGivenOption(obj, 'environment_id', 'use "master"', ContentfulError) || 'master';

    try {
      const client = getContentfulScopedClient(context, space_id, environmentId);
      const unpublished = await client.asset.unpublish({
        assetId: encodePathId(asset_id, 'asset_id', ContentfulError),
      });

      return {
        id: unpublished.sys.id,
        version: unpublished.sys.version,
      };
    } catch (error) {
      throw new ContentfulError(`Failed to unpublish asset: ${error}`);
    }
  },
});

export default UnpublishAsset;
