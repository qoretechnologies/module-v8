import { forms } from '@googleapis/forms';
import { createGoogleClient } from '../../../global/google-client';
import { sendConfirmed } from '../../../global/helpers/google-write-once';

export const createGoogleFormsClient = (token: string) => {
  const auth = createGoogleClient(token);

  return forms({ version: 'v1', auth, adapter: sendConfirmed });
};
