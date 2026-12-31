import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../../global/helpers';
import { findDay } from '../../../../global/helpers/day';
import { QUICKBOOKS_APP_NAME, QuickbooksError } from '../../constants';
import { createQuickbooksClient, getQuickbooksErrorMessage } from '../../helpers/constants';
import { getQuickbooksCustomerIdAllowedValues } from '../../helpers/get-customer-id-allowed-values';
import { getQuickbooksItemIdAllowedValues } from '../../helpers/get-item-id-allowed-values';
import { getQuickbooksTaxCodeIdAllowedValues } from '../../helpers/get-tax-code-id-allowed-values';
import { getQuickbooksClassIdAllowedValues } from '../../helpers/get-class-id-allowed-values';
import { getQuickbooksInvoiceIdAllowedValues } from '../../helpers/get-invoice-id-allowed-values';
import { optionalTypedId, typedId, typedPathId } from '../../helpers/typed-id';

const options = {
  invoice_id: {
    type: 'string',
    required: true,
    get_allowed_values: getQuickbooksInvoiceIdAllowedValues,
    allowed_values_creatable: true,
  },
  customer: {
    type: 'string',
    required: false,
    get_allowed_values: getQuickbooksCustomerIdAllowedValues,
    allowed_values_creatable: true,
  },
  lines: {
    required: false,
    type: {
      type: 'list',
      element_type: {
        type: 'hash',
        fields: {
          amount: { type: 'number', required: true },
          description: { type: 'string', required: false },
          quantity: { type: 'number', required: false },
          unit_price: { type: 'number', required: false },
          item_id: {
            type: 'string',
            required: false,
            get_allowed_values: getQuickbooksItemIdAllowedValues,
            allowed_values_creatable: true,
          },
          service_date: { type: 'date', required: false },
          tax_code_id: {
            type: 'string',
            required: false,
            get_allowed_values: getQuickbooksTaxCodeIdAllowedValues,
          },
          class_id: {
            type: 'string',
            required: false,
            get_allowed_values: getQuickbooksClassIdAllowedValues,
          },
        },
      },
    },
  },
} satisfies TQoreOptions;

const updateInvoice = QoreAppCreator.createLocalizedAction<typeof options>({
  app: QUICKBOOKS_APP_NAME,
  action: 'update_invoice',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { token, realm_id, instance_type, invoice_id } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token', 'realm_id', 'instance_type'],
      optionFields: ['invoice_id'],
      ErrorClass: QuickbooksError,
    });

    const checkedInvoiceId = typedId(invoice_id, 'invoice_id');
    const invoicePathId = typedPathId(invoice_id, 'invoice_id');
    const lines = obj?.lines?.map((line) => ({
      ...line,
      item_id: optionalTypedId(line.item_id, 'item_id'),
    }));
    const customer = optionalTypedId(obj?.customer, 'customer');

    const client = createQuickbooksClient({
      token,
      realm_id,
      instance_type,
    });

    try {
      const invoice = await client.getInvoice(invoicePathId);
      const response = await client.updateInvoice({
        SyncToken: invoice.Invoice.SyncToken,
        Id: checkedInvoiceId,
        ...(customer && { CustomerRef: { value: customer } }),
        ...(lines &&
          lines.length > 0 && {
            Line: lines.map((line) => ({
              DetailType: 'SalesItemLineDetail',
              Amount: line.amount,
              ...(line.description && { Description: line.description }),
              SalesItemLineDetail: {
                ...(line.item_id && { ItemRef: { value: line.item_id } }),
                ...(line.quantity != null && { Qty: line.quantity }),
                ...(line.unit_price != null && { UnitPrice: line.unit_price }),
                ...(line.tax_code_id && { TaxCodeRef: { value: line.tax_code_id } }),
                ...(line.class_id && { ClassRef: { value: line.class_id } }),
                ...(line.service_date && {
                  ServiceDate: findDay(line.service_date) ?? String(line.service_date),
                }),
              },
            })),
          }),
      });

      return response.Invoice;
    } catch (error) {
      throw new QuickbooksError(`Failed to update invoice: ${getQuickbooksErrorMessage(error)}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      AllowIPNPayment: { type: 'bool' },
      AllowOnlinePayment: { type: 'bool' },
      AllowOnlineCreditCardPayment: { type: 'bool' },
      AllowOnlineACHPayment: { type: 'bool' },
      domain: { type: 'string' },
      sparse: { type: 'bool' },
      Id: { type: 'string' },
      SyncToken: { type: 'string' },
      MetaData: {
        type: {
          type: 'hash',
          fields: {
            CreateTime: { type: 'string' },
            LastModifiedByRef: {
              type: {
                type: 'hash',
                fields: {
                  value: { type: 'string' },
                },
              },
            },
            LastUpdatedTime: { type: 'string' },
          },
        },
      },
      CustomField: {
        type: {
          type: 'list',
        },
      },
      DocNumber: { type: 'string' },
      TxnDate: { type: 'string' },
      CurrencyRef: {
        type: {
          type: 'hash',
          fields: {
            value: { type: 'string' },
            name: { type: 'string' },
          },
        },
      },
      PrivateNote: { type: 'string' },
      LinkedTxn: {
        type: {
          type: 'list',
          element_type: {
            type: 'hash',
            fields: {
              TxnId: { type: 'string' },
              TxnType: { type: 'string' },
            },
          },
        },
      },
      Line: {
        type: {
          type: 'list',
          element_type: {
            type: 'hash',
            fields: {
              Id: { type: 'string' },
              LineNum: { type: 'integer' },
              Description: { type: 'string' },
              Amount: { type: 'number' },
              DetailType: { type: 'string' },
              SalesItemLineDetail: {
                type: {
                  type: 'hash',
                  fields: {
                    ItemRef: {
                      type: {
                        type: 'hash',
                        fields: {
                          value: { type: 'string' },
                          name: { type: 'string' },
                        },
                      },
                    },
                    UnitPrice: { type: 'number' },
                    Qty: { type: 'number' },
                    ItemAccountRef: {
                      type: {
                        type: 'hash',
                        fields: {
                          value: { type: 'string' },
                          name: { type: 'string' },
                        },
                      },
                    },
                    TaxCodeRef: {
                      type: {
                        type: 'hash',
                        fields: {
                          value: { type: 'string' },
                        },
                      },
                    },
                  },
                },
              },
              SubTotalLineDetail: {
                type: {
                  type: 'hash',
                },
              },
            },
          },
        },
      },
      TxnTaxDetail: {
        type: {
          type: 'hash',
          fields: {
            TxnTaxCodeRef: {
              type: {
                type: 'hash',
                fields: {
                  value: { type: 'string' },
                },
              },
            },
            TotalTax: { type: 'number' },
            TaxLine: {
              type: {
                type: 'list',
                element_type: {
                  type: 'hash',
                  fields: {
                    Amount: { type: 'number' },
                    DetailType: { type: 'string' },
                    TaxLineDetail: {
                      type: {
                        type: 'hash',
                        fields: {
                          TaxRateRef: {
                            type: {
                              type: 'hash',
                              fields: {
                                value: { type: 'string' },
                              },
                            },
                          },
                          PercentBased: { type: 'bool' },
                          TaxPercent: { type: 'number' },
                          NetAmountTaxable: { type: 'number' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      CustomerRef: {
        type: {
          type: 'hash',
          fields: {
            value: { type: 'string' },
            name: { type: 'string' },
          },
        },
      },
      CustomerMemo: {
        type: {
          type: 'hash',
          fields: {
            value: { type: 'string' },
          },
        },
      },
      BillAddr: {
        type: {
          type: 'hash',
          fields: {
            Id: { type: 'string' },
            Line1: { type: 'string' },
            Line2: { type: 'string' },
            Line3: { type: 'string' },
            Line4: { type: 'string' },
            Lat: { type: 'string' },
            Long: { type: 'string' },
          },
        },
      },
      ShipAddr: {
        type: {
          type: 'hash',
          fields: {
            Id: { type: 'string' },
            Line1: { type: 'string' },
            City: { type: 'string' },
            CountrySubDivisionCode: { type: 'string' },
            PostalCode: { type: 'string' },
            Lat: { type: 'string' },
            Long: { type: 'string' },
          },
        },
      },
      FreeFormAddress: { type: 'bool' },
      SalesTermRef: {
        type: {
          type: 'hash',
          fields: {
            value: { type: 'string' },
            name: { type: 'string' },
          },
        },
      },
      DueDate: { type: 'string' },
      TotalAmt: { type: 'number' },
      ApplyTaxAfterDiscount: { type: 'bool' },
      PrintStatus: { type: 'string' },
      EmailStatus: { type: 'string' },
      BillEmail: {
        type: {
          type: 'hash',
          fields: {
            Address: { type: 'string' },
          },
        },
      },
      Balance: { type: 'number' },
    },
  },
});

export default updateInvoice;
