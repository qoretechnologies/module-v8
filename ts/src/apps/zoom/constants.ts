export const ZOOM_APP_NAME = 'Zoom';

export const ZOOM_APP_LOGO =
  'PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0idXRmLTgiPz48IS0tIFVwbG9hZGVkIHRvOiBTVkcgUmVwbywgd3d3LnN2Z3JlcG8uY29tLCBHZW5lcmF0b3I6IFNWRyBSZXBvIE1peGVyIFRvb2xzIC0tPgo8c3ZnIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIKYXJpYS1sYWJlbD0iWm9vbSIgcm9sZT0iaW1nIgp2aWV3Qm94PSIwIDAgNTEyIDUxMiI+PHJlY3QKd2lkdGg9IjUxMiIgaGVpZ2h0PSI1MTIiCnJ4PSIxNSUiCmZpbGw9IiMyRDhDRkYiLz48cGF0aCBmaWxsPSIjZmZmZmZmIiBkPSJNNDI4IDM1N2M4IDIgMTUtMiAxOS04IDItMyAyLTggMi0xOVYxNzljMC0xMSAwLTE1LTItMTktMy04LTExLTExLTE5LTgtMjEgMTQtNjcgNTUtNjggNzItLjggMy0uOCA4LS44IDE1djM4YzAgOCAwIDExIC44IDE1IDEgOCA0IDE1IDggMTkgMTIgOSA1MiA0NSA2MSA0NXpNNjQgMTg3YzAtMTUgMC0yMyAzLTI3IDItNCA4LTggMTEtMTEgNC0zIDExLTMgMjctM2gxMjljMzggMCA1NyAwIDcyIDggMTEgOCAyMyAxNSAzMCAzMCA4IDE1IDggMzQgOCA3MnY2OGMwIDE1IDAgMjMtMyAyNy0yIDQtOCA4LTExIDExLTQgMy0xMSAzLTI3IDNIMTc0Yy0zOCAwLTU3IDAtNzItOC0xMS04LTIzLTE1LTMwLTMwLTgtMTUtOC0zNC04LTcyeiIvPjwvc3ZnPg==';

export class ZoomError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZoomError';
  }
}

export const ZOOM_APP_API_URL = 'https://api.zoom.us/v2';

/**
 * The version of the unique keys the Zoom polling triggers dedupe on.
 *
 * Bumped whenever a trigger changes the field it takes its key from, so that a delivery checkpoint written
 * under the old key is discarded and a fresh baseline taken, instead of every current item being replayed
 * as new (see `pollCreatedItemsForTrigger`).
 *
 * - 2: meetings started or ended, and meeting summaries, dedupe on the instance UUID rather than the
 *   meeting number, so every instance of a recurring or PMI meeting is reported
 */
export const ZOOM_TRIGGER_KEY_VERSION = 2;

export const ZoomEndpointData = {
  url: ZOOM_APP_API_URL,
  endpointId: ZOOM_APP_NAME,
};

/**
 * The descriptions of the options for which Zoom's API description asks the caller to encode a UUID. The actions name
 * the option in `double_encoded_path_vars`, so that the module encodes the UUID when it sends the request.
 */
export const ZOOM_UUID_OPTION_DESCRIPTIONS = {
  pastMeeting:
    "The meeting's ID or its universally unique ID (UUID). With a meeting ID, the response is for the latest instance " +
    'of the meeting. Enter a UUID as Zoom shows it, without encoding it.',
  meetingSummary:
    "The meeting's universally unique ID (UUID). Enter it as Zoom shows it, without encoding it.",
  recordings:
    'The ID or the UUID of a meeting or a webinar. With an ID, the response is for the latest instance of the meeting ' +
    'or the webinar. Enter a UUID as Zoom shows it, without encoding it.',
  pastWebinar:
    "The webinar's ID or its universally unique ID (UUID). With a webinar ID, the response is for the latest instance " +
    'of the webinar. Enter a UUID as Zoom shows it, without encoding it.',
} as const;
