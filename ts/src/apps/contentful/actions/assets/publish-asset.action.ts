import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../../global/helpers';
import { encodePathId } from '../../../../global/helpers/path-id';
import { getContentfulScopedClient } from '../../client';
import { CONTENTFUL_APP_NAME, ContentfulError } from '../../constants';
import { contentfulBaseOptions } from '../../helpers/shared-options';
import { getContentfulAssetAllowedValues } from '../../helpers/get-asset-allowed-values';
import { ensureAssetProcessed } from '../../helpers/contentful-type-mapping';
import { ContentfulPublishResponseType } from '../../response-types';
import { getGivenOption } from '../../../../global/helpers/given-option';

const action = 'publish_asset';

const options = {
  ...contentfulBaseOptions,
  asset_id: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getContentfulAssetAllowedValues,
  },
} satisfies TQoreOptions;

const PublishAsset = QoreAppCreator.createLocalizedAction<typeof options>({
  app: CONTENTFUL_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  response_type: ContentfulPublishResponseType,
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
      const assetId = encodePathId(asset_id, 'asset_id', ContentfulError);
      // An asset whose file is not yet processed cannot be published (badFileUrl); make sure it is.
      const asset = await ensureAssetProcessed(client, assetId);

      const published = await client.asset.publish({ assetId }, {
        sys: { version: asset.sys.version },
      } as any);

      return {
        id: published.sys.id,
        version: published.sys.version,
        published_at: (published.sys as any).publishedAt,
      };
    } catch (error) {
      throw new ContentfulError(`Failed to publish asset: ${error}`);
    }
  },
});

export default PublishAsset;
