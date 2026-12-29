export type WeekdayKey = 'sat' | 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri';

export interface DayClosingConfig {
  enabled: boolean;
  time: string; // "HH:MM" in 24-hour Asia/Baghdad format
}

export type WeeklyClosingSchedule = Record<WeekdayKey, DayClosingConfig>;

export interface WeekdayMeta {
  key: WeekdayKey;
  arLabel: string;
  enShort: string;
}

export const ORDERED_WEEKDAYS: WeekdayMeta[] = [
  { key: 'sat', arLabel: 'السبت', enShort: 'Sat' },
  { key: 'sun', arLabel: 'الأحد', enShort: 'Sun' },
  { key: 'mon', arLabel: 'الإثنين', enShort: 'Mon' },
  { key: 'tue', arLabel: 'الثلاثاء', enShort: 'Tue' },
  { key: 'wed', arLabel: 'الأربعاء', enShort: 'Wed' },
  { key: 'thu', arLabel: 'الخميس', enShort: 'Thu' },
  { key: 'fri', arLabel: 'الجمعة', enShort: 'Fri' },
];

const WEEKDAY_EN_TO_KEY: Record<string, WeekdayKey> = {
  sat: 'sat',
  sun: 'sun',
  mon: 'mon',
  tue: 'tue',
  wed: 'wed',
  thu: 'thu',
  fri: 'fri',
};

const WEEKDAY_KEY_TO_AR: Record<WeekdayKey, string> = {
  sat: 'السبت',
  sun: 'الأحد',
  mon: 'الإثنين',
  tue: 'الثلاثاء',
  wed: 'الأربعاء',
  thu: 'الخميس',
  fri: 'الجمعة',
};

export const TIME_HHMM_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export const isValidTimeHHMM = (value: unknown): value is string =>
  typeof value === 'string' && TIME_HHMM_REGEX.test(value.trim());

export const normalizeTimeHHMM = (value: unknown, fallback = '21:00'): string => {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{1,2})$/);
  if (!match) return isValidTimeHHMM(trimmed) ? trimmed : fallback;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return fallback;
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

export const createDefaultWeeklySchedule = (defaultTime = '21:00'): WeeklyClosingSchedule => {
  const safeTime = normalizeTimeHHMM(defaultTime, '21:00');
  return {
    sat: { enabled: true, time: safeTime },
    sun: { enabled: true, time: safeTime },
    mon: { enabled: true, time: safeTime },
    tue: { enabled: true, time: safeTime },
    wed: { enabled: true, time: safeTime },
    thu: { enabled: true, time: safeTime },
    fri: { enabled: true, time: safeTime },
  };
};

export interface BaghdadNowInfo {
  todayStr: string; // "YYYY-MM-DD" in Asia/Baghdad
  weekdayKey: WeekdayKey;
  weekdayAr: string;
  hour: number;
  minute: number;
  second: number;
  currentSeconds: number;
  currentMinutes: number;
}

export const getBaghdadNowInfo = (nowInput: Date | number = Date.now()): BaghdadNowInfo => {
  const now = nowInput instanceof Date ? nowInput : new Date(nowInput);
  try {
    const dateFormatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Baghdad',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const todayStr = dateFormatter.format(now);

    const timeFormatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Baghdad',
      weekday: 'short',
      hour12: false,
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    const parts = timeFormatter.formatToParts(now);
    const rawHour = parseInt(parts.find((p) => p.type === 'hour')?.value || '0', 10);
    const hour = rawHour === 24 ? 0 : rawHour;
    const minute = parseInt(parts.find((p) => p.type === 'minute')?.value || '0', 10);
    const second = parseInt(parts.find((p) => p.type === 'second')?.value || '0', 10);
    const rawWeekday = (parts.find((p) => p.type === 'weekday')?.value || 'sat')
      .trim()
      .toLowerCase()
      .slice(0, 3);
    const weekdayKey: WeekdayKey = WEEKDAY_EN_TO_KEY[rawWeekday] || 'sat';

    return {
      todayStr,
      weekdayKey,
      weekdayAr: WEEKDAY_KEY_TO_AR[weekdayKey],
      hour,
      minute,
      second,
      currentSeconds: hour * 3600 + minute * 60 + second,
      currentMinutes: hour * 60 + minute,
    };
  } catch {
    const iso = now.toISOString();
    const todayStr = iso.split('T')[0];
    const hour = now.getUTCHours();
    const minute = now.getUTCMinutes();
    const second = now.getUTCSeconds();
    const dayIdx = now.getUTCDay(); // 0=Sun..6=Sat
    const map: WeekdayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    const weekdayKey = map[dayIdx] || 'sat';
    return {
      todayStr,
      weekdayKey,
      weekdayAr: WEEKDAY_KEY_TO_AR[weekdayKey],
      hour,
      minute,
      second,
      currentSeconds: hour * 3600 + minute * 60 + second,
      currentMinutes: hour * 60 + minute,
    };
  }
};

/**
 * Parses `settings/auto_lock_time` Firestore document into a complete 7-day schedule.
 * Supports:
 * 1) `data.weeklySchedule`: `{ sat: { enabled: boolean, time: "HH:MM" }, ... }`
 * 2) `data.dailyTimes` or flat `{ sat: "22:00", sun: "23:00", ... }` (null/false/"" disables day)
 * 3) Legacy single `data.time` or `data.targetTime` (used as default for all days)
 */
export const parseClosingScheduleFromDoc = (
  data: Record<string, any> | null | undefined,
  fallbackTime = '21:00'
): WeeklyClosingSchedule => {
  const legacyTimeRaw = data?.time || data?.targetTime;
  const baseDefault = normalizeTimeHHMM(legacyTimeRaw, fallbackTime);
  const result = createDefaultWeeklySchedule(baseDefault);

  if (!data || typeof data !== 'object') {
    return result;
  }

  const structured =
    data.weeklySchedule && typeof data.weeklySchedule === 'object' ? data.weeklySchedule : null;
  const flatMap =
    data.dailyTimes && typeof data.dailyTimes === 'object' ? data.dailyTimes : null;

  for (const { key } of ORDERED_WEEKDAYS) {
    if (structured && Object.prototype.hasOwnProperty.call(structured, key)) {
      const entry = structured[key];
      if (entry && typeof entry === 'object') {
        const enabled = entry.enabled !== false;
        const time = isValidTimeHHMM(entry.time)
          ? entry.time.trim()
          : normalizeTimeHHMM(entry.time, baseDefault);
        result[key] = { enabled, time };
        continue;
      }
      if (typeof entry === 'string') {
        const trimmed = entry.trim();
        result[key] =
          trimmed === ''
            ? { enabled: false, time: baseDefault }
            : { enabled: true, time: normalizeTimeHHMM(trimmed, baseDefault) };
        continue;
      }
      if (entry === false || entry === null) {
        result[key] = { enabled: false, time: baseDefault };
        continue;
      }
    }

    const flatVal =
      flatMap && Object.prototype.hasOwnProperty.call(flatMap, key)
        ? flatMap[key]
        : Object.prototype.hasOwnProperty.call(data, key)
        ? data[key]
        : undefined;

    if (flatVal !== undefined) {
      if (flatVal === null || flatVal === false) {
        result[key] = { enabled: false, time: baseDefault };
      } else if (typeof flatVal === 'string') {
        const trimmed = flatVal.trim();
        result[key] =
          trimmed === ''
            ? { enabled: false, time: baseDefault }
            : { enabled: true, time: normalizeTimeHHMM(trimmed, baseDefault) };
      } else if (typeof flatVal === 'object') {
        result[key] = {
          enabled: flatVal.enabled !== false,
          time: normalizeTimeHHMM(flatVal.time, baseDefault),
        };
      }
    }
  }

  return result;
};

export interface EffectiveClosingStatus {
  todayStr: string;
  weekdayKey: WeekdayKey;
  weekdayAr: string;
  enabled: boolean;
  time: string | null; // null when disabled for today
  targetSeconds: number | null;
  targetMinutes: number | null;
  currentSeconds: number;
  currentMinutes: number;
  diffSeconds: number | null; // positive = remaining, <=0 = expired, null = disabled
  isPastClosing: boolean;
}

export const getEffectiveClosingForDate = (
  schedule: WeeklyClosingSchedule,
  nowInput: Date | number = Date.now()
): EffectiveClosingStatus => {
  const baghdad = getBaghdadNowInfo(nowInput);
  const dayConfig = schedule?.[baghdad.weekdayKey];

  if (!dayConfig || !dayConfig.enabled || !isValidTimeHHMM(dayConfig.time)) {
    return {
      todayStr: baghdad.todayStr,
      weekdayKey: baghdad.weekdayKey,
      weekdayAr: baghdad.weekdayAr,
      enabled: false,
      time: null,
      targetSeconds: null,
      targetMinutes: null,
      currentSeconds: baghdad.currentSeconds,
      currentMinutes: baghdad.currentMinutes,
      diffSeconds: null,
      isPastClosing: false,
    };
  }

  const [hStr, mStr] = dayConfig.time.split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  const targetSeconds = h * 3600 + m * 60;
  const targetMinutes = h * 60 + m;
  const diffSeconds = targetSeconds - baghdad.currentSeconds;

  return {
    todayStr: baghdad.todayStr,
    weekdayKey: baghdad.weekdayKey,
    weekdayAr: baghdad.weekdayAr,
    enabled: true,
    time: dayConfig.time,
    targetSeconds,
    targetMinutes,
    currentSeconds: baghdad.currentSeconds,
    currentMinutes: baghdad.currentMinutes,
    diffSeconds,
    isPastClosing: baghdad.currentSeconds >= targetSeconds,
  };
};

export const formatClosingTime12hAr = (timeStr?: string | null): string => {
  if (!timeStr || !isValidTimeHHMM(timeStr)) return 'موقوف';
  const [hStr, mStr] = timeStr.split(':');
  let h = parseInt(hStr, 10);
  const ampm = h >= 12 ? 'م' : 'ص';
  h = h % 12 || 12;
  return `${String(h).padStart(2, '0')}:${mStr} ${ampm}`;
};

export const formatClosingTime12hEn = (timeStr?: string | null): string => {
  if (!timeStr || !isValidTimeHHMM(timeStr)) return 'OFF';
  const [hStr, mStr] = timeStr.split(':');
  let h = parseInt(hStr, 10);
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${String(h).padStart(2, '0')}:${mStr} ${ampm}`;
};

export const validateWeeklySchedule = (
  schedule: WeeklyClosingSchedule
): { valid: boolean; error?: string } => {
  for (const { key, arLabel } of ORDERED_WEEKDAYS) {
    const entry = schedule?.[key];
    if (!entry) {
      return { valid: false, error: `بيانات يوم ${arLabel} غير مكتملة.` };
    }
    if (entry.enabled && !isValidTimeHHMM(entry.time)) {
      return {
        valid: false,
        error: `يرجى إدخال وقت صحيح ليوم ${arLabel} بصيغة (HH:MM).`,
      };
    }
  }
  return { valid: true };
};

export const buildAutoLockFirestorePayload = (
  schedule: WeeklyClosingSchedule,
  updatedBy: string
): Record<string, any> => {
  const baghdad = getBaghdadNowInfo();
  const weeklySchedule: WeeklyClosingSchedule = {} as WeeklyClosingSchedule;
  const dailyTimes: Record<WeekdayKey, string | null> = {} as Record<WeekdayKey, string | null>;

  for (const { key } of ORDERED_WEEKDAYS) {
    const item = schedule[key];
    const safeTime = normalizeTimeHHMM(item?.time, '21:00');
    const enabled = Boolean(item?.enabled);
    weeklySchedule[key] = { enabled, time: safeTime };
    dailyTimes[key] = enabled ? safeTime : null;
  }

  // Keep a legacy single `time` field pointing to today's enabled time or first enabled day
  const firstEnabled = ORDERED_WEEKDAYS.find((d) => weeklySchedule[d.key].enabled);
  const legacyTime =
    (weeklySchedule[baghdad.weekdayKey].enabled ? weeklySchedule[baghdad.weekdayKey].time : null) ||
    (firstEnabled ? weeklySchedule[firstEnabled.key].time : '21:00');

  return {
    time: legacyTime,
    weeklySchedule,
    dailyTimes,
    timezone: 'Asia/Baghdad',
    updatedAt: new Date().toISOString(),
    updatedBy: String(updatedBy || 'Admin').trim().slice(0, 120),
  };
};
