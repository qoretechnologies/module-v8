import { getTriggerCheckpoint } from './trigger-checkpoint';

// QorusRequest uses zero when it never got an HTTP response. Keep only the status across
// app-specific error wrappers: messages and response bodies can contain credentials.
const requestStatus = (error: unknown): number | undefined => {
  try {
    const status = (error as { statusCode?: number } | null)?.statusCode;
    return status === 0 ||
      (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599)
      ? status
      : undefined;
  } catch {
    // Even reading a property of a thrown object can fail.
    return undefined;
  }
};

export const withRequestStatus = <T extends Error>(wrapped: T, error: unknown): T => {
  const statusCode = requestStatus(error);
  if (statusCode !== undefined) {
    Object.defineProperty(wrapped, 'statusCode', { value: statusCode, configurable: true });
  }
  return wrapped;
};

/** One reporter per running trigger. The host owns the app/action identity and formats the warning. */
export const createPollReporter = () => {
  const host = getTriggerCheckpoint();
  let previous = 0;
  const report = (state: number) => {
    if (previous === state) return;
    previous = state;
    try {
      host?.reportPoll?.(state);
    } catch {
      // A broken logging sink must not stop delivery or cause a second delivery.
    }
  };

  return {
    failed(error: unknown) {
      const status = requestStatus(error);
      report(status === 0 ? -1 : (status ?? -2));
    },
    recovered: () => report(0),
  };
};
