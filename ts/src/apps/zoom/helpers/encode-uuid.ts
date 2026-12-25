// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * Returns the number or the UUID of a meeting or a webinar as it stands in the path of a request that the app makes
 * itself: encoded once, and twice if it begins with "/" or contains "//", as Zoom asks for it. For an action with an
 * API description, `double_encoded_path_vars` does the same.
 *
 * See https://developers.zoom.us/docs/api/using-zoom-apis/#meeting-id-and-uuid
 */
export const encodeZoomIdForPath = (id: string | number): string => {
  const value = String(id);
  const encoded = encodeURIComponent(value);
  return value.startsWith('/') || value.includes('//') ? encodeURIComponent(encoded) : encoded;
};
