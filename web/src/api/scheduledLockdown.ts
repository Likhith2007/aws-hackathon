import { apiClient } from './client';

// Bucket-attached scheduled connectivity lockdown — see com.hmdm.rest.resource.ScheduledLockdownResource
// (@Path /private/scheduledLockdown) and com.hmdm.task.ScheduledLockdownScheduler.
//   GET    /private/scheduledLockdown            -> ScheduledLockdownPolicy[]
//   PUT    /private/scheduledLockdown            assign / update (pushes current state immediately)
//   DELETE /private/scheduledLockdown/{groupId}  push restore state, then remove
//
// During the daily startTime–endTime window the selected features are cut on the department's phones:
// internet (agent block-all VPN, Wi-Fi + mobile data), Bluetooth, USB data. Server-driven: the
// scheduler pushes the toggles on each window boundary. enabled=false disables the whole schedule.

export interface ScheduledLockdownPolicy {
  groupId: number;
  enabled: boolean;
  startTime?: string | null;
  endTime?: string | null;
  blockInternet: boolean;
  blockBluetooth: boolean;
  blockUsb: boolean;
  blockedNow: boolean;
  updatedAt?: number;
}

export interface ScheduledLockdownRequest {
  groupId: number;
  enabled?: boolean;
  startTime?: string | null;
  endTime?: string | null;
  blockInternet?: boolean;
  blockBluetooth?: boolean;
  blockUsb?: boolean;
}

export async function listScheduledLockdowns(): Promise<ScheduledLockdownPolicy[]> {
  return apiClient.get<ScheduledLockdownPolicy[]>('/private/scheduledLockdown');
}

export async function saveScheduledLockdown(req: ScheduledLockdownRequest): Promise<ScheduledLockdownPolicy> {
  return apiClient.put<ScheduledLockdownPolicy>('/private/scheduledLockdown', req);
}

export async function removeScheduledLockdown(groupId: number): Promise<void> {
  await apiClient.del(`/private/scheduledLockdown/${groupId}`);
}
