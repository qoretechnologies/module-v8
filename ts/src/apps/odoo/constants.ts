import { TCustomConnOptions } from '@qoretechnologies/ts-toolkit';

export const ODOO_APP_NAME = 'Odoo';
export const ODOO_APP_LOGO =
  'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMDAiIGhlaWdodD0iMzAwIiB2aWV3Qm94PSIwIDAgMzAwIDMwMCIgdmVyc2lvbj0iMS4xIj48cGF0aCBkPSJNIDEzOC41NzEgMTE0LjU3MSBDIDEzNy4zNjIgMTE1Ljc4MCwgMTM3IDExOC4zNDQsIDEzNyAxMjUuNjg4IEMgMTM3IDEzNi4zNTcsIDEzNy43NjggMTM1LjcwNSwgMTI5IDEzMi40NzUgQyAxMjMuMDg5IDEzMC4yOTcsIDExMy45NTcgMTMwLjg2MywgMTA3Ljk0NSAxMzMuNzgwIEMgMTAxLjcxOCAxMzYuODAxLCA5Ny4xNTUgMTQxLjQ4MiwgOTQuMjE3IDE0Ny44NjUgQyA5Mi4xMjQgMTUyLjQxNCwgOTEuODIyIDE1NC4yNjgsIDkyLjIzNSAxNjAuMDQzIEMgOTMuMDIxIDE3MS4wMjQsIDk4LjA5NSAxNzguOTM5LCAxMDcuMzg3IDE4My42ODAgQyAxMjAuODE1IDE5MC41MjksIDEzNy4wNDkgMTg1LjM3MCwgMTQ0LjUyMSAxNzEuODc5IEwgMTQ3LjUwMCAxNjYuNTAwIDE0Ny44MTQgMTQxLjY1MCBDIDE0OC4wOTcgMTE5LjI4NCwgMTQ3Ljk1NyAxMTYuNjA5LCAxNDYuNDA5IDExNC45MDAgQyAxNDQuMzIxIDExMi41OTIsIDE0MC43MDIgMTEyLjQ0MSwgMTM4LjU3MSAxMTQuNTcxIE0gNTMuNzAzIDEzMi4zODkgQyA0MS42MjMgMTM2Ljg2NywgMzQgMTQ3LjE1MywgMzQgMTU4Ljk3NyBDIDM0IDE3My45ODksIDQ3IDE4NywgNjIgMTg3IEMgNzMuNzcxIDE4NywgODUuMzUyIDE3OC40NzcsIDg4LjU1NiAxNjcuNDU2IEMgOTMuNzQwIDE0OS42MjQsIDgxLjY2NyAxMzIuMTk0LCA2My41MDAgMTMxLjI4MyBDIDYwLjA0OSAxMzEuMTEwLCA1NS44ODcgMTMxLjU4MCwgNTMuNzAzIDEzMi4zODkgTSAxNjkuNTAwIDEzMy4wMzEgQyAxNjIuNDEzIDEzNS43NjIsIDE1Ny41NjYgMTQwLjE0NywgMTU0LjMxNCAxNDYuNzcwIEMgMTQ1LjY3NiAxNjQuMzYwLCAxNTYuOTQ5IDE4NC42OTQsIDE3Ni40NTMgMTg2LjcwNyBDIDE4OC4xMjggMTg3LjkxMiwgMjAwLjI5OCAxODAuNzA5LCAyMDQuOTgyIDE2OS44MjAgQyAyMDguMDc5IDE2Mi42MjAsIDIwNy41MTMgMTUyLjI1OCwgMjAzLjY2NCAxNDUuNjkwIEMgMTk2LjM1OSAxMzMuMjI1LCAxODIuNDEwIDEyOC4wNTYsIDE2OS41MDAgMTMzLjAzMSBNIDIyOS43MDMgMTMyLjM4OSBDIDIwOS4wNDUgMTQwLjA0NiwgMjAzLjM3OSAxNjMuNTA5LCAyMTguNTI4IDE3OC42NTkgQyAyMjguODc1IDE4OS4wMDYsIDI0NC45MTIgMTg5Ljc1OSwgMjU1LjgzNCAxODAuNDEwIEMgMjYyLjQ1OCAxNzQuNzQwLCAyNjUuNDQ5IDE2OC4wODIsIDI2NS40NTIgMTU5IEMgMjY1LjQ1NCAxNTAuODExLCAyNjMuNjQ0IDE0Ni4wODEsIDI1OC4wODcgMTM5Ljc1MSBDIDI1MS43NzggMTMyLjU2NiwgMjM4LjUxMSAxMjkuMTI1LCAyMjkuNzAzIDEzMi4zODkgTSA1Ni41MDAgMTQzLjUwNCBDIDQ1LjExMyAxNDcuNTI1LCA0MS44MzkgMTYyLjAzOSwgNTAuMzkwIDE3MC41OTAgQyA1Ny4xMTIgMTc3LjMxMiwgNjYuODg4IDE3Ny4zMTIsIDczLjYxMCAxNzAuNTkwIEMgODUuNzk4IDE1OC40MDIsIDcyLjc1OSAxMzcuNzYyLCA1Ni41MDAgMTQzLjUwNCBNIDExMy4wMDggMTQ0LjE5MyBDIDEwNC44MjUgMTQ4LjM5NSwgMTAxLjQxNyAxNTYuNTY3LCAxMDQuNDkyIDE2NC42MTcgQyAxMTAuNzU3IDE4MS4wMjMsIDEzNS45ODIgMTc3LjEyNywgMTM2LjI0NiAxNTkuNzEzIEMgMTM2LjM3NyAxNTEuMDEwLCAxMzAuMTk5IDE0My43OTMsIDEyMS41MDAgMTQyLjQ4NyBDIDExOC40NDcgMTQyLjAyOSwgMTE2LjQzNiAxNDIuNDMzLCAxMTMuMDA4IDE0NC4xOTMgTSAxNzUuMzY1IDE0Mi45OTIgQyAxNjguMDE2IDE0NC42NTIsIDE2MyAxNTEuMTIzLCAxNjMgMTU4Ljk0MSBDIDE2MyAxNjcuMTc0LCAxNjkuMTMzIDE3NC4zMzYsIDE3Ny4zMjAgMTc1LjY2NSBDIDE4MS45NTcgMTc2LjQxNywgMTg5LjAwOCAxNzMuMTY3LCAxOTIuNDA2IDE2OC43MTIgQyAyMDEuNTg4IDE1Ni42NzQsIDE5MC4yODggMTM5LjYyMSwgMTc1LjM2NSAxNDIuOTkyIE0gMjMyLjUwMCAxNDMuNTA0IEMgMjIxLjExMyAxNDcuNTI1LCAyMTcuODM5IDE2Mi4wMzksIDIyNi4zOTAgMTcwLjU5MCBDIDIzMy4xMDYgMTc3LjMwNiwgMjQyLjg4OCAxNzcuMzEyLCAyNDkuNTk3IDE3MC42MDMgQyAyNTkuMTc4IDE2MS4wMjIsIDI1My42NDUgMTQ0LjkxMywgMjQwIDE0Mi42NjcgQyAyMzguMDE3IDE0Mi4zNDEsIDIzNC43NjcgMTQyLjcwMywgMjMyLjUwMCAxNDMuNTA0IiBzdHJva2U9Im5vbmUiIGZpbGw9IiNmYWY4ZmEiIGZpbGwtcnVsZT0iZXZlbm9kZCIvPjxwYXRoIGQ9Ik0gMTI2IDEuNDkwIEMgNjguMjM0IDExLjM4MywgMjEuNzM1IDUyLjU3NCwgNS42NDIgMTA4LjEwNyBDIDAuOTg4IDEyNC4xNjcsIC0wLjI5OCAxMzUuMzk2LCAwLjI5MyAxNTQuODIyIEMgMS4wMzIgMTc5LjExOSwgNS4zMTQgMTk2LjcxOCwgMTUuMzQ1IDIxNi42OTEgQyAzNy41NTkgMjYwLjkyMiwgNzcuNTYwIDI5MC4yODIsIDEyNi44MzIgMjk4LjUyMSBDIDE0MS44NTEgMzAxLjAzMiwgMTY4LjQzMCAzMDAuMTY0LCAxODMgMjk2LjY4NiBDIDIzOS4wMTkgMjgzLjMxMywgMjgxLjc1NiAyNDEuNzgwLCAyOTUuNTgyIDE4Ny4yNzYgQyAyOTYuOTI1IDE4MS45ODIsIDI5OC4zMDcgMTc1LjI0MSwgMjk4LjY1MyAxNzIuMjk3IEMgMjk4Ljk5OSAxNjkuMzUzLCAyOTkuNjY5IDE2Ni43MDUsIDMwMC4xNDEgMTY2LjQxMyBDIDMwMC42MTMgMTY2LjEyMSwgMzAxIDE1OC4yMzIsIDMwMSAxNDguODgyIEMgMzAxIDEzNy44MDMsIDMwMC42NTIgMTMyLjA5NywgMzAwIDEzMi41MDAgQyAyOTkuNDMyIDEzMi44NTEsIDI5OSAxMzIuMDA1LCAyOTkgMTMwLjU0MiBDIDI5OSAxMjEuNDA4LCAyOTEuNTgzIDk3LjEwNSwgMjg0LjQ3NiA4Mi45NTMgQyAyNjIuNTQzIDM5LjI3NywgMjIyLjYzOCA5Ljk2NywgMTczLjYxOSAxLjUyOSBDIDE2Mi44MDggLTAuMzMyLCAxMzYuNzYzIC0wLjM1NCwgMTI2IDEuNDkwIE0gMTM4LjU3MSAxMTQuNTcxIEMgMTM3LjM2MiAxMTUuNzgwLCAxMzcgMTE4LjM0NCwgMTM3IDEyNS42ODggQyAxMzcgMTM2LjM1NywgMTM3Ljc2OCAxMzUuNzA1LCAxMjkgMTMyLjQ3NSBDIDEyMy4wODkgMTMwLjI5NywgMTEzLjk1NyAxMzAuODYzLCAxMDcuOTQ1IDEzMy43ODAgQyAxMDEuNzE4IDEzNi44MDEsIDk3LjE1NSAxNDEuNDgyLCA5NC4yMTcgMTQ3Ljg2NSBDIDkyLjEyNCAxNTIuNDE0LCA5MS44MjIgMTU0LjI2OCwgOTIuMjM1IDE2MC4wNDMgQyA5My4wMjEgMTcxLjAyNCwgOTguMDk1IDE3OC45MzksIDEwNy4zODcgMTgzLjY4MCBDIDEyMC44MTUgMTkwLjUyOSwgMTM3LjA0OSAxODUuMzcwLCAxNDQuNTIxIDE3MS44NzkgTCAxNDcuNTAwIDE2Ni41MDAgMTQ3LjgxNCAxNDEuNjUwIEMgMTQ4LjA5NyAxMTkuMjg0LCAxNDcuOTU3IDExNi42MDksIDE0Ni40MDkgMTE0LjkwMCBDIDE0NC4zMjEgMTEyLjU5MiwgMTQwLjcwMiAxMTIuNDQxLCAxMzguNTcxIDExNC41NzEgTSA1My43MDMgMTMyLjM4OSBDIDQxLjYyMyAxMzYuODY3LCAzNCAxNDcuMTUzLCAzNCAxNTguOTc3IEMgMzQgMTczLjk4OSwgNDcgMTg3LCA2MiAxODcgQyA3My43NzEgMTg3LCA4NS4zNTIgMTc4LjQ3NywgODguNTU2IDE2Ny40NTYgQyA5My43NDAgMTQ5LjYyNCwgODEuNjY3IDEzMi4xOTQsIDYzLjUwMCAxMzEuMjgzIEMgNjAuMDQ5IDEzMS4xMTAsIDU1Ljg4NyAxMzEuNTgwLCA1My43MDMgMTMyLjM4OSBNIDE2OS41MDAgMTMzLjAzMSBDIDE2Mi40MTMgMTM1Ljc2MiwgMTU3LjU2NiAxNDAuMTQ3LCAxNTQuMzE0IDE0Ni43NzAgQyAxNDUuNjc2IDE2NC4zNjAsIDE1Ni45NDkgMTg0LjY5NCwgMTc2LjQ1MyAxODYuNzA3IEMgMTg4LjEyOCAxODcuOTEyLCAyMDAuMjk4IDE4MC43MDksIDIwNC45ODIgMTY5LjgyMCBDIDIwOC4wNzkgMTYyLjYyMCwgMjA3LjUxMyAxNTIuMjU4LCAyMDMuNjY0IDE0NS42OTAgQyAxOTYuMzU5IDEzMy4yMjUsIDE4Mi40MTAgMTI4LjA1NiwgMTY5LjUwMCAxMzMuMDMxIE0gMjI5LjcwMyAxMzIuMzg5IEMgMjA5LjA0NSAxNDAuMDQ2LCAyMDMuMzc5IDE2My41MDksIDIxOC41MjggMTc4LjY1OSBDIDIyOC44NzUgMTg5LjAwNiwgMjQ0LjkxMiAxODkuNzU5LCAyNTUuODM0IDE4MC40MTAgQyAyNjIuNDU4IDE3NC43NDAsIDI2NS40NDkgMTY4LjA4MiwgMjY1LjQ1MiAxNTkgQyAyNjUuNDU0IDE1MC44MTEsIDI2My42NDQgMTQ2LjA4MSwgMjU4LjA4NyAxMzkuNzUxIEMgMjUxLjc3OCAxMzIuNTY2LCAyMzguNTExIDEyOS4xMjUsIDIyOS43MDMgMTMyLjM4OSBNIDAuNDExIDE1MCBDIDAuNDExIDE1OS42MjUsIDAuNTYxIDE2My41NjMsIDAuNzQ1IDE1OC43NTAgQyAwLjkyOCAxNTMuOTM3LCAwLjkyOCAxNDYuMDYyLCAwLjc0NSAxNDEuMjUwIEMgMC41NjEgMTM2LjQzOCwgMC40MTEgMTQwLjM3NSwgMC40MTEgMTUwIE0gNTYuNTAwIDE0My41MDQgQyA0NS4xMTMgMTQ3LjUyNSwgNDEuODM5IDE2Mi4wMzksIDUwLjM5MCAxNzAuNTkwIEMgNTcuMTEyIDE3Ny4zMTIsIDY2Ljg4OCAxNzcuMzEyLCA3My42MTAgMTcwLjU5MCBDIDg1Ljc5OCAxNTguNDAyLCA3Mi43NTkgMTM3Ljc2MiwgNTYuNTAwIDE0My41MDQgTSAxMTMuMDA4IDE0NC4xOTMgQyAxMDQuODI1IDE0OC4zOTUsIDEwMS40MTcgMTU2LjU2NywgMTA0LjQ5MiAxNjQuNjE3IEMgMTEwLjc1NyAxODEuMDIzLCAxMzUuOTgyIDE3Ny4xMjcsIDEzNi4yNDYgMTU5LjcxMyBDIDEzNi4zNzcgMTUxLjAxMCwgMTMwLjE5OSAxNDMuNzkzLCAxMjEuNTAwIDE0Mi40ODcgQyAxMTguNDQ3IDE0Mi4wMjksIDExNi40MzYgMTQyLjQzMywgMTEzLjAwOCAxNDQuMTkzIE0gMTc1LjM2NSAxNDIuOTkyIEMgMTY4LjAxNiAxNDQuNjUyLCAxNjMgMTUxLjEyMywgMTYzIDE1OC45NDEgQyAxNjMgMTY3LjE3NCwgMTY5LjEzMyAxNzQuMzM2LCAxNzcuMzIwIDE3NS42NjUgQyAxODEuOTU3IDE3Ni40MTcsIDE4OS4wMDggMTczLjE2NywgMTkyLjQwNiAxNjguNzEyIEMgMjAxLjU4OCAxNTYuNjc0LCAxOTAuMjg4IDEzOS42MjEsIDE3NS4zNjUgMTQyLjk5MiBNIDIzMi41MDAgMTQzLjUwNCBDIDIyMS4xMTMgMTQ3LjUyNSwgMjE3LjgzOSAxNjIuMDM5LCAyMjYuMzkwIDE3MC41OTAgQyAyMzMuMTA2IDE3Ny4zMDYsIDI0Mi44ODggMTc3LjMxMiwgMjQ5LjU5NyAxNzAuNjAzIEMgMjU5LjE3OCAxNjEuMDIyLCAyNTMuNjQ1IDE0NC45MTMsIDI0MCAxNDIuNjY3IEMgMjM4LjAxNyAxNDIuMzQxLCAyMzQuNzY3IDE0Mi43MDMsIDIzMi41MDAgMTQzLjUwNCIgc3Ryb2tlPSJub25lIiBmaWxsPSIjYTQ0NDhjIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiLz48L3N2Zz4=';

export class OdooError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OdooError';
  }
}

/**
 * An Odoo connection option that is missing or invalid: its `err` property, which reaches Qore with the exception,
 * makes the connection raise it as `CONNECTION-OPTION-ERROR` with its message, as a `ConnectionOptionError` (qore#8493)
 */
export class OdooOptionError extends OdooError {
  readonly err = 'CONNECTION-OPTION-ERROR';

  /**
   * @param message the error, naming the option and what to enter
   * @param option the option, if the error concerns one
   */
  constructor(
    message: string,
    readonly option?: string
  ) {
    super(message);
    this.name = 'OdooOptionError';
  }
}

/**
 * The options of an Odoo connection, in the order the connection form shows them
 *
 * The six user options come first, as two alternatives each (getOdooEndpoint() checks them when connecting):
 * - the server: "subdomain" (Odoo Online) or "base_url" (a self-hosted server or Odoo.sh), with "database" when needed
 * - the login: "api_key" (Odoo 19 and later), or "username" and "password"
 */
export const ODOO_CONN_OPTIONS = {
  subdomain: {
    display_name: 'Odoo Online subdomain',
    short_desc: 'For Odoo Online: the first part of the address you open Odoo at.',
    desc:
      `For Odoo Online: if you open Odoo at 'https://mycompany.odoo.com', enter 'mycompany' or ` +
      `'mycompany.odoo.com'. Leave it empty for a self-hosted server, and enter the server URL instead.`,
    type: 'string',
  },
  base_url: {
    display_name: 'Server URL',
    short_desc: 'For a self-hosted Odoo server: the address you open Odoo at.',
    desc:
      `For a self-hosted Odoo server (or Odoo.sh): the address you open Odoo at, with its port if it has one, ` +
      `for example 'https://erp.example.com' or 'http://192.168.1.20:8069'. When it is set, the subdomain is ` +
      `not used.`,
    type: 'string',
  },
  database: {
    display_name: 'Database',
    short_desc: 'The name of the Odoo database.',
    desc:
      `The name of the Odoo database, as shown in the database selector. Odoo Online uses the subdomain by ` +
      `default. A self-hosted server needs it to log in with a user name and password, and when it hosts more ` +
      `than one database.`,
    type: 'string',
  },
  api_key: {
    display_name: 'API key',
    short_desc: 'An API key of an Odoo user (Odoo 19 and later).',
    desc:
      `An API key, created in Odoo under My Profile > Account Security > New API Key. With an API key, the ` +
      `connection uses the [JSON-2 API](https://www.odoo.com/documentation/19.0/developer/reference/external_api.html) ` +
      `of Odoo 19 and later, and the user name and password are not used. For older versions, enter the user ` +
      `name and the API key as the password instead.`,
    type: 'string',
    sensitive: true,
  },
  username: {
    display_name: 'Username',
    short_desc: 'Your Odoo user name, with the password, when you do not use an API key.',
    desc:
      `The user name (usually the email address) of your Odoo user, when logging in with a password ` +
      `instead of an API key. It needs the password too.`,
    type: 'string',
  },
  password: {
    display_name: 'Password',
    short_desc:
      'The password (or an API key) of the user name, when you do not use the API key field.',
    desc:
      `The password of your Odoo user, or an ` +
      `[API key](https://www.odoo.com/documentation/master/developer/reference/external_api.html) ` +
      `in its place. Odoo Online needs an API key when the user signs in with two-factor authentication ` +
      `or an external provider.`,
    type: 'string',
    sensitive: true,
  },
  // internal options without a display name, set from the options above by the app's set_options_post_auth
  url: { type: 'string' },
  ping_body: { type: 'hash', sensitive: true },
} satisfies TCustomConnOptions;
