import { people } from '@googleapis/people';
import { createGoogleClient } from '../../../global/google-client';
import { sendConfirmed } from '../../../global/helpers/google-write-once';

export const createGooglePeopleClient = (token: string) => {
  const auth = createGoogleClient(token);

  return people({ version: 'v1', auth, adapter: sendConfirmed });
};
