package com.mdmesh.proto

import kotlinx.serialization.Serializable

/**
 * On-device policy-exception request/response bodies for `/rest/public/agent/v1/exceptions`.
 *
 * The device user raises a time-boxed request ([ExceptionRequestBody]) for its OWN device; an admin
 * approves it in the console; while approved + inside its window the server reverses the policy.
 * [ExceptionDto] mirrors the server's `exceptionRequest` row (only the fields the device shows —
 * [ProtocolJson] ignores the rest).
 */

/** POST body — the device asks its admin for a relaxation. [type] = internet | apps | contentFilter. */
@Serializable
data class ExceptionRequestBody(
    val deviceId: String,
    val type: String,
    val reason: String,
    val startAt: Long,
    val endAt: Long,
)

/** One of the device's own requests, with its current approval status. */
@Serializable
data class ExceptionDto(
    val id: Int? = null,
    val exceptionType: String? = null,
    val reason: String? = null,
    val startAt: Long? = null,
    val endAt: Long? = null,
    val status: String? = null,
    val resolvedBy: String? = null,
    val decisionNote: String? = null,
    val createdAt: Long? = null,
)
