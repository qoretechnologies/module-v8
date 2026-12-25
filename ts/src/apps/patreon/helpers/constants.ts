import { PatreonCreatorClient } from 'patreon-api.ts';
import {
  getUnconfirmedError,
  isReadMethod,
  isUnconfirmedStatus,
  UnconfirmedRequestError,
  wasNeverSent,
} from '../../../global/helpers/unconfirmed-request';

const TOKEN_EXPIRES_IN = 2678400;

/** The library repeats every request after a server error, but none after the error thrown here for one that writes */
const fetchConfirmed: typeof fetch = async (url, init) => {
  if (isReadMethod(init?.method)) {
    return fetch(url, init);
  }
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    throw wasNeverSent(error) ? error : getUnconfirmedError(error);
  }
  if (isUnconfirmedStatus(response.status)) {
    throw new UnconfirmedRequestError(response.status);
  }

  return response;
};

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
    rest: { fetch: fetchConfirmed as any },
  });

  return client;
};
