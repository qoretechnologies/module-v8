// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import * as path from 'node:path';
import { SchemaRefusedError } from './schema-errors';

/** A content-addressed snapshot whose manifest does not match the running catalogue. */
export class SnapshotContractError extends SchemaRefusedError {
  constructor(message: string, private readonly directory: string) {
    super(message);
  }

  /** A manual invocation can still have an earlier selection exported in its shell. */
  selectionHint(variable: string, readFile: (filename: string, limit: number) => Buffer): string | undefined {
    const snapshots = path.dirname(this.directory);
    if (path.basename(snapshots) !== 'snapshots') return;
    const cache = path.dirname(snapshots);
    try {
      const { current } = JSON.parse(readFile(path.join(cache, 'active.json'), 4096).toString());
      if (typeof current === 'string' && /^[a-f0-9]{64}$/.test(current) && current !== path.basename(this.directory)) {
        return `Snapshot ${this.directory} from ${variable} has been superseded. Cache ${cache} currently selects `
          + `${path.join(snapshots, current)}. Start a fresh shell or re-source the environment file that set ${variable}.`;
      }
    } catch {
      // Standalone snapshots and caches without a readable selection retain the original setup instructions.
    }
  }
}
