import { apiClient } from './client';

// Bucket-attached "Content Filter" policy — see com.hmdm.rest.resource.ContentFilterResource
// (@Path /private/contentFilter, "settings"-gated) and com.hmdm.task.ContentFilterAsserter.
//   GET    /private/contentFilter            -> ContentFilterPolicy[]   (all buckets' policies)
//   PUT    /private/contentFilter            assign / update (pushes to the bucket immediately)
//   DELETE /private/contentFilter/{groupId}  push the "off" set, then remove
//
// Turning a filter ON pushes, to every device in the bucket: Private DNS forced to the
// resolver + DISALLOW_CONFIG_PRIVATE_DNS (un-bypassable) + VPN/safe-boot/add-user blocks +
// Chrome DoH off + other browsers hidden (so Chrome stays the only browser). The asserter
// re-applies every 30 min and auto-covers devices that later join the bucket. enabled:false
// is the emergency kill switch (un-filters the whole bucket).

/** The resolver the fleet points at by default (self-hosted AdGuard Home + HaGeZi lists). */
export const DEFAULT_DNS_HOST = '4.213.1.98.nip.io';

export interface ContentFilterPolicy {
  groupId: number;
  enabled: boolean;
  dnsHost: string;
  dnsMode: string;
  chromeDohOff: boolean;
  /** JSON array string of package names, or null → asserter's default browser/VPN block list. */
  blockedPackages?: string | null;
  blockDebugging: boolean;
  updatedAt?: number;
}

/** Request body for assign/update. Omitted fields fall back to server defaults. */
export interface ContentFilterRequest {
  groupId: number;
  enabled?: boolean;
  dnsHost?: string;
  dnsMode?: string;
  chromeDohOff?: boolean;
  blockedPackages?: string[];
  blockDebugging?: boolean;
}

export async function listContentFilters(): Promise<ContentFilterPolicy[]> {
  return apiClient.get<ContentFilterPolicy[]>('/private/contentFilter');
}

/** Assign or update a bucket's content filter; the server pushes to its devices at once. */
export async function saveContentFilter(req: ContentFilterRequest): Promise<ContentFilterPolicy> {
  return apiClient.put<ContentFilterPolicy>('/private/contentFilter', req);
}

/** Remove a bucket's content filter (pushes the off-set first, then deletes). */
export async function removeContentFilter(groupId: number): Promise<void> {
  await apiClient.del(`/private/contentFilter/${groupId}`);
}
