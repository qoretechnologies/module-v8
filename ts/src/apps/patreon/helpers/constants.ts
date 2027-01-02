import { PatreonCreatorClient } from 'patreon-api.ts';
import { IChoicePage } from '../../../global/helpers/choice-list';
import { fetchConfirmedJson } from '../../../global/helpers/redirected-write';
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
    rest: { api: `${PATREON_URL}/api/oauth2/v2`, fetch: fetchConfirmedJson as any },
  });

  return client;
};

/** The service gives the position of the next page; the last page has none */
export const toPatreonChoicePage = <Item>(response: {
  data: Item[];
  meta?: { pagination?: { cursors?: { next?: string | null } | null } };
}): IChoicePage<Item> => ({
  items: response.data,
  next: response.meta?.pagination?.cursors?.next,
});
