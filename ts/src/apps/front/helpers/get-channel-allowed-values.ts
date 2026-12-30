import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { frontClient } from '../client';
import { extractFrontErrorMessage, FrontError } from '../constants';

type TFrontChannel = {
  id: string;
  name?: string;
  address?: string;
  type?: string;
  is_valid?: boolean;
};

const mapItemToAllowedValue = (item: TFrontChannel): IQoreAllowedValue<string> => {
  const desc = [item.type, item.address, item.is_valid === false && 'not valid'].filter(Boolean);

  return {
    value: item.id,
    display_name: item.name || item.address || `Channel #${item.id}`,
    desc: desc.join(', '),
  };
};

export const getFrontChannelAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context) => {
  try {
    const { token } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      ErrorClass: FrontError,
    });

    return await frontClient.fetchAllowedValues<TFrontChannel>({
      path: 'channels',
      token,
      mapItemToAllowedValue,
    });
  } catch (error) {
    if (error instanceof FrontError) {
      throw error;
    }

    throw new FrontError(
      `Failed to fetch Front channel allowed values: ${extractFrontErrorMessage(error)}`
    );
  }
};
