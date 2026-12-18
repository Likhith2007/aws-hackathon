package com.mdmesh.core.exception

import com.mdmesh.core.net.MdmApi
import com.mdmesh.core.store.DeviceIdentity
import com.mdmesh.proto.ExceptionDto
import com.mdmesh.proto.ExceptionRequestBody
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Device-side gateway for the on-device "ask my admin for an exception" flow. Wraps the two
 * public endpoints (create + list-own), authenticating with the same `Bearer <deviceSecret>` the
 * check-in loop uses. Returns [Result] so the UI can show a friendly message on failure.
 */
@Singleton
class ExceptionRepository @Inject constructor(
    private val api: MdmApi,
    private val identity: DeviceIdentity,
) {
    /** Raise a request for this device. [type] = internet | apps | contentFilter. */
    suspend fun create(type: String, reason: String, startAt: Long, endAt: Long): Result<ExceptionDto> =
        runCatching {
            val id = identity.current() ?: error("not-enrolled")
            val auth = "Bearer ${identity.secret().orEmpty()}"
            val env = api.createException(auth, ExceptionRequestBody(id, type, reason, startAt, endAt))
            if (!env.isOk) error(env.message ?: "error.exception.invalid")
            env.data ?: error("error.exception.invalid")
        }

    /** This device's own requests, newest first, with approval status. */
    suspend fun myRequests(): Result<List<ExceptionDto>> =
        runCatching {
            val id = identity.current() ?: error("not-enrolled")
            val auth = "Bearer ${identity.secret().orEmpty()}"
            val env = api.myExceptions(auth, id)
            if (!env.isOk) error(env.message ?: "error")
            env.data ?: emptyList()
        }
}
