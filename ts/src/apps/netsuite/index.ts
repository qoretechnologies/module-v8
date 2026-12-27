import { appSchemaMetadata } from '../../schema-cache/apps';
import {
  TQoreAppActionFunctionContext,
  TQoreAppWithActions,
  TQoreMappedOptions,
  TQoreRecordBasedApp,
} from '@qoretechnologies/ts-toolkit';
import { getOauth2ClientSecret } from '../../utils/oauth2-client-secret';
import { createSwaggerPaths, mapActionsToApp, mapTriggersToApp } from '../../global/helpers';
import L from '../../i18n/i18n-node';
import { Locales } from '../../i18n/i18n-types';
import { NetsuiteListRecordsAction } from './actions/list-records.action';
import { NetsuiteSuiteQlAction } from './actions/suite-ql.action';
import {
  NETSUITE_ACTIONS,
  NETSUITE_ALLOWED_PATHS,
  NETSUITE_APP_NAME,
  NETSUITE_CONN_OPTIONS,
  NETSUITE_SIMPLIFIED_ACTIONS,
} from './constants';
import { createNetsuiteRecords } from './helpers/record-based/create-records';
import { deleteNetsuiteRecords } from './helpers/record-based/delete-records';
import { getNetsuiteExpressions } from './helpers/record-based/get-expressions';
import { getNetsuiteRecordType } from './helpers/record-based/get-record-type';
import { NetsuiteSearchOptions } from './helpers/record-based/get-search-options';
import { getNetsuiteTableList } from './helpers/record-based/get-table-list';
import { searchNetsuiteRecords } from './helpers/record-based/search-records';
import { updateNetsuiteRecords } from './helpers/record-based/update-records';
import * as NETSUITE_TRIGGERS from './triggers';
import { getOAuth2AnswerId } from '../../global/helpers/oauth2-answer';

export default (locale: Locales) =>
  ({
    display_name: L[locale].apps[NETSUITE_APP_NAME].displayName(),
    short_desc: L[locale].apps[NETSUITE_APP_NAME].shortDesc(),
    name: NETSUITE_APP_NAME,
    desc: L[locale].apps[NETSUITE_APP_NAME].longDesc(),
    actions: [
      ...mapActionsToApp(
        NETSUITE_APP_NAME,
        [
          ...NETSUITE_ACTIONS,
          ...NETSUITE_SIMPLIFIED_ACTIONS,
          NetsuiteSuiteQlAction,
          NetsuiteListRecordsAction,
        ],
        locale
      ),
      ...mapTriggersToApp(NETSUITE_APP_NAME, NETSUITE_TRIGGERS, locale),
    ],
    logo:
      'PHN2ZyB2aWV3Qm94PSIwIDAuMiAxNTAgMTUwIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmc' +
      'iIHdpZHRoPSIyNTAwIiBoZWlnaHQ9IjI0OTciPjxwYXRoIGQ9Ik0wIC4yaDE1MHYxNTBIMHoiIGZpbGw9Im' +
      '5vbmUiLz48cGF0aCBkPSJNMjAuMSA0Ny43aDIzLjdWMTA0aDExLjh2MjJIMjAuMXptMTA5LjcgNTEuOGgtM' +
      'jMuN1Y0My4ySDk0LjN2LTIyaDM1LjV6IiBmaWxsPSIjYmFjY2RiIi8+PHBhdGggZD0iTTE0LjYgMTUuOGg3' +
      'NC45djY0LjNMNjAuNyA0M0gxNC42em0xMjAuNiAxMTUuN0g2MC4zVjY3LjJsMjguOCAzNy4xaDQ2LjEiIGZ' +
      'pbGw9IiMxMjU1ODAiLz48L3N2Zz4=',
    logo_file_name: 'netsuite-logo.svg',
    logo_mime_type: 'image/svg+xml',
    ...appSchemaMetadata('netsuite'),
    swagger_paths: createSwaggerPaths(NETSUITE_ALLOWED_PATHS),
    rest: {
      url: 'https://{{account_id}}.suitetalk.api.netsuite.com/services/rest/record',
      data: 'json',
      oauth2_grant_type: 'authorization_code',
      oauth2_client_id: 'b8eea47e7be3799b5b441f02bc099f1fed6213abc8ae099d07aa51764db2816e',
      oauth2_client_secret: getOauth2ClientSecret(NETSUITE_APP_NAME),
      oauth2_auth_url: 'https://system.netsuite.com/app/login/oauth2/authorize.nl',
      oauth2_token_url:
        'https://{{account_id}}.suitetalk.api.netsuite.com/services/rest/auth/oauth2/v1/token',
      oauth2_alt_url_subst: {
        account_id: 'company=s/_sb([0-9]+)/-sb$1/i',
      },
      oauth2_scopes: ['rest_webservices'],
      ping_method: 'GET',
      ping_path: 'v1/vendor?limit=1',
    },
    rest_modifiers: {
      options: NETSUITE_CONN_OPTIONS,
      url_template_options: ['account_id'],
      set_options_post_auth: (
        context: Omit<TQoreAppActionFunctionContext<typeof NETSUITE_CONN_OPTIONS>, 'opts'>
      ): TQoreMappedOptions<typeof NETSUITE_CONN_OPTIONS> => {
        const id = getOAuth2AnswerId(context, 'company', /^[a-z0-9_-]+$/i);
        if (!id) {
          throw new Error(`Couldn't set netsuite account id: company is not set`);
        }
        const company: string = id.replace(/_SB([0-9]+)/i, '-sb$1');

        return {
          account_id: company,
          company,
          oauth2_token_url: `https://${company}.suitetalk.api.netsuite.com/services/rest/auth/oauth2/v1/token`,
        };
      },
    },

    // Record-based support
    get_table_list: getNetsuiteTableList,
    expressions: getNetsuiteExpressions(locale),
    get_record_type: getNetsuiteRecordType,
    search_records: searchNetsuiteRecords,
    search_options: NetsuiteSearchOptions,
    create_records: createNetsuiteRecords,
    update_records: updateNetsuiteRecords,
    delete_records: deleteNetsuiteRecords,
  }) satisfies TQoreRecordBasedApp & TQoreAppWithActions;
