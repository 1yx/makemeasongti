export const EMPTY_FEEDBACK: string;
export function submissionReason(text: string | null | undefined, decision: string): string;
export interface PreviousReviewRecord {decision?: string | null; reason?: string | null; rejudged?: boolean | null;}
export function describePrevious(record: PreviousReviewRecord | null | undefined): string;
export function createLoadSequencer(): {begin(): number; isCurrent(ticket: number): boolean;};
