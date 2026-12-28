// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * Returns a state as a trigger gets it back from the host: the module stores a whole number as an integer, and hands
 * an integer beyond `Number.MAX_SAFE_INTEGER`, positive or negative, to JavaScript as a `BigInt`; a whole number from
 * 2^63 on, or below -2^63, is no integer there: it is stored as a float and comes back as a number.
 */
export const throughHost = (state: any): any =>
  state &&
  JSON.parse(JSON.stringify(state), (_, value) =>
    Number.isInteger(value) &&
    !Number.isSafeInteger(value) &&
    value >= -(2 ** 63) &&
    value < 2 ** 63
      ? BigInt(value)
      : value
  );
