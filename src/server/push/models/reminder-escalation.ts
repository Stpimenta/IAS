export const ESCALATION_STEPS_MINUTES = [30, 180, 360, 720] as const;
export const PHYSICAL_DISARM_DELAY_MINUTES = 720;
export const PHYSICAL_DISARM_STEP = 3;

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
