/*
 * Headwind MDM: Open Source Android MDM Software
 * Licensed under the Apache License, Version 2.0.
 */

package com.hmdm.rest.resource;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.hmdm.persistence.ScheduledLockdownPolicyDAO;
import com.hmdm.persistence.domain.ScheduledLockdownPolicy;
import com.hmdm.rest.json.Response;
import com.hmdm.security.DeviceGroupAccess;
import com.hmdm.security.SecurityContext;
import com.hmdm.task.ScheduledLockdownScheduler;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import javax.inject.Inject;
import javax.inject.Singleton;
import javax.ws.rs.Consumes;
import javax.ws.rs.DELETE;
import javax.ws.rs.GET;
import javax.ws.rs.PUT;
import javax.ws.rs.Path;
import javax.ws.rs.PathParam;
import javax.ws.rs.Produces;
import javax.ws.rs.core.MediaType;

/**
 * <p>Admin API for the bucket-attached scheduled connectivity lockdown. Manageable by a super/org-admin
 * ("settings") or by a sub-admin who owns the department (scoped via {@link DeviceGroupAccess}). Writes
 * go through {@link ScheduledLockdownScheduler} so the schedule's current state is pushed to the
 * bucket's devices immediately; the scheduler's per-minute tick then handles the window boundaries.</p>
 */
@Api(tags = {"Scheduled Lockdown"})
@Singleton
@Path("/private/scheduledLockdown")
public class ScheduledLockdownResource {

    private static final Logger log = LoggerFactory.getLogger(ScheduledLockdownResource.class);

    private final ScheduledLockdownPolicyDAO policyDAO;
    private final ScheduledLockdownScheduler scheduler;

    @Inject
    public ScheduledLockdownResource(ScheduledLockdownPolicyDAO policyDAO, ScheduledLockdownScheduler scheduler) {
        this.policyDAO = policyDAO;
        this.scheduler = scheduler;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class ScheduledLockdownRequest {
        public Integer groupId;
        public Boolean enabled;
        public String startTime;
        public String endTime;
        public Boolean blockInternet;
        public Boolean blockBluetooth;
        public Boolean blockUsb;
    }

    private boolean mayManage(Integer groupId) {
        if (SecurityContext.get().hasPermission("settings")) {
            return true;
        }
        return SecurityContext.get().getCurrentUser()
                .map(u -> DeviceGroupAccess.mayManageGroup(u, groupId))
                .orElse(false);
    }

    // =================================================================================================================
    @ApiOperation(value = "List scheduled-lockdown policies")
    @GET
    @Produces(MediaType.APPLICATION_JSON)
    public Response list() {
        return Response.OK(policyDAO.listAll());
    }

    // =================================================================================================================
    @ApiOperation(value = "Assign / update a department's scheduled lockdown")
    @PUT
    @Consumes(MediaType.APPLICATION_JSON)
    @Produces(MediaType.APPLICATION_JSON)
    public Response save(ScheduledLockdownRequest req) {
        if (req == null || req.groupId == null) {
            return Response.ERROR("error.scheduled.lockdown.group.required");
        }
        if (!mayManage(req.groupId)) {
            return Response.PERMISSION_DENIED();
        }
        ScheduledLockdownPolicy policy = new ScheduledLockdownPolicy();
        policy.setGroupId(req.groupId);
        policy.setEnabled(req.enabled == null || req.enabled);
        policy.setStartTime(req.startTime);
        policy.setEndTime(req.endTime);
        policy.setBlockInternet(req.blockInternet != null && req.blockInternet);
        policy.setBlockBluetooth(req.blockBluetooth != null && req.blockBluetooth);
        policy.setBlockUsb(req.blockUsb != null && req.blockUsb);
        policy.setUpdatedAt(System.currentTimeMillis());
        try {
            policyDAO.upsert(policy);
            scheduler.reconcileNow(req.groupId);
            return Response.OK(policyDAO.findByGroupId(req.groupId));
        } catch (Exception e) {
            log.error("Failed to save scheduled-lockdown policy for group {}", req.groupId, e);
            return Response.ERROR("error.scheduled.lockdown.save");
        }
    }

    // =================================================================================================================
    @ApiOperation(value = "Remove a department's scheduled lockdown", notes = "Pushes the restore state, then deletes.")
    @DELETE
    @Path("/{groupId}")
    @Produces(MediaType.APPLICATION_JSON)
    public Response remove(@PathParam("groupId") Integer groupId) {
        if (!mayManage(groupId)) {
            return Response.PERMISSION_DENIED();
        }
        try {
            scheduler.clearAndRemove(groupId);
            return Response.OK();
        } catch (Exception e) {
            log.error("Failed to remove scheduled-lockdown policy for group {}", groupId, e);
            return Response.ERROR("error.scheduled.lockdown.remove");
        }
    }
}
