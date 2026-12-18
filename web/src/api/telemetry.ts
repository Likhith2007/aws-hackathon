import { apiClient } from './client';

export interface AppUsage {
  packageName: string;
  /** Human-readable app label (e.g. "Instagram"); may be absent on older agents. */
  appName?: string | null;
  /** Foreground time in the window, milliseconds. */
  foregroundMs: number;
  /** Epoch millis last used (0 if unknown). */
  lastUsedAt: number;
}

export interface AppUsageReport {
  windowStart: number;
  windowEnd: number;
  apps: AppUsage[];
}

export interface TelemetrySnapshot {
  dynamic?: Record<string, unknown>;
  hardware?: Record<string, unknown>;
  identity?: Record<string, unknown>;
  security?: Record<string, unknown>;
  /** Per-app foreground usage ("Digital Wellbeing"); absent until Usage-Access is granted. */
  appUsage?: AppUsageReport | null;
}

export async function getTelemetry(deviceId: number | string): Promise<TelemetrySnapshot | null> {
  return apiClient.get<TelemetrySnapshot | null>(`/private/agent/v1/devices/${deviceId}/telemetry`);
}
