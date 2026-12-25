import { PatreonCreatorClient } from 'patreon-api.ts';
import { fetchConfirmed } from '../../../global/helpers/redirected-write';
import { PATREON_URL } from '../constants';

const TOKEN_EXPIRES_IN = 2678400;

export const createPatreonClient = (token: string) => {
  const client = new PatreonCreatorClient({
    oauth: {
      tokenType: 'oauth',
      validateToken: false,
      token: {
        access_token: token,
        token_type: 'Bearer',
        expires_in: TOKEN_EXPIRES_IN.toString(),
        expires_in_epoch: (Date.now() + TOKEN_EXPIRES_IN).toString(),
      },
    } as any,
    // the library repeats every request after a server error, but none after the error of this function
    rest: { api: `${PATREON_URL}/api/oauth2/v2`, fetch: fetchConfirmed as any },
  });

  return client;
};
