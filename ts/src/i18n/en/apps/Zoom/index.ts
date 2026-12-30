/* eslint-disable max-len */
const ZoomAppEn = {
  displayName: 'Zoom',
  groups: ['Video Conferencing & Meetings'],
  shortDesc: 'Video conferencing and online meeting platform',
  longDesc:
    'Zoom is a video conferencing and online meeting platform that allows users to host and join virtual meetings, webinars, and video conferences. It offers features such as screen sharing, recording, and chat functionalities to enhance collaboration and communication among participants.',
  actions: {
    meetingDelete: {
      groups: ['Meetings'],
    },
    meeting: {
      groups: ['Meetings'],
    },
    meetingUpdate: {
      groups: ['Meetings'],
    },
    meetings: {
      groups: ['Meetings'],
    },
    meetingCreate: {
      groups: ['Meetings'],
    },
    Getameetingsummary: {
      groups: ['Meetings'],
    },
    meetingRegistrants: {
      groups: ['Meeting Registrants'],
    },
    meetingRegistrantCreate: {
      groups: ['Meeting Registrants'],
    },
    pastMeetingParticipants: {
      groups: ['Meeting Participants'],
    },
    recordingDelete: {
      groups: ['Recordings'],
    },
    recordingGet: {
      groups: ['Recordings'],
    },
    recordingsList: {
      groups: ['Recordings'],
    },
    webinars: {
      groups: ['Webinars'],
    },
    webinarCreate: {
      groups: ['Webinars'],
    },
    webinarDelete: {
      groups: ['Webinars'],
    },
    webinar: {
      groups: ['Webinars'],
    },
    webinarUpdate: {
      groups: ['Webinars'],
    },
    webinarRegistrants: {
      groups: ['Webinar Registrants'],
    },
    webinarRegistrantCreate: {
      groups: ['Webinar Registrants'],
    },
    listWebinarParticipants: {
      groups: ['Webinar Participants'],
    },
  },
  triggers: {
    new_meeting: {
      displayName: 'New meeting',
      shortDesc: 'Triggers when a Zoom meeting is created, started, or ended.',
      longDesc:
        'Monitors Zoom meetings and triggers when meetings are created, started (live), or ended (previous meetings) based on the selected event type. Returns meeting details including topic, duration, join URL, and meeting type. Except in a workspace: if there are more than 1,000 in total, this trigger can miss some of them.',
      options: {
        meeting_event_type: {
          displayName: 'Meeting event type',
          shortDesc: 'Type of meeting event to monitor',
          longDesc:
            'Specifies which type of meeting event triggers this action: "upcoming" (the default) when a meeting is created, "live" when a meeting starts, or "previous_meetings" when a meeting ends. Only scheduled meetings are found, not meetings started with "New meeting" in Zoom. Zoom lists at most 6 months of upcoming meetings, so a meeting that is planned further ahead is not reported when it is created, but once Zoom lists it. "live" finds the meetings that are running at the time of each check, so a short meeting can be missed.',
        },
      },
    },
    new_webinar: {
      displayName: 'New webinar',
      shortDesc: 'Triggers when a new Zoom webinar is created.',
      longDesc:
        'Monitors Zoom webinars and triggers when new webinars are created. Returns webinar details including topic, duration, join URL, and webinar type. Except in a workspace: if there are more than 1,000 in total, this trigger can miss some of them.',
    },
    new_meeting_summary: {
      displayName: 'New meeting summary',
      shortDesc: 'Triggers when a new Zoom meeting summary is created.',
      longDesc:
        'Monitors Zoom meeting summaries and triggers when new summaries are generated after meetings end. Returns summary details including meeting information, host details, and summary timestamps.',
    },
  },
};

export default ZoomAppEn;
