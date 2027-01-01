// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { checkResourceName, idText } from '../../../global/helpers/path-id';
import { BigMlError } from '../constants';

/** Checks the ID of a record of BigML before a request; the name is the option's */
export const typedId = (id: unknown, name: string): string => idText(id, name, BigMlError);

/**
 * Returns the address of a resource of BigML, whose ID is its name with the kind in front, such as "anomaly/abc123".
 *
 * @param id the ID, as it was chosen or typed
 * @param kind the kind of the resource
 * @param name the name of the option, for the error
 */
export const resourcePath = (id: unknown, kind: string, name: string): string => {
  const resource = typedId(id, name);
  checkResourceName(resource, kind, name, BigMlError);

  return resource;
};
