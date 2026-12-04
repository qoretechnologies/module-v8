import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchOdooAllowedValues, getOdooConnection } from './constants';

const OdooStageFields = ['id', 'display_name'] as const;

type TOdooStage = { id: number } & {
  [K in (typeof OdooStageFields)[number]]: string;
};

const mapOdooStageToAllowedValue = (stage: TOdooStage): IQoreAllowedValue<number> => ({
  value: stage.id,
  display_name: stage.display_name,
});

export const getOdooStageIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  number
> = async (context) => {
  const connection = getOdooConnection(context);

  return await fetchOdooAllowedValues<TOdooStage>({
    ...connection,
    model: 'crm.stage',
    fields: [...OdooStageFields],
    mapItemToAllowedValue: mapOdooStageToAllowedValue,
  });
};
