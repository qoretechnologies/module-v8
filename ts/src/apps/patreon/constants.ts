export class PatreonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PatreonError';
  }
}

export const PATREON_APP_NAME = 'Patreon';
/** The address of the service in its documentation; one for the connection, the library and the app's own requests */
export const PATREON_URL = 'https://www.patreon.com';
export const PATREON_APP_LOGO =
  'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxODAgMTgwIj4KCTxwYXRoCgkJZmlsbD0iI2Y5Njc1MyIKCQlkPSJNMTA4LjgxMzU5OTIgMjYuMDY3MjAxMjVjLTI2LjQ2ODI2NiAwLTQ4LjAwMjEzMjEyIDIxLjUzMDY2NjEzLTQ4LjAwMjEzMjEyIDQ3Ljk5NzMzMjEzIDAgMjYuMzg2NTMyNjggMjEuNTMzODY2MTMgNDcuODU0MjY1NDcgNDguMDAyMTMyMTMgNDcuODU0MjY1NDcgMjYuMzg2Mzk5MzcgMCA0Ny44NTMwNjU1LTIxLjQ2NzczMjggNDcuODUzMDY1NS00Ny44NTQyNjU0NyAwLTI2LjQ2NjY2Ni0yMS40NjY2NjYxMy00Ny45OTczMzIxMy00Ny44NTMwNjU0Ny00Ny45OTczMzIxMyIKCS8+Cgk8cGF0aAoJCWZpbGw9IiMwNTJhNDkiCgkJZD0iTTIzLjMzMzMzNSAxNTMuOTMzMzMxNzhWMjYuMDY2NjY3OWgyMy40NjY2NjU3NnYxMjcuODY2NjYzOXoiCgkvPgo8L3N2Zz4KCg==';
