import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchOdooAllowedValues, getOdooConnection } from './constants';

const OdooLostReasonFields = ['id', 'display_name'] as const;

type TOdooLostReason = { id: number } & {
  [K in (typeof OdooLostReasonFields)[number]]: string;
};

const mapOdooLostReasonToAllowedValue = (
  lostReason: TOdooLostReason
): IQoreAllowedValue<number> => ({
  value: lostReason.id,
  display_name: lostReason.display_name,
});

export const getOdooLostReasonIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  number
> = async (context) => {
  const connection = getOdooConnection(context);

  return await fetchOdooAllowedValues<TOdooLostReason>({
    ...connection,
    model: 'crm.lost.reason',
    fields: [...OdooLostReasonFields],
    mapItemToAllowedValue: mapOdooLostReasonToAllowedValue,
  });
};
