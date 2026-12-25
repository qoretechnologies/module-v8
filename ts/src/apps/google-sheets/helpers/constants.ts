import { sheets } from '@googleapis/sheets';
import { OAuth2Client } from 'google-auth-library';

export const createGoogleSheetsClient = (token: string) => {
  const auth = new OAuth2Client();
  auth.setCredentials({ access_token: token });

  return sheets({ version: 'v4', auth });
};

/** For a request that writes cells: Google's library would also repeat it when its outcome is unknown */
export const WRITE_CELLS_ONCE = {
  retryConfig: { statusCodesToRetry: [[429, 429]], noResponseRetries: 0 },
};
