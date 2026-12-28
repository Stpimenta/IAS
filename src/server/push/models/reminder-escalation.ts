export const ESCALATION_STEPS_MINUTES = [30, 180, 360, 720] as const;
export const PHYSICAL_DISARM_DELAY_MINUTES = 720;
export const PHYSICAL_DISARM_STEP = 3;
export const MIDNIGHT_ALERT_WINDOW_MINUTES = 5;

const SAO_PAULO_PARTS_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export interface SaoPauloMidnightWindow {
  dateKey: string;
  isMidnightWindow: boolean;
}

export function getSaoPauloMidnightWindow(nowMs: number): SaoPauloMidnightWindow {
  const parts = SAO_PAULO_PARTS_FORMATTER.formatToParts(new Date(nowMs));
  const lookup = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? "";

  const year = lookup("year");
  const month = lookup("month");
  const day = lookup("day");
  const rawHour = Number.parseInt(lookup("hour"), 10);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number.parseInt(lookup("minute"), 10);

  return {
    dateKey: `${year}-${month}-${day}`,
    isMidnightWindow: hour === 0 && minute >= 0 && minute < MIDNIGHT_ALERT_WINDOW_MINUTES,
  };
}

export interface NextEscalationResult {
  nextDelayMinutes: number;
  nextStep: number;
  nextNotifyAtIso: string;
}

/**
 * Computes the next reminder interval using capped escalation:
 * initial delay -> 30 min -> 3h -> 6h -> 12h (repeating every 12h).
 */
export function computeNextEscalation(currentStep: number, nowMs: number): NextEscalationResult {
  const safeIndex = Math.max(0, Math.min(currentStep, ESCALATION_STEPS_MINUTES.length - 1));
  const nextDelayMinutes = ESCALATION_STEPS_MINUTES[safeIndex] ?? 720;
  const nextStep = Math.min(safeIndex + 1, ESCALATION_STEPS_MINUTES.length - 1);
  const nextNotifyAtIso = new Date(nowMs + nextDelayMinutes * 60 * 1000).toISOString();

  return {
    nextDelayMinutes,
    nextStep,
    nextNotifyAtIso,
  };
}

export function formatElapsedDurationPt(disarmedAtIso: string, nowMs: number): string {
  const startedMs = Date.parse(disarmedAtIso);
  if (Number.isNaN(startedMs)) {
    return "algum tempo";
  }

  const totalMinutes = Math.max(1, Math.round((nowMs - startedMs) / 60000));
  if (totalMinutes < 60) {
    return `${totalMinutes} min`;
  }

  const days = Math.floor(totalMinutes / 1440);
  const remainingAfterDays = totalMinutes % 1440;
  const hours = Math.floor(remainingAfterDays / 60);
  const minutes = remainingAfterDays % 60;

  if (days >= 1) {
    if (hours === 0) {
      return days === 1 ? "1 dia" : `${days} dias`;
    }
    return `${days === 1 ? "1 dia" : `${days} dias`} e ${hours}h`;
  }

  if (minutes === 0) {
    return hours === 1 ? "1 hora" : `${hours} horas`;
  }

  return `${hours}h ${minutes}min`;
}
