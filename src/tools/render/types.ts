import type { GraydientDiffusionRequestParameters } from "@/tools/models/types.js"
import z from "zod"

export enum ApprovalStatus {
  PENDING_APPROVAL = "PENDING_APPROVAL",
  APPROVED = "APPROVED",
  REJECTED = "REJECTED",
  EXPIRED = "EXPIRED",
  FAILED_TO_CREATE_JOB = "FAILED_TO_CREATE_JOB",
}

export enum ApprovalDeliveryStatus {
  DELIVERED = "DELIVERED",
  PARTIALLY_DELIVERED = "PARTIALLY_DELIVERED",
}

export enum ApprovalDeliveryChannel {
  WS_DIRECT_CLIENT = "WS_DIRECT_CLIENT",
  DISCORD_DM = "DISCORD_DM",
  NONE = "NONE",
}

export enum ApprovalDeliveryFailureReason {
  NO_LINKED_DISCORD_ACCOUNT_OR_DIRECT_CLIENT_SESSION = "NO_LINKED_DISCORD_ACCOUNT_OR_DIRECT_CLIENT_SESSION",
  DISCORD_SEND_FAILED = "DISCORD_SEND_FAILED",
}

export interface McpRenderRequestResponse {
  request_id: string
  approval_status: ApprovalStatus
  approval_delivery_status: ApprovalDeliveryStatus
  approval_delivery_channel?: ApprovalDeliveryChannel
  approval_delivery_failure_reason?: ApprovalDeliveryFailureReason
  expires_at: string
}

export interface ApprovalDeliveryInfo {
  approval_delivery_status: ApprovalDeliveryStatus
  approval_delivery_channel?: ApprovalDeliveryChannel
  approval_delivery_failure_reason?: ApprovalDeliveryFailureReason
}

export interface RenderApprovalResult {
  approvalRequest: ApprovalRequest
  request_id: string
  deliveryInfo?: ApprovalDeliveryInfo
}

export interface ApprovalRequest {
  id: string
  user_id: number
  status: ApprovalStatus
  job_id?: string
  raw_parameters_json: GraydientDiffusionRequestParameters
  created_at: string
  expires_at: string
}

/**
 * A Job represents a *request* from the user. The data will always hold what the user originally requested.
 */
 export interface Job {
   id: string
   user_id: number
   provider: string
   id_on_provider: string
   parameters: string
   parameters_parsed?: Record<string, any>
   status: JobStatus
   category_id?: number | null
   is_sensitive: boolean
   sensitivity_source: string
   created_at: string
   updated_at: string
}

/**
 * A Render represents a completed "thing" from a Job. Jobs may result in multiple Renders.
 */
export interface Render {
   id: string
   job_id: string
   id_on_provider: string
   render_type: RenderType
   render_uri: string
   storage_type: string
   // Note: The API returns the metadata as a JSON string, so we need to parse it
   metadata: string
   // When passing Render objects around, it is convenient to parse the metadata by whomever constructs the objects.
   // Then all downstream callers can skip the parsing dance.
   metadata_parsed?: Record<string, any>
   is_sensitive: boolean
   category_id?: number | null
   created_at: string
   updated_at: string
}

export enum RenderType {
    IMAGE = 'IMAGE',
    VIDEO = 'VIDEO',
    AUDIO = 'AUDIO',
}

export enum JobStatus {
    PENDING = 'PENDING',
    QUEUED = 'QUEUED',
    RUNNING = 'RUNNING',
    FINISHED = 'FINISHED',
    FAILED = 'FAILED',
}

// The below fields are all intentionally nullable, they all have occasions where they might be null/omitted.
export const GraydientCrystalBallDataSchema = z.object({
  est_secs: z.number().nullish(),
  fail_prob: z.number().nullish(),
  limit_secs: z.number().nullish(),
  max_limit_secs: z.number().nullish(),
  outcome: z.string().nullish(),
  reason: z.string().nullish(),
  workflow: z.string().nullish(),
  would_halt: z.union([z.boolean(), z.string()]).nullish()
})

export type GraydientCrystallBallData = z.infer<typeof GraydientCrystalBallDataSchema>