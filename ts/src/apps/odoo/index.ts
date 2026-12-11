import { TQoreAppActionFunctionContext, TQoreAppWithActions } from '@qoretechnologies/ts-toolkit';
import { mapActionsToApp, mapTriggersToApp } from '../../global/helpers';
import L from '../../i18n/i18n-node';
import { Locales } from '../../i18n/i18n-types';
import { ODOO_APP_LOGO, ODOO_APP_NAME, ODOO_CONN_OPTIONS } from './constants';
import { getOdooConnectionOptions } from './connection-options';
import { getOdooConnection } from './helpers/constants';
import * as ODOO_ACTIONS from './actions';
import * as ODOO_TRIGGERS from './triggers';

export default (locale: Locales) =>
  ({
    display_name: L[locale].apps[ODOO_APP_NAME].displayName(),
    short_desc: L[locale].apps[ODOO_APP_NAME].shortDesc(),
    desc: L[locale].apps[ODOO_APP_NAME].longDesc(),
    name: ODOO_APP_NAME,
    actions: [
      ...mapActionsToApp(ODOO_APP_NAME, ODOO_ACTIONS, locale),
      ...mapTriggersToApp(ODOO_APP_NAME, ODOO_TRIGGERS, locale),
    ],
    logo: ODOO_APP_LOGO,
    logo_file_name: 'odoo-logo.svg',
    logo_mime_type: 'image/svg+xml',
    rest: {
      url: 'https://{{subdomain}}.odoo.com',
      data: 'json',
      oauth2_grant_type: 'none',
      ping_method: 'POST',
      ping_path: '/jsonrpc',
      ping_body: {
        jsonrpc: '2.0',
        method: 'call',
        params: {
          service: 'common',
          method: 'login',
          args: [],
        },
        id: 1,
      },
    },
    rest_modifiers: {
      options: ODOO_CONN_OPTIONS,
      url_template_options: ['subdomain'],
      // the JSON-RPC login (the connection test without an API key) answers with HTTP 200: an error of the server,
      // such as a database that does not exist, in "error", and a refused user name or password as "result": false;
      // the JSON-2 test with an API key fails with its HTTP status (qore#8494)
      ping_response_errors: [
        { path: 'error', message: 'Odoo returned an error', message_path: 'error.data.message' },
        {
          path: 'result',
          value: false,
          message:
            'Odoo refused the user name or password; check the "username", "password" and "database" options',
        },
      ],
      set_options_post_auth: (
        context: Omit<TQoreAppActionFunctionContext<typeof ODOO_CONN_OPTIONS>, 'opts'>
      ) => {
        const headers = context?.conn_opts?.headers;
        return getOdooConnectionOptions(
          getOdooConnection(context),
          headers && typeof headers === 'object' && !Array.isArray(headers)
            ? (headers as Record<string, string>)
            : undefined
        );
      },
    },
  }) satisfies TQoreAppWithActions;
