import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchOdooAllowedValues, getOdooConnection } from './constants';

const OdooLeadFields = ['id', 'name', 'email_from', 'contact_name', 'partner_name'] as const;

type TOdooLead = { id: number } & {
  [K in (typeof OdooLeadFields)[number]]: string;
};

const mapOdooLeadToAllowedValue = (lead: TOdooLead): IQoreAllowedValue<number> => ({
  value: lead.id,
  display_name: lead.name,
  desc:
    `Email: ${lead.email_from}\n` +
    `Contact Name: ${lead.contact_name}\n` +
    `Company Name: ${lead.partner_name}`,
});

export const getOdooLeadIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  number
> = async (context) => {
  const connection = getOdooConnection(context);

  return await fetchOdooAllowedValues<TOdooLead>({
    ...connection,
    model: 'crm.lead',
    fields: [...OdooLeadFields],
    mapItemToAllowedValue: mapOdooLeadToAllowedValue,
  });
};
