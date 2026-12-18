package com.mdmesh.core.net

import com.mdmesh.proto.AgentCheckInRequest
import com.mdmesh.proto.AgentCheckInResponse
import com.mdmesh.proto.AgentEnrollRequest
import com.mdmesh.proto.AgentEnrollResponse
import com.mdmesh.proto.ExceptionDto
import com.mdmesh.proto.ExceptionRequestBody
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.Query

/**
 * Retrofit contract for the device <-> server agent v1 protocol.
 * Paths and shapes mirror `proto/endpoints.md`.
 *
 * Both calls return the server's `{status,message,data}` envelope. The sync loop is
 * the source of truth; push (MQTT/long-poll) is only an optimisation that triggers an
 * early check-in.
 */
interface MdmApi {

    /** Token-gated enrollment. Returns the server-issued opaque device id. */
    @POST("rest/public/agent/v1/enroll")
    suspend fun enroll(@Body request: AgentEnrollRequest): ResponseEnvelope<AgentEnrollResponse>

    /**
     * Advertise capabilities + ack prior commands; receive the next gated batch.
     * [authorization] is `Bearer <deviceSecret>` (the per-device secret from enrollment).
     */
    @POST("rest/public/agent/v1/checkin")
    suspend fun checkIn(
        @Header("Authorization") authorization: String,
        @Body request: AgentCheckInRequest,
    ): ResponseEnvelope<AgentCheckInResponse>

    /**
     * Raise a time-boxed policy-exception request for THIS device (device-user initiated).
     * [authorization] is `Bearer <deviceSecret>`, same as check-in.
     */
    @POST("rest/public/agent/v1/exceptions")
    suspend fun createException(
        @Header("Authorization") authorization: String,
        @Body request: ExceptionRequestBody,
    ): ResponseEnvelope<ExceptionDto>

    /** List this device's own exception requests and their approval status. */
    @GET("rest/public/agent/v1/exceptions")
    suspend fun myExceptions(
        @Header("Authorization") authorization: String,
        @Query("deviceId") deviceId: String,
    ): ResponseEnvelope<List<ExceptionDto>>
}
