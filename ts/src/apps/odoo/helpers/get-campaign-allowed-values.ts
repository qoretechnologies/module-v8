import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchOdooAllowedValues, getOdooConnection } from './constants';

const OdooUtmCampaignFields = ['id', 'display_name', 'title'] as const;

type TOdooUtmCampaign = { id: number } & {
  [K in (typeof OdooUtmCampaignFields)[number]]: string;
};

const mapOdooUtmCampaignToAllowedValue = (
  campaign: TOdooUtmCampaign
): IQoreAllowedValue<number> => ({
  value: campaign.id,
  display_name: campaign.display_name,
  short_desc: `Title: ${campaign.title}`,
});

export const getOdooUtmCampaignIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  number
> = async (context) => {
  const connection = getOdooConnection(context);

  return await fetchOdooAllowedValues<TOdooUtmCampaign>({
    ...connection,
    model: 'utm.campaign',
    fields: [...OdooUtmCampaignFields],
    mapItemToAllowedValue: mapOdooUtmCampaignToAllowedValue,
  });
};
