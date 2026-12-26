import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { extractTypeformErrorMessage, TYPEFORM_APP_NAME, TypeformError } from '../constants';
import { getTypeformImageIdAllowedValues } from '../helpers/get-image-allowed-values';
import { encodePathId } from '../../../global/helpers/path-id';
import { createTypeformClient } from '../helpers/create-client';

const options = {
  image_id: {
    type: 'string',
    required: true,
    get_allowed_values: getTypeformImageIdAllowedValues,
  },
} satisfies TQoreOptions;

const deleteImage = QoreAppCreator.createLocalizedAction<typeof options>({
  app: TYPEFORM_APP_NAME,
  action: 'delete_image',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { token, image_id } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token'],
      optionFields: ['image_id'],
      ErrorClass: TypeformError,
    });

    try {
      const client = createTypeformClient({ token });

      const response = await client.images.delete({
        id: encodePathId(image_id, 'image_id', TypeformError),
      });

      return response;
    } catch (error) {
      throw new TypeformError(`Failed to delete image: ${extractTypeformErrorMessage(error)}`);
    }
  },
});

export default deleteImage;
