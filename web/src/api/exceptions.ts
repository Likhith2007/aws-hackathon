import { apiClient } from './client';

// Policy exceptions (agent v1): a time-boxed, approved relaxation of a policy for a whole
// department or a single device — e.g. "give internet during the festival, 6pm–11pm".
//
//   GET  /rest/private/agent/v1/exceptions[?status=]       -> PolicyException[]
//   POST /rest/private/agent/v1/exceptions                 -> create a request (status=pending)
//   POST /rest/private/agent/v1/exceptions/{id}/approve    -> approve (status=approved)
//   POST /rest/private/agent/v1/exceptions/{id}/reject     -> reject  (status=rejected)
//   POST /rest/private/agent/v1/exceptions/{id}/cancel     -> cancel  (requester or admin)
//
// A sub-admin raises a request; a super-admin (or a user with the "settings" permission) approves
// it. While an exception is approved AND the current time is inside [startAt, endAt], the server
// folds it into the config it hands the affected device(s), reversing the matching restriction
// (internet block / blocked apps / content filter) for the duration, then auto-reverts.

export type ExceptionScope = 'department' | 'device';

// What the exception relaxes. Keep in sync with the server's ExceptionKind.
//   internet       -> lifts a scheduled internet block / internetBlock VPN for the window
//   apps           -> unblocks the group-policy blocked apps (e.g. social media) for the window
//   contentFilter  -> relaxes the content filter ("V-Scaler" safe-DNS) for the window
export type ExceptionType = 'internet' | 'apps' | 'contentFilter';

export type ExceptionStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'cancelled'
  | 'expired';

export interface PolicyException {
  id: number;
  scope: ExceptionScope;
  /** Department id (scope=department) or device number (scope=device), as a string. */
  targetId: string;
  /** Human label the server resolves: department name or device description. */
  targetName?: string | null;
  type: ExceptionType;
  reason: string;
  /** Window, epoch millis. */
  startAt: number;
  endAt: number;
  status: ExceptionStatus;
  requestedBy?: string | null;
  requestedAt: number;
  resolvedBy?: string | null;
  resolvedAt?: number | null;
  /** Approver's note on reject/approve. */
  decisionNote?: string | null;
  createdAt: number;
}

export interface NewException {
  scope: ExceptionScope;
  targetId: string;
  type: ExceptionType;
  reason: string;
  startAt: number;
  endAt: number;
}

export async function listExceptions(
  status?: ExceptionStatus,
  signal?: AbortSignal,
): Promise<PolicyException[]> {
  const q = status ? `?status=${encodeURIComponent(status)}` : '';
  return apiClient.get<PolicyException[]>(`/private/agent/v1/exceptions${q}`, signal);
}

export async function createException(body: NewException): Promise<PolicyException> {
  return apiClient.post<PolicyException>('/private/agent/v1/exceptions', body);
}

export async function approveException(
  id: number | string,
  note?: string,
): Promise<PolicyException> {
  return apiClient.post<PolicyException>(
    `/private/agent/v1/exceptions/${id}/approve`,
    note ? { note } : {},
  );
}

export async function rejectException(
  id: number | string,
  note?: string,
): Promise<PolicyException> {
  return apiClient.post<PolicyException>(
    `/private/agent/v1/exceptions/${id}/reject`,
    note ? { note } : {},
  );
}

export async function cancelException(id: number | string): Promise<PolicyException> {
  return apiClient.post<PolicyException>(`/private/agent/v1/exceptions/${id}/cancel`, {});
}

// ---- UI helpers -------------------------------------------------------------

export const EXCEPTION_TYPE_LABEL: Record<ExceptionType, string> = {
  internet: 'Internet access',
  apps: 'Blocked apps',
  contentFilter: 'Content filter',
};

/** True while an approved exception is currently in effect. */
export function isActive(e: PolicyException, now = Date.now()): boolean {
  return e.status === 'approved' && now >= e.startAt && now < e.endAt;
}

/** A coarse lifecycle state for display, derived from status + window. */
export function phaseOf(
  e: PolicyException,
  now = Date.now(),
): 'pending' | 'active' | 'scheduled' | 'ended' | 'rejected' | 'cancelled' {
  if (e.status === 'pending') return 'pending';
  if (e.status === 'rejected') return 'rejected';
  if (e.status === 'cancelled') return 'cancelled';
  // approved / expired
  if (now >= e.endAt) return 'ended';
  if (now < e.startAt) return 'scheduled';
  return 'active';
}
