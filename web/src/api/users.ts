import { apiClient } from './client';

// Admin users & roles — see com.hmdm.rest.resource.UserResource (@Path /private/users).
//   GET    /private/users/all          -> User[]        (requires the "settings" permission)
//   GET    /private/users/roles        -> UserRole[]
//   PUT    /private/users              create (id null) / update            (super- or org-admin)
//   DELETE /private/users/other/{id}   delete                               (super- or org-admin)
//
// For the delegated bucket model a "sub-admin" is simply a User whose role is "Sub-Admin",
// with allDevicesAvailable = false and `groups` listing the buckets they may operate. The server
// (UserDAO.insert / updateUserMainDetails) persists those bucket grants into userDeviceGroupsAccess.

export interface LookupItem {
  id: number;
  name?: string;
}

export interface UserRole {
  id: number;
  name: string;
  description?: string;
  superAdmin?: boolean;
}

export interface ManagedUser {
  id?: number;
  login: string;
  name?: string;
  email?: string;
  /** Returned by the server; echoed back on update so the org-admin customer check passes. */
  customerId?: number;
  userRole?: UserRole;
  /** false = restricted to the buckets listed in `groups` (a sub-admin). */
  allDevicesAvailable?: boolean;
  allConfigAvailable?: boolean;
  /** Assigned buckets (device groups) when restricted. */
  groups?: LookupItem[];
  configurations?: LookupItem[];
  /** Only sent on create / password change. */
  newPassword?: string;
  /** Server-set: false for the current user's own row (can't delete self). */
  editable?: boolean;
}

export const SUB_ADMIN_ROLE_NAME = 'Sub-Admin';

export async function listUsers(): Promise<ManagedUser[]> {
  return apiClient.get<ManagedUser[]>('/private/users/all');
}

export async function listRoles(): Promise<UserRole[]> {
  return apiClient.get<UserRole[]>('/private/users/roles');
}

/** Create (id null) or update (id set) a user. */
export async function saveUser(user: ManagedUser): Promise<void> {
  await apiClient.put('/private/users', user);
}

export async function deleteUser(id: number): Promise<void> {
  await apiClient.del(`/private/users/other/${id}`);
}
