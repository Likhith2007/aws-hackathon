/*
 *
 * Headwind MDM: Open Source Android MDM Software
 * https://h-mdm.com
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *       http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 */

package com.hmdm.security;

import com.hmdm.persistence.domain.Device;
import com.hmdm.persistence.domain.User;
import com.hmdm.rest.json.LookupItem;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * <p>Per-device (bucket) authorization for the delegated sub-admin model.</p>
 *
 * <p>The customer boundary is enforced elsewhere ({@code AbstractDAO} / customerId checks). This
 * utility adds the <em>second</em> axis the fleet-list query already enforces
 * ({@code DeviceMapper.allowedDevicesSelect}) but which single-device actions historically skipped:
 * a user restricted to specific device groups ({@code allDevicesAvailable = false}) may only act on
 * a device that belongs to at least one of their assigned groups ("buckets").</p>
 *
 * <p>Super-admins and unrestricted users ({@code allDevicesAvailable = true}, e.g. the org admin)
 * are always allowed — the check only narrows access for restricted sub-admins.</p>
 */
public final class DeviceGroupAccess {

    private DeviceGroupAccess() {
    }

    /**
     * <p>Checks whether the given user may act on the given device under the bucket model.</p>
     *
     * @param user   the acting user (must carry its assigned groups; the session user loaded by
     *               {@code UserMapper.userDataSelect} does).
     * @param device the target device (must carry its groups; {@code deviceWithGroupsSelect} does).
     * @return {@code true} if access is allowed; {@code false} if the user is restricted and the
     *         device is not in any of the user's assigned buckets.
     */
    public static boolean isAllowed(User user, Device device) {
        if (user == null || device == null) {
            return false;
        }
        // Super-admin and any user with the "all devices" flag bypass bucket scoping.
        if (user.isSuperAdmin() || user.isAllDevicesAvailable()) {
            return true;
        }

        final List<LookupItem> userGroups = user.getGroups();
        if (userGroups == null || userGroups.isEmpty()) {
            // Restricted user with no assigned buckets can touch nothing.
            return false;
        }
        final Set<Integer> allowedGroupIds = new HashSet<>();
        for (LookupItem g : userGroups) {
            // getId() is a primitive int; a 0 id is a phantom from an empty LEFT JOIN, not a real group.
            if (g != null && g.getId() > 0) {
                allowedGroupIds.add(g.getId());
            }
        }
        if (allowedGroupIds.isEmpty()) {
            return false;
        }

        final List<LookupItem> deviceGroups = device.getGroups();
        if (deviceGroups == null || deviceGroups.isEmpty()) {
            // Device is in no bucket, so it is in none of the user's buckets.
            return false;
        }
        for (LookupItem g : deviceGroups) {
            if (g != null && g.getId() > 0 && allowedGroupIds.contains(g.getId())) {
                return true;
            }
        }
        return false;
    }

    /**
     * <p>Checks whether the given user may <em>manage</em> the given device group ("department") —
     * its content filter, its group policy, etc. A super-admin / all-devices user may manage any
     * group; a restricted sub-admin may manage only a group it is assigned to.</p>
     *
     * <p>This is the group-level analogue of {@link #isAllowed(User, Device)}: the department hub
     * grants a sub-admin edit rights on exactly their own department(s), nothing else.</p>
     *
     * @param user    the acting user (must carry its assigned groups).
     * @param groupId the target group / department id.
     * @return {@code true} if the user may manage that group; {@code false} otherwise.
     */
    public static boolean mayManageGroup(User user, Integer groupId) {
        if (user == null || groupId == null || groupId <= 0) {
            return false;
        }
        if (user.isSuperAdmin() || user.isAllDevicesAvailable()) {
            return true;
        }
        final List<LookupItem> userGroups = user.getGroups();
        if (userGroups == null) {
            return false;
        }
        for (LookupItem g : userGroups) {
            if (g != null && g.getId() == groupId) {
                return true;
            }
        }
        return false;
    }
}
