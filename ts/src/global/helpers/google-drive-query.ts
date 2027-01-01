// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/** A text in a query of Google Drive, with its quotes; a quote or a backslash in it gets a backslash in front */
export const driveText = (text: string): string => `'${text.replace(/[\\']/g, '\\$&')}'`;
