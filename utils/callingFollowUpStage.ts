/** Dealer follow-up stage, 1–7. Stored on dealer_lead_assignments.follow_up_stage. */

export const FOLLOW_UP_STAGE_COUNT = 7;

export function clampFollowUpStage(value: unknown): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(FOLLOW_UP_STAGE_COUNT, n);
}

/** First reschedule starts at 1. Each later reschedule moves one stage, capped at 7. */
export function nextFollowUpStage(current: unknown): number {
  const n = Math.round(Number(current));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(FOLLOW_UP_STAGE_COUNT, n + 1);
}

export function followUpStageApiFields(stage: unknown): {
  followUpStage: number | null;
  follow_up_stage: number | null;
} {
  if (stage === undefined || stage === null || stage === '') {
    return { followUpStage: null, follow_up_stage: null };
  }
  const followUpStage = clampFollowUpStage(stage);
  return { followUpStage, follow_up_stage: followUpStage };
}
