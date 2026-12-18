/*
 * Headwind MDM: Open Source Android MDM Software
 * Licensed under the Apache License, Version 2.0.
 */

package com.hmdm.rest.resource;

import com.hmdm.persistence.ExceptionRequestDAO;
import com.hmdm.persistence.GroupDAO;
import com.hmdm.persistence.UnsecureDAO;
import com.hmdm.persistence.domain.Device;
import com.hmdm.persistence.domain.ExceptionRequest;
import com.hmdm.persistence.domain.Group;
import com.hmdm.persistence.domain.User;
import com.hmdm.rest.json.ExceptionCreateRequest;
import com.hmdm.rest.json.ExceptionDecisionRequest;
import com.hmdm.rest.json.Response;
import com.hmdm.security.DeviceGroupAccess;
import com.hmdm.security.SecurityContext;
import com.hmdm.task.ExceptionScheduler;
import io.swagger.annotations.Api;
import io.swagger.annotations.ApiOperation;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import javax.inject.Inject;
import javax.inject.Singleton;
import javax.ws.rs.Consumes;
import javax.ws.rs.GET;
import javax.ws.rs.POST;
import javax.ws.rs.Path;
import javax.ws.rs.PathParam;
import javax.ws.rs.Produces;
import javax.ws.rs.QueryParam;
import javax.ws.rs.core.MediaType;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * <p>Request → approve/reject → cancel lifecycle for time-boxed {@link ExceptionRequest}s (the
 * "Exceptions" console tab). A sub-admin raises a request scoped to a department they manage or a
 * device they can access; a super-admin / settings user approves it, at which point
 * {@link ExceptionScheduler} applies the reversing policy for the window and restores it after.</p>
 */
@Singleton
@Path("/private/agent/v1/exceptions")
@Api(tags = {"Policy exceptions"})
public class AgentExceptionResource {

    private static final Logger logger = LoggerFactory.getLogger(AgentExceptionResource.class);

    private static final List<String> SCOPES = Arrays.asList(
            ExceptionRequest.SCOPE_DEPARTMENT, ExceptionRequest.SCOPE_DEVICE);
    private static final List<String> TYPES = Arrays.asList(
            ExceptionRequest.TYPE_INTERNET, ExceptionRequest.TYPE_APPS, ExceptionRequest.TYPE_CONTENT_FILTER);

    private ExceptionRequestDAO exceptionDAO;
    private GroupDAO groupDAO;
    private UnsecureDAO unsecureDAO;
    private ExceptionScheduler scheduler;

    /** Required by Swagger. */
    public AgentExceptionResource() {
    }

    @Inject
    public AgentExceptionResource(ExceptionRequestDAO exceptionDAO, GroupDAO groupDAO,
                                  UnsecureDAO unsecureDAO, ExceptionScheduler scheduler) {
        this.exceptionDAO = exceptionDAO;
        this.groupDAO = groupDAO;
        this.unsecureDAO = unsecureDAO;
        this.scheduler = scheduler;
    }

    private boolean isAdmin() {
        return SecurityContext.get().hasPermission("settings");
    }

    private String currentLogin() {
        return SecurityContext.get().getCurrentUserName();
    }

    // =================================================================================================================
    @ApiOperation(value = "List exceptions", notes = "Policy exceptions visible to the current user, newest first.")
    @GET
    @Produces(MediaType.APPLICATION_JSON)
    public Response list(@QueryParam("status") String status) {
        Optional<Integer> customerId = SecurityContext.get().getCurrentCustomerId();
        if (!customerId.isPresent()) {
            return Response.PERMISSION_DENIED();
        }
        Optional<User> user = SecurityContext.get().getCurrentUser();
        boolean admin = isAdmin();
        List<Map<String, Object>> out = new ArrayList<>();
        for (ExceptionRequest row : exceptionDAO.listForCustomer(customerId.get(), 1000)) {
            if (status != null && !status.trim().isEmpty() && !status.equals(row.getStatus())) {
                continue;
            }
            if (!admin && !canAccess(user.orElse(null), row)) {
                continue;
            }
            out.add(toJson(row));
        }
        return Response.OK(out);
    }

    // =================================================================================================================
    @ApiOperation(value = "Create an exception request", notes = "Raises a pending request for a department or device.")
    @POST
    @Consumes(MediaType.APPLICATION_JSON)
    @Produces(MediaType.APPLICATION_JSON)
    public Response create(ExceptionCreateRequest body) {
        Optional<Integer> customerId = SecurityContext.get().getCurrentCustomerId();
        if (!customerId.isPresent()) {
            return Response.PERMISSION_DENIED();
        }
        if (body == null) {
            return Response.ERROR("error.exception.invalid");
        }
        String scope = body.getScope();
        String type = body.getType();
        String targetId = body.getTargetId();
        String reason = body.getReason();
        Long startAt = body.getStartAt();
        Long endAt = body.getEndAt();

        if (scope == null || !SCOPES.contains(scope) || type == null || !TYPES.contains(type)) {
            return Response.ERROR("error.exception.invalid");
        }
        if (targetId == null || targetId.trim().isEmpty()) {
            return Response.ERROR("error.exception.target");
        }
        if (reason == null || reason.trim().isEmpty()) {
            return Response.ERROR("error.exception.reason");
        }
        long now = System.currentTimeMillis();
        if (startAt == null || endAt == null || endAt <= startAt || endAt <= now) {
            return Response.ERROR("error.exception.window");
        }

        ExceptionRequest row = new ExceptionRequest();
        row.setCustomerId(customerId.get());
        row.setScope(scope);
        row.setExceptionType(type);
        row.setReason(reason.trim());
        row.setStartAt(startAt);
        row.setEndAt(endAt);
        row.setStatus(ExceptionRequest.STATUS_PENDING);
        row.setRequestedBy(currentLogin());
        row.setRequestedAt(now);
        row.setActiveApplied(false);
        row.setCreatedAt(now);

        User user = SecurityContext.get().getCurrentUser().orElse(null);
        if (ExceptionRequest.SCOPE_DEPARTMENT.equals(scope)) {
            Integer groupId;
            try {
                groupId = Integer.valueOf(targetId.trim());
            } catch (NumberFormatException e) {
                return Response.ERROR("error.exception.target");
            }
            Group group = safeGroup(groupId);
            if (group == null || group.getCustomerId() != customerId.get()) {
                return Response.ERROR("error.exception.target");
            }
            if (!isAdmin() && !DeviceGroupAccess.mayManageGroup(user, groupId)) {
                return Response.PERMISSION_DENIED();
            }
            row.setGroupId(groupId);
        } else {
            Device device = unsecureDAO.getDeviceByNumber(targetId.trim());
            if (device == null || device.getCustomerId() != customerId.get()) {
                return Response.ERROR("error.exception.target");
            }
            if (!isAdmin() && !DeviceGroupAccess.isAllowed(user, device)) {
                return Response.PERMISSION_DENIED();
            }
            row.setDeviceNumber(device.getNumber());
        }

        exceptionDAO.insert(row);
        logger.info("Exception {} requested by {} ({} {} {})", row.getId(), row.getRequestedBy(),
                type, scope, targetId);
        return Response.OK(toJson(row));
    }

    // =================================================================================================================
    @ApiOperation(value = "Approve an exception", notes = "Super-admin / settings only. Applies during its window.")
    @POST
    @Path("/{id}/approve")
    @Consumes(MediaType.APPLICATION_JSON)
    @Produces(MediaType.APPLICATION_JSON)
    public Response approve(@PathParam("id") Integer id, ExceptionDecisionRequest body) {
        return resolve(id, true, body);
    }

    // =================================================================================================================
    @ApiOperation(value = "Reject an exception", notes = "Super-admin / settings only.")
    @POST
    @Path("/{id}/reject")
    @Consumes(MediaType.APPLICATION_JSON)
    @Produces(MediaType.APPLICATION_JSON)
    public Response reject(@PathParam("id") Integer id, ExceptionDecisionRequest body) {
        return resolve(id, false, body);
    }

    private Response resolve(Integer id, boolean approve, ExceptionDecisionRequest body) {
        Optional<Integer> customerId = SecurityContext.get().getCurrentCustomerId();
        if (!customerId.isPresent()) {
            return Response.PERMISSION_DENIED();
        }
        if (!isAdmin()) {
            return Response.PERMISSION_DENIED();
        }
        ExceptionRequest row = exceptionDAO.findById(id);
        if (row == null || !customerId.get().equals(row.getCustomerId())) {
            return Response.ERROR("error.exception.notfound");
        }
        if (!ExceptionRequest.STATUS_PENDING.equals(row.getStatus())) {
            return Response.ERROR("error.exception.resolved");
        }
        String note = body == null ? null : body.getNote();
        boolean ok = exceptionDAO.resolvePending(id,
                approve ? ExceptionRequest.STATUS_APPROVED : ExceptionRequest.STATUS_REJECTED,
                currentLogin(), System.currentTimeMillis(), note);
        if (!ok) {
            return Response.ERROR("error.exception.raced");
        }
        if (approve) {
            scheduler.reconcileNow(id); // apply now if the window is already open
        }
        logger.info("Exception {} {} by {}", id, approve ? "approved" : "rejected", currentLogin());
        return Response.OK(toJson(exceptionDAO.findById(id)));
    }

    // =================================================================================================================
    @ApiOperation(value = "Cancel / end an exception", notes = "The requester or an admin; restores policy if active.")
    @POST
    @Path("/{id}/cancel")
    @Produces(MediaType.APPLICATION_JSON)
    public Response cancel(@PathParam("id") Integer id) {
        Optional<Integer> customerId = SecurityContext.get().getCurrentCustomerId();
        if (!customerId.isPresent()) {
            return Response.PERMISSION_DENIED();
        }
        ExceptionRequest row = exceptionDAO.findById(id);
        if (row == null || !customerId.get().equals(row.getCustomerId())) {
            return Response.ERROR("error.exception.notfound");
        }
        boolean mine = row.getRequestedBy() != null && row.getRequestedBy().equals(currentLogin());
        if (!isAdmin() && !mine) {
            return Response.PERMISSION_DENIED();
        }
        // Lift an in-effect exception before closing it, so the normal policy is restored right away.
        if (ExceptionRequest.STATUS_APPROVED.equals(row.getStatus()) && row.isActiveApplied()) {
            scheduler.revertNow(id);
        }
        boolean ok = exceptionDAO.cancel(id, currentLogin(), System.currentTimeMillis());
        if (!ok) {
            return Response.ERROR("error.exception.resolved");
        }
        logger.info("Exception {} cancelled by {}", id, currentLogin());
        return Response.OK(toJson(exceptionDAO.findById(id)));
    }

    // --- helpers ---

    private boolean canAccess(User user, ExceptionRequest row) {
        if (user == null) {
            return false;
        }
        if (ExceptionRequest.SCOPE_DEPARTMENT.equals(row.getScope())) {
            return DeviceGroupAccess.mayManageGroup(user, row.getGroupId());
        }
        Device device = unsecureDAO.getDeviceByNumber(row.getDeviceNumber());
        return device != null && DeviceGroupAccess.isAllowed(user, device);
    }

    private Group safeGroup(Integer groupId) {
        try {
            return groupDAO.getGroupById(groupId);
        } catch (Exception e) {
            return null;
        }
    }

    private String targetName(ExceptionRequest row) {
        if (ExceptionRequest.SCOPE_DEPARTMENT.equals(row.getScope())) {
            Group g = safeGroup(row.getGroupId());
            return g != null ? g.getName() : ("Department " + row.getGroupId());
        }
        Device d = unsecureDAO.getDeviceByNumber(row.getDeviceNumber());
        if (d != null && d.getDescription() != null && !d.getDescription().trim().isEmpty()) {
            return d.getDescription();
        }
        return row.getDeviceNumber();
    }

    private Map<String, Object> toJson(ExceptionRequest row) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", row.getId());
        m.put("scope", row.getScope());
        m.put("targetId", ExceptionRequest.SCOPE_DEPARTMENT.equals(row.getScope())
                ? String.valueOf(row.getGroupId()) : row.getDeviceNumber());
        m.put("targetName", targetName(row));
        m.put("type", row.getExceptionType());
        m.put("reason", row.getReason());
        m.put("startAt", row.getStartAt());
        m.put("endAt", row.getEndAt());
        m.put("status", row.getStatus());
        m.put("requestedBy", row.getRequestedBy());
        m.put("requestedAt", row.getRequestedAt());
        m.put("resolvedBy", row.getResolvedBy());
        m.put("resolvedAt", row.getResolvedAt());
        m.put("decisionNote", row.getDecisionNote());
        m.put("createdAt", row.getCreatedAt());
        return m;
    }
}
