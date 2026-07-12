import type { ApprovalRequest, Job, Render } from "@/tools/render/types.js"

export interface NavigatorEventEnvelope {
  classType: string
}

export interface RenderApprovalRequestSuccessEvent extends NavigatorEventEnvelope {
  classType: "render-approval-request-success"
  approval_request: ApprovalRequest
}

export interface RenderApprovalRequestRejectedEvent extends NavigatorEventEnvelope {
  classType: "render-approval-request-rejected"
  approval_request: ApprovalRequest
}

export interface JobQueuedEvent extends NavigatorEventEnvelope {
  // Navigator has sent the job to Graydient and it is in their queue.
  classType: "task-queued"
  task_id: string
}

export interface JobStartedEvent extends NavigatorEventEnvelope {
  // Graydient acknowledged the job and is starting to process it.
  classType: "task-started"
  task_id: string
}

export interface JobCompletedEvent extends NavigatorEventEnvelope {
  // Graydient has finished the job, and Navigator has finished processing the results.
  classType: "task-completed"
  task_id: string
  job: Job
  renders: Render[]
}

export interface JobFailedEvent extends NavigatorEventEnvelope {
  classType: "task-failed"
  task_id: string
  error?: string
  job: Job
  raw_error?: string
  // Navigator will only send request data to Admin users. All other users will see this field as a null/undefined value.
  request_data?: string
}

export interface NavigatorEventMap {
  "render-approval-request-success": RenderApprovalRequestSuccessEvent
  "render-approval-request-rejected": RenderApprovalRequestRejectedEvent
  "task-queued": JobQueuedEvent
  "task-started": JobStartedEvent
  "task-completed": JobCompletedEvent
  "task-failed": JobFailedEvent
}
