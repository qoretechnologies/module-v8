// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { isUnconfirmedStatus, getUnconfirmedError, wasNeverSent } from './unconfirmed-request';

const READS = /^(Get|List|Describe|Receive)/;

/** Error names of a 4xx answer to a request that the service did not get in full */
const TIMEOUT_ERRORS = ['RequestTimeout', 'RequestTimeoutException', 'TimeoutError'];

interface IAwsClient {
  middlewareStack: { addRelativeTo: (middleware: any, options: any) => void };
}

/** Requests with the same effect however often they are sent: the service recognizes a repeated one by its ID */
const isRecognizedByService = (command: string, input: any): boolean =>
  command === 'CreateInvalidationCommand' ||
  (!!input?.MessageDeduplicationId &&
    /\.fifo$/.test(input.QueueUrl ?? input.TopicArn ?? input.TargetArn ?? ''));

/**
 * Makes a client of the AWS SDK send a request that writes only once.
 *
 * The SDK repeats every request after a server error or a closed connection.  The middleware sits between the SDK's
 * repetition and the transport, after the signature, and replaces the outcome of a request that the service did not
 * confirm with an error that the SDK does not repeat.  The SDK still repeats a request that the service refused as one
 * too many (a status from 400 to 499 with one of the SDK's throttling codes) or because of the local clock, which the
 * SDK has corrected, and one whose connection was never opened.
 */
export const writeOnce = <TClient extends IAwsClient>(client: TClient): TClient => {
  client.middlewareStack.addRelativeTo(
    (next: any, context: any) => async (args: any) => {
      try {
        return await next(args);
      } catch (error: any) {
        const command = context.commandName ?? '';
        const status = error?.$metadata?.httpStatusCode ?? error?.$response?.statusCode;
        const refused =
          status >= 400 && !isUnconfirmedStatus(status) && !TIMEOUT_ERRORS.includes(error.name);
        if (
          refused ||
          READS.test(command) ||
          isRecognizedByService(command, args.input) ||
          wasNeverSent(error)
        ) {
          throw error;
        }
        throw getUnconfirmedError(error, status);
      }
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
