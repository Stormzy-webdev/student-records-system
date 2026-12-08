const DAY_NAMES = { M: 'Mon', T: 'Tue', W: 'Wed', R: 'Thu', F: 'Fri' };

export const days = (meetingDays = '') => [...meetingDays].map((d) => DAY_NAMES[d] ?? d).join(' ');
export const time = (t) => (t ? String(t).slice(0, 5) : '');
export const schedule = (s) => `${days(s.meeting_days)} ${time(s.start_time)}–${time(s.end_time)}`;

const dateTimeFormat = new Intl.DateTimeFormat('en-ZA', {
  timeZone: 'Africa/Johannesburg',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** ISO timestamp -> 'YYYY-MM-DD HH:mm' (SAST). */
export function dateTime(value) {
  if (!value) return '';
  const parts = Object.fromEntries(dateTimeFormat.formatToParts(new Date(value)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

export const pct = (n) => (n === null || n === undefined ? '—' : `${Number(n).toFixed(1)}%`);
export const fullName = (s) => `${s.first_name} ${s.last_name}`;
