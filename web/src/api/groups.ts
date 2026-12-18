import { apiClient } from './client';
import type { LookupItem } from './users';

// Device groups = "buckets" — see com.hmdm.rest.resource.GroupResource (@Path /private/groups).
//   GET    /private/groups/search   -> Group[]
//   PUT    /private/groups          create (id null) / rename (id set)   (requires "settings")
//   DELETE /private/groups/{id}     delete (fails if the bucket still has devices)
//
// Device <-> bucket assignment is a device-side bulk op — see DeviceResource#updateDeviceGroupBulk
//   POST /private/devices/groupBulk  { ids, groups, action: 'set' | 'clear' }
// This is now gated on "settings" (super/org-admin) so only they re-partition the fleet.

export interface Bucket {
  id?: number;
  name: string;
  /** Returned by the server; must be echoed back on rename so the org-admin customer check passes. */
  customerId?: number;
  /** Set for a sub-department (points at its parent department); null/absent for a top-level dept. */
  parentId?: number | null;
}

/** Create a sub-department under a parent department (the parent dept's sub-admin may do this). */
export async function createSubDepartment(name: string, parentId: number): Promise<void> {
  await apiClient.put('/private/groups', { name, parentId });
}

export async function listGroups(): Promise<Bucket[]> {
  return apiClient.get<Bucket[]>('/private/groups/search');
}

/** Create (id null) or rename (id set) a bucket. */
export async function saveGroup(group: Bucket): Promise<void> {
  await apiClient.put('/private/groups', group);
}

export async function deleteGroup(id: number): Promise<void> {
  await apiClient.del(`/private/groups/${id}`);
}

/**
 * Add (`set`) or remove (`clear`) a bucket on a set of devices in one call.
 * The server merges/removes the given group on each device id.
 */
export async function setDevicesBucket(
  deviceIds: number[],
  bucket: LookupItem,
  action: 'set' | 'clear',
): Promise<void> {
  await apiClient.post('/private/devices/groupBulk', {
    ids: deviceIds,
    groups: [bucket],
    action,
  });
}
