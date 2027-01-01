import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../../global/helpers';
import { getContentfulScopedClient } from '../../client';
import { CONTENTFUL_APP_NAME, ContentfulError } from '../../constants';
import { contentfulBaseOptions } from '../../helpers/shared-options';
import { getContentfulAssetAllowedValues } from '../../helpers/get-asset-allowed-values';
import { isUnconfirmedRequest } from '../../../../global/helpers/unconfirmed-request';
import { encodePathId } from '../../../../global/helpers/path-id';
import { getGivenOption } from '../../../../global/helpers/given-option';

const action = 'delete_asset';

const options = {
  ...contentfulBaseOptions,
  asset_id: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getContentfulAssetAllowedValues,
  },
} satisfies TQoreOptions;

const DeleteAsset = QoreAppCreator.createLocalizedAction<typeof options>({
  app: CONTENTFUL_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  response_type: {
    type: 'hash',
    fields: {
      id: { type: 'string', short_desc: 'Deleted asset ID' },
      deleted: { type: 'bool', short_desc: 'Whether the asset was successfully deleted' },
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

      // Unpublish if published before deleting
      try {
        const asset = await client.asset.get({
          assetId: encodePathId(asset_id, 'asset_id', ContentfulError),
        });
        if ((asset.sys as any).publishedVersion) {
          await client.asset.unpublish({
            assetId: encodePathId(asset_id, 'asset_id', ContentfulError),
          });
        }
      } catch (error) {
        if (isUnconfirmedRequest(error)) {
          throw error;
        }
        // Asset may already be unpublished
      }

      await client.asset.delete({ assetId: encodePathId(asset_id, 'asset_id', ContentfulError) });

      return { id: asset_id, deleted: true };
    } catch (error) {
      throw new ContentfulError(`Failed to delete asset: ${error}`);
    }
  },
});

export default DeleteAsset;
