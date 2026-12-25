import { sheets } from '@googleapis/sheets';
import { OAuth2Client } from 'google-auth-library';
import { sendConfirmed } from '../../../global/helpers/google-write-once';

export const createGoogleSheetsClient = (token: string) => {
  const auth = new OAuth2Client();
  auth.setCredentials({ access_token: token });

  return sheets({ version: 'v4', auth, adapter: sendConfirmed });
};
