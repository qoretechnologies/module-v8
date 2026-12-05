import { appSchemaMetadata } from '../../schema-cache/apps';
import {
  TQoreAppActionFunctionContext,
  TQoreAppWithActions,
} from '@qoretechnologies/ts-toolkit';
import { mapActionsToApp, mapTriggersToApp } from '../../global/helpers';
import L from '../../i18n/i18n-node';
import { Locales } from '../../i18n/i18n-types';
import { MAGENTO_ACTIONS, MAGENTO_APP_LOGO, MAGENTO_APP_NAME } from './constants';
import { getMagentoConnectionOptions, MAGENTO_CONN_OPTIONS } from './helpers/auth';
import * as MAGENTO_TRIGGERS from './triggers';

export default (locale: Locales) =>
  ({
    display_name: L[locale].apps[MAGENTO_APP_NAME].displayName(),
    short_desc: L[locale].apps[MAGENTO_APP_NAME].shortDesc(),
    desc: L[locale].apps[MAGENTO_APP_NAME].longDesc(),
    actions: [
      ...mapActionsToApp(MAGENTO_APP_NAME, MAGENTO_ACTIONS, locale),
      ...mapTriggersToApp(MAGENTO_APP_NAME, MAGENTO_TRIGGERS, locale),
    ],
    name: MAGENTO_APP_NAME,
    logo: MAGENTO_APP_LOGO,
    logo_file_name: 'magento-logo.svg',
    logo_mime_type: 'image/svg+xml',
    ...appSchemaMetadata('magento'),
    swagger_options: {
      parse_flags: -1,
    },
    swagger_type_overrides: {
      'sales-data-order-payment-interface.additional_information': {
        required: false,
      },
      'sales-data-order-payment-interface.account_status': {
        required: false,
      },
      'sales-data-invoice-comment-interface.is_visible_on_front': {
        required: false,
      },
      'sales-data-invoice-comment-interface.parent_id': {
        required: false,
      },
      'sales-data-invoice-comment-interface.is_customer_notified': {
        required: false,
      },
    },
    rest: {
      data: 'json',
      oauth2_grant_type: 'none',
      ping_method: 'GET',
      ping_path: '/rest/V1/store/storeConfigs',
      oauth2_token_expiry_hint: 60,
    },
    rest_modifiers: {
      options: MAGENTO_CONN_OPTIONS,
      set_options_post_auth: (
        context: Omit<TQoreAppActionFunctionContext<typeof MAGENTO_CONN_OPTIONS>, 'opts'>
      ) => getMagentoConnectionOptions(context?.conn_opts),
    },
  }) satisfies TQoreAppWithActions;
