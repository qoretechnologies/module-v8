import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchMagentoAllowedValues } from './constants';
import { getMagentoRequestAuth } from './auth';

type TMagentoAttributeSet = {
  attribute_set_id: number;
  attribute_set_name: string;
  sort_order: number;
  entity_type_id: number;
};

const mapMagentoAttributeSetToAllowedValue = (
  attributeSet: TMagentoAttributeSet
): IQoreAllowedValue<string> => ({
  display_name: attributeSet.attribute_set_name,
  value: attributeSet.attribute_set_id.toString(),
  desc:
    `Attribute Set ID: ${attributeSet.attribute_set_id}\n\n` +
    `Name: ${attributeSet.attribute_set_name}\n\n` +
    `Sort Order: ${attributeSet.sort_order}\n\n` +
    `Entity Type ID: ${attributeSet.entity_type_id}`,
});

export const getMagentoAttributeSetIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const { url, auth } = getMagentoRequestAuth(context?.conn_opts);

  const attributeSets = await fetchMagentoAllowedValues<TMagentoAttributeSet, string>({
    url,
    auth,
    mapItemToAllowedValue: mapMagentoAttributeSetToAllowedValue,
    path: '/V1/products/attribute-sets/sets/list',
  });

  return attributeSets;
};
