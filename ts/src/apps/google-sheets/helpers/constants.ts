import { sheets } from '@googleapis/sheets';
import { createGoogleClient } from '../../../global/google-client';

export const createGoogleSheetsClient = (token: string) => {
  const auth = createGoogleClient(token);

  return sheets({ version: 'v4', auth });
};
