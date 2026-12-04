import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchOdooAllowedValues, getOdooConnection } from './constants';

// "is_company" rather than "company_type", which Odoo 20 removed
const OdooPartnerFields = ['id', 'name', 'email', 'is_company'] as const;

type TOdooPartner = { id: number; name: string; email: string | false; is_company: boolean };

const mapOdooPartnerToAllowedValue = (partner: TOdooPartner): IQoreAllowedValue<number> => ({
  value: partner.id,
  display_name: partner.name,
  desc: `Email: ${partner.email || ''}\nType: ${partner.is_company ? 'company' : 'person'}`,
});

export const getOdooPartnerAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  number
> = async (context) => {
  const connection = getOdooConnection(context);

  return await fetchOdooAllowedValues<TOdooPartner>({
    ...connection,
    model: 'res.partner',
    fields: [...OdooPartnerFields],
    mapItemToAllowedValue: mapOdooPartnerToAllowedValue,
  });
};
