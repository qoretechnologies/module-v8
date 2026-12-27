// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * Returns a state as a trigger gets it back from the host: the module stores a whole number as an integer, and hands
 * an integer that does not fit into 32 bits to JavaScript as a `BigInt`.
 */
export const throughHost = (state: any): any =>
  state &&
  JSON.parse(JSON.stringify(state), (_, value) =>
    Number.isInteger(value) && (value >= 2 ** 32 - 1 || value < -(2 ** 31)) ? BigInt(value) : value
  );
