import { apiClient } from './client';

// Per-device app-activity timeline — GET /private/agent/v1/devices/{n}/activity?since=
// Each entry is one completed app-foreground session, appended server-side from the agent's
// telemetry appSessions[] (see the app_activity table). Newest first.

export interface AppActivityEvent {
  id?: number;
  deviceNumber?: string;
  packageName: string;
  appName?: string | null;
  /** Epoch millis the app came to the foreground. */
  startedAt: number;
  /** Foreground duration of this session, milliseconds. */
  foregroundMs: number;
  recordedAt?: number;
}

export async function listAppActivity(
  deviceId: number | string,
  since = 0,
): Promise<AppActivityEvent[]> {
  return apiClient.get<AppActivityEvent[]>(
    `/private/agent/v1/devices/${deviceId}/activity?since=${since}`,
  );
}
