import { forms } from '@googleapis/forms';
import { createGoogleClient } from '../../../global/google-client';

export const createGoogleFormsClient = (token: string) => {
  const auth = createGoogleClient(token);

  return forms({ version: 'v1', auth });
};
