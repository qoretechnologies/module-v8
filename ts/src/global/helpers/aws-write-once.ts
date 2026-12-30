// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { isUnconfirmedStatus, getUnconfirmedError, wasNeverSent } from './unconfirmed-request';

const READS = /^(Get|List|Describe|Receive)/;

/** Error names of a 4xx answer to a request that the service did not get in full */
const TIMEOUT_ERRORS = ['RequestTimeout', 'RequestTimeoutException', 'TimeoutError'];

interface IAwsClient {
  middlewareStack: { addRelativeTo: (middleware: any, options: any) => void };
}

/**
 * SQS and SNS recognize the ID of a message for five minutes: a repeat that starts within this time after the first
 * attempt gets there well before
 */
const MAX_REPEAT_MS = 60000;

/**
 * Requests that the service recognizes when they are repeated, by an ID that this request has.  A FIFO queue or topic
 * can also use the content of a message instead of an ID, but the request does not tell if it does.
 */
const isRecognizedByService = (command: string, input: any): boolean =>
  (command === 'CreateInvalidationCommand' && !!input?.InvalidationBatch?.CallerReference) ||
  (!!input?.MessageDeduplicationId &&
    /\.fifo$/.test(input.QueueUrl ?? input.TopicArn ?? input.TargetArn ?? ''));

/**
 * Makes a client of the AWS SDK send a request that writes only once.
 *
 * The SDK repeats every request after a server error or a closed connection.  The middleware sits between the SDK's
 * repetition and the transport, after the signature, and replaces the outcome of a request that the service did not
 * confirm with an error that the SDK does not repeat.  The SDK still repeats a request that the service refused as one
 * too many (a status from 400 to 499 with one of the SDK's throttling codes) or because of the local clock, which the
 * SDK has corrected, one whose connection was never opened, and one that the service recognizes, for a limited time.
 */
export const writeOnce = <TClient extends IAwsClient>(client: TClient): TClient => {
  client.middlewareStack.addRelativeTo(
    (next: any, context: any) => {
      // both for all attempts of one request
      const started = Date.now();
      let unconfirmed: Error | undefined;

      return async (args: any) => {
        if (unconfirmed && Date.now() - started > MAX_REPEAT_MS) {
          throw unconfirmed;
        }
        try {
          return await next(args);
        } catch (error: any) {
          const command = context.commandName ?? '';
          const status = error?.$metadata?.httpStatusCode ?? error?.$response?.statusCode;
          const refused =
            status >= 400 && !isUnconfirmedStatus(status) && !TIMEOUT_ERRORS.includes(error.name);
          if (refused || READS.test(command) || wasNeverSent(error)) {
            throw error;
          }
          unconfirmed = getUnconfirmedError(error, status);
          throw isRecognizedByService(command, args.input) ? error : unconfirmed;
        }
      };
    },
    {
      name: 'writeOnceMiddleware',
      relation: 'after',
      toMiddleware: 'httpSigningMiddleware',
      override: true,
    }
  );

  return client;
};
