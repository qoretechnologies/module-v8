import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchOdooAllowedValues, getOdooConnection } from './constants';

const OdooTeamFields = ['id', 'display_name'] as const;

type TOdooTeam = { id: number } & {
  [K in (typeof OdooTeamFields)[number]]: string;
};

const mapOdooTeamToAllowedValue = (team: TOdooTeam): IQoreAllowedValue<number> => ({
  value: team.id,
  display_name: team.display_name,
});

export const getOdooTeamIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  number
> = async (context) => {
  const connection = getOdooConnection(context);

  return await fetchOdooAllowedValues<TOdooTeam>({
    ...connection,
    model: 'crm.team',
    fields: [...OdooTeamFields],
    mapItemToAllowedValue: mapOdooTeamToAllowedValue,
  });
};
