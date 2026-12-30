import { Client } from '@sendgrid/client';

/** Returns a client of its own for each call: the package's default export is one object for all of them */
export const createSendGridClient = (token: string): Client => {
  const client = new Client();
  client.setApiKey(token);
  return client;
};
