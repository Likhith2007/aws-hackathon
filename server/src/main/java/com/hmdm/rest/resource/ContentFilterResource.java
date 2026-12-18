/*
 * Headwind MDM: Open Source Android MDM Software
 * Licensed under the Apache License, Version 2.0.
 */

package com.hmdm.rest.resource;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.hmdm.persistence.ContentFilterPolicyDAO;
import com.hmdm.persistence.domain.ContentFilterPolicy;
import com.hmdm.rest.json.Response;
import com.hmdm.security.DeviceGroupAccess;
import com.hmdm.security.SecurityContext;
import com.hmdm.task.ContentFilterAsserter;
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
import java.util.List;

/**
 * <p>Admin API for the bucket-attached "Adult Content Filter" policy (Cloudflare for Families /
 * AdGuard DNS). Super/org-admin only ("settings"). Writes go through {@link ContentFilterAsserter}
 * so the command set is pushed to the bucket's devices immediately on assign/update/remove; the
 * asserter's periodic re-assert then catches new devices and devices returning online.</p>
 */
@Api(tags = {"Content Filter"})
@Singleton
@Path("/private/contentFilter")
public class ContentFilterResource {

    private static final Logger log = LoggerFactory.getLogger(ContentFilterResource.class);
    private static final ObjectMapper MAPPER = new ObjectMapper();
    // Default resolver = your self-hosted AdGuard Home (HaGeZi NSFW + proxy-bypass + Pro over DoT).
    // Swappable per policy; change here to point the fleet at a different resolver.
    private static final String DEFAULT_DNS_HOST = "4.213.1.98.nip.io";

    private final ContentFilterPolicyDAO policyDAO;
    private final ContentFilterAsserter asserter;

    @Inject
    public ContentFilterResource(ContentFilterPolicyDAO policyDAO, ContentFilterAsserter asserter) {
        this.policyDAO = policyDAO;
        this.asserter = asserter;
    }

    /** Request body for assign/update. blockedPackages is a list (null/empty → asserter defaults). */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class ContentFilterRequest {
        public Integer groupId;
        public Boolean enabled;
        public String dnsHost;
        public String dnsMode;
        public Boolean chromeDohOff;
        public List<String> blockedPackages;
        public Boolean blockDebugging;
    }

    // =================================================================================================================
    @ApiOperation(value = "List content-filter policies", notes = "All department content-filter policies.")
    @GET
    @Produces(MediaType.APPLICATION_JSON)
    public Response list() {
        // Readable by any authenticated admin (super-admin or sub-admin); the console filters to the
        // relevant department. Low-sensitivity (resolver host + flags), single-customer deployment.
        return Response.OK(policyDAO.listAll());
    }

    /** May the current user manage (assign/update/remove) the filter on this department (group)? */
    private boolean mayManage(Integer groupId) {
        if (SecurityContext.get().hasPermission("settings")) {
            return true;
        }
        return SecurityContext.get().getCurrentUser()
                .map(u -> DeviceGroupAccess.mayManageGroup(u, groupId))
                .orElse(false);
    }

    // =================================================================================================================
    @ApiOperation(value = "Assign / update a bucket content-filter policy")
    @PUT
    @Consumes(MediaType.APPLICATION_JSON)
    @Produces(MediaType.APPLICATION_JSON)
    public Response save(ContentFilterRequest req) {
        if (req == null || req.groupId == null) {
            return Response.ERROR("error.content.filter.group.required");
        }
        if (!mayManage(req.groupId)) {
            return Response.PERMISSION_DENIED();
        }
        ContentFilterPolicy policy = new ContentFilterPolicy();
        policy.setGroupId(req.groupId);
        policy.setEnabled(req.enabled == null || req.enabled);
        policy.setDnsHost((req.dnsHost == null || req.dnsHost.trim().isEmpty())
                ? DEFAULT_DNS_HOST : req.dnsHost.trim());
        policy.setDnsMode((req.dnsMode == null || req.dnsMode.trim().isEmpty()) ? "specified" : req.dnsMode.trim());
        policy.setChromeDohOff(req.chromeDohOff == null || req.chromeDohOff);
        policy.setBlockDebugging(req.blockDebugging != null && req.blockDebugging);
        policy.setBlockedPackages(writeList(req.blockedPackages));
        policy.setUpdatedAt(System.currentTimeMillis());

        try {
            policyDAO.upsert(policy);
            asserter.assertForGroup(req.groupId); // push immediately
            return Response.OK(policy);
        } catch (Exception e) {
            log.error("Failed to save content-filter policy for group {}", req.groupId, e);
            return Response.ERROR("error.content.filter.save");
        }
    }

    // =================================================================================================================
    @ApiOperation(value = "Remove a bucket content-filter policy", notes = "Pushes the off-set, then deletes.")
    @DELETE
    @Path("/{groupId}")
    @Produces(MediaType.APPLICATION_JSON)
    public Response remove(@PathParam("groupId") Integer groupId) {
        if (!mayManage(groupId)) {
            return Response.PERMISSION_DENIED();
        }
        try {
            asserter.clearAndRemove(groupId);
            return Response.OK();
        } catch (Exception e) {
            log.error("Failed to remove content-filter policy for group {}", groupId, e);
            return Response.ERROR("error.content.filter.remove");
        }
    }

    private static String writeList(List<String> list) {
        if (list == null || list.isEmpty()) {
            return null;
        }
        try {
            return MAPPER.writeValueAsString(list);
        } catch (Exception e) {
            return null;
        }
    }
}
