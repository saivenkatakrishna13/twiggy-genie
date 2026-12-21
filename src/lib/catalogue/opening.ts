// Pure parsing and helpers for restaurant open_hours strings such as
// "10:00-23:00" or overnight "18:00-02:00". Minutes are local wall-clock
// minutes from midnight (0..1439). No server timezone is involved.

export type OpenHours = {
  startMinute: number;
  endMinute: number;
  overnight: boolean;
};

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function parseTimeToMinutes(value: string): number | null {
  const match = TIME_PATTERN.exec(value);
  if (!match) {
    return null;
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

export function parseOpenHours(value: string): OpenHours | null {
  const parts = value.split("-");
  if (parts.length !== 2) {
    return null;
  }
  const start = parseTimeToMinutes(parts[0]);
  const end = parseTimeToMinutes(parts[1]);
  if (start === null || end === null || start === end) {
    return null;
  }
  return { startMinute: start, endMinute: end, overnight: end < start };
}

export function isWithinOpenHours(hours: OpenHours, minuteOfDay: number): boolean {
  if (!Number.isInteger(minuteOfDay) || minuteOfDay < 0 || minuteOfDay > 1439) {
    return false;
  }
  if (hours.overnight) {
    return minuteOfDay >= hours.startMinute || minuteOfDay < hours.endMinute;
  }
  return minuteOfDay >= hours.startMinute && minuteOfDay < hours.endMinute;
}
