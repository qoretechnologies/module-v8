import { sheets } from '@googleapis/sheets';
import { createGoogleClient } from '../../../global/google-client';
import { sendConfirmed } from '../../../global/helpers/google-write-once';

export const createGoogleSheetsClient = (token: string) => {
  const auth = createGoogleClient(token);

  return sheets({ version: 'v4', auth, adapter: sendConfirmed });
};
