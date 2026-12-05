import { navigatorApiFetch } from "@/api.js"
import { getModels } from "@/cache/models.js"
import type { McpServer } from "@/mcp.js"
import type { JobCompletedEvent, JobFailedEvent } from "@/navigatorEvents.js"
import { navigatorUpdates } from "@/navigatorUpdates.js"
import { isWorkflow, type GraydientDiffusionRequestParameters } from "@/tools/models/types.js"
import { ApprovalDeliveryChannel, ApprovalStatus, GraydientCrystalBallDataSchema, JobStatus, type ApprovalDeliveryInfo, type ApprovalRequest, type Job, type McpRenderRequestResponse, type Render, type RenderApprovalResult } from "@/tools/render/types.js"
import { debug, findRenderer, getWorkflowLoraFamilies } from "@/utils.js"
import type { CallToolResult, ResourceLink } from "@modelcontextprotocol/sdk/types.js"
import { setTimeout as delay } from "node:timers/promises"
import z from "zod"

interface McpRenderRequest {
  renderer: string
  prompt: string
  negative_prompt?: string | undefined
  width?: number | undefined
  height?: number | undefined
  cfg_scale?: number | undefined
  num_images?: number | undefined
  init_image_url?: string | undefined
  init_video_url?: string | undefined
  init_audio_url?: string | undefined
  is_sensitive?: boolean | undefined
  category_id?: number | undefined
  workflow_parameters?: Record<string, string | number | boolean> | undefined
  additional_models?: AdditionalModel[] | undefined
}

interface CompletedRender extends Render {
  flight_time_seconds: number
}

const workflowParameterValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
])

interface AdditionalModel {
  name: string
  strength?: number
}

const APPROVAL_WAIT_MS = 25_000
const JOB_TIMEOUT_MS = 5 * 60 * 1000
const JOB_POLL_INTERVAL_MS = 5_000

const SPYGLASS_APPROVALS_URL = process.env.SPYGLASS_APPROVALS_URL ?? "https://spyglass.bitvector.app/approvals"

const RENDERER_EXPLANATION = `
The renderer to use for the request. This can either be the name of a workflow, or the name of a model that is a checkpoint type.

For checkpoint models (typically Stable Diffusion 1.5/XL based), use the \`search_models\` tool to find the name of the model you want to use. Similarly, for a workflow, use the \`search_workflows\` tool to find the name of the workflow you want to use.

You'll almost always want to use a workflow as they use modern diffusion models, and are even capable of more than just rendering images!
`

const PROMPT_EXPLANATION = `
The prompt to use for the render request. Typically, checkpoint models (SDXL / SD1.5) would use a tag based prompt, because they use CLIP for prompt encoding, which is far more limited.
Whereas workflows almost always work best with a natural language prompt, as they use either T5 text encoders or other transformer-based models.
You should use this distinction to try to form a prompt that is appropriate for the model you are using. Do not just copy the user's original idea, instead "expand" their prompt to include more context and details.
A good natural language prompt, for example, is a medium paragraph that usually consists of:
- A descriptive subject or concept
- A clear and concise description of the background/environment
- For realism photography based prompts, include details about the lighting, camera angle, and other visual elements
- CRITICAL: Never use generic buzzwords like 'photorealistic', 'hyperdetailed', or '4k'. Instead, specify the physical medium (e.g., 'shot on 35mm film, shallow depth of field, natural morning backlight').
`

const RenderRequestSchema = z.object({
        renderer: z.string().describe(RENDERER_EXPLANATION),
        prompt: z.string().describe(PROMPT_EXPLANATION),
        negative_prompt: z.string().describe('The negative prompt to use for the render request. Not as picky / important as the positive prompt, keywords / tags are usually fine here even for natural language models.').optional(),
        width: z.number().describe('The width of the render request.').optional(),
        height: z.number().describe('The height of the render request.').optional(),
        cfg_scale: z.number().describe('The cfg scale of the render request. For workflows, they typically have sane defaults set (workflows call this parameter "guidance", and is the same thing as cfg scale), and you should only override it if the user indicates this, or you have a very specific reason to do so.').optional(),
        num_images: z.number().describe('The number of images to render. Checkpoint based models always support multiple images, however workflows may not support multiple images. In that case, this field will be ignored.').optional(),
        init_image_url: z.string().describe('The URL of the initial image to use for the render request, which is used in workflows that are an Image-to-Something (e.g. Image-to-Image, Image-to-Video) type.').optional(),
        init_video_url: z.string().describe('The URL of the initial video to use for the render request, which is used in workflows that are a Video-to-Something (e.g. Video-to-Video) type.').optional(),
        init_audio_url: z.string().describe('The URL of the initial audio to use for the render request, which is used in workflows that are a Audio-to-Something (e.g. Wav-to-Video) type.').optional(),
        category_id: z.number().describe('The ID of the category to place the resulting renders under. Use the `list_user_categories` tool to discover these.').optional(),
        is_sensitive: z.boolean().describe('Whether the resulting render is likely to be not-safe-for-work (NSFW) or not. This has no effect on MCP/LLM based flows, and is just metadata for other facets in the BitVector ecosystem (such as the Spyglass Gallery).').optional(),
        workflow_parameters: z.record(z.string(), workflowParameterValueSchema)
          .describe('Parameters to pass to a workflow as dynamic key/value pairs. This has no effect on checkpoint models. These are also almost always optional, available parameters can be found via the `get_workflow_metadata` tool. Only set parameter values that differ from the workflow\'s defaults.')
          .optional(),
        additional_models: z.array(z.object({
          name: z.string().describe('The name of the LoRA to use as an additional model for this request.'),
           strength: z.number().min(-10).max(10).optional().default(1).describe('The strength of the LoRA to apply, which can be thought of as the "weight of the effect" this LoRA has. The majority of LoRAs act on a scale of 0.0 to 1.0, but a few rare ones may use a larger scale such as "slider" LoRAs. If not specified, uses a strength of 1.0 by default.')
         }))
           .describe("An array of additional models (typically LoRAs, but can also support embeddings for SD1.5/SDXL based checkpoints if the user specifically mentions wanting these only.) to use for the request. These can be discovered with the `search_models` tool, filtered by type LORA or EMBEDDING. These MUST match the family (or allowed LoRA families in the case of a workflow) of the renderer being used, non-matched families will be ignored.")
           .optional()
      })

export function registerNavigatorRenderRequest(server: McpServer) {
  server.registerTool(
    'submit_render_request',
    {
      title: 'Submit Render Request',
      description: `
      This tool will allow you to submit a render request on behalf of the user to Navigator.
      Note: Creating a Render is specifically intended to be a "human-in-the-loop" operation.
      When you submit a render request, this acts as a **request** that requires approval from the user.
      The user will need to approve the request in either Spyglass (the web app, located at ${SPYGLASS_APPROVALS_URL}) or via Discord (this does require the user to have linked a Discord account).
      If the user actively has Spyglass open, the request will be routed to the Spyglass Approvals page. If the user does *not* have Spyglass open,
      the "Vector" bot on Discord will DM the user to approve the request, which will have an inline button to approve the request.

      This tool will automatically wait for up to twenty five seconds for the user to approve the request. If the user approves the request in this timeframe,
      the tool will provide a Job ID that you can use with the \`wait_for_render\` tool to poll for the render to complete.

      In the case of this approval, **immediately** use the \`wait_for_render\` tool to poll for the results - **don't** ask the user for confirmation on this, assume this is the desired next step unless they explicitly state otherwise in their original request.

      If the user does not approve the request, this tool will return a message advising you to tell the user to approve the request, along with a request ID.
      It will also provide a hint as to where the request may have been sent to. Though, if the hint returns "Discord" then the user can still open Spyglass to approve the request.

      In the case of the timeout, tell the user to let you know when they approve the request, you can then use the \`check_approval_status\` tool to re-check the approval status.

      This tool is rate limited server-side, and will return an error if you exceed the rate limit. The rate limit is generous, but avoid calling this tool numerous times in a single turn.
      Tip: Checkpoint models and a fair amount of workflows support requesting multiple images at a time, you can use this to avoid calling this tool multiple times for a single render request.
      `,
      annotations: {
        openWorldHint: true,
        idempotentHint: false,
        destructiveHint: false,
        readOnlyHint: false
      },
      inputSchema: RenderRequestSchema
    },
    async (input, _) => {
      const request = await mcpRequestToGraydientRequest(input)
      if (request === undefined) return { content: [{ type: "text", text: "Invalid renderer specified" }] }
      try {
        const approvalResult = await sendRenderRequest(request)
        debug(`Raw approval request response`, { approvalResult })

        return mapApprovalStatusToToolResult(approvalResult)

      } catch (error) {
        return {
          content: [{text: `An error occurred while attempting to submit the Render request: ${error}`, type: "text"}]
        }
      }
    }
  )

  server.registerTool(
    'check_approval_status',
    {
      title: 'Check Approval Status',
      description: 'This tool will check the approval status of a render job and return the result.',
      inputSchema: z.object({
        request_id: z.string().describe('The ID of the request to check the approval status for. This should come from the result of a `submit_render_request` tool call, and only if the result of that call indicated the request was still pending.'),
      }),
      annotations: {
        openWorldHint: true,
        idempotentHint: true,
        destructiveHint: false,
        readOnlyHint: true
      },
    },
    async (input, _) => {
      const approvalResponse = await navigatorApiFetch(`/api/mcp/approval-status/${input.request_id}`)
      const approvalRequest = await approvalResponse.json() as ApprovalRequest
      return mapApprovalStatusToToolResult({
        approvalRequest,
        request_id: input.request_id,
      })
    })
  server.registerTool(
    'wait_for_render',
    {
      title: 'Wait for Render Completion',
      description: 'This tool will wait for a render job to complete and return the result. NOTE: If returns a failed result, do not automatically retry it blindly. Instead, if you have an idea of what to try instead, that is fine - but advise the user first to avoid getting in an endless submit->fail->submit-> fail loop.',
      inputSchema: z.object({
        job_id: z.string().describe('The ID of the render job to wait for. This is obtained from the `job_id` field in the response from the `submit_render_request` tool.'),
      }),
      annotations: {
        openWorldHint: true,
        idempotentHint: true,
        destructiveHint: false,
        readOnlyHint: true
      },
    },
    async (input, ctx) => {
      const canSendProgress = Boolean(ctx._meta?.progressToken)

      if (!canSendProgress) {
        // Client harness doesn't support the progress notification protocol. Perform a regular poll/await.
        debug('wait_for_render', 'client does not support progress notifications, performing regular poll/await', { job_id: input.job_id })
        const event = await waitForRender(input.job_id)
        const result = mapRenderResultToToolResult(event)
        if (result) {
          return result
        } else {
          let text = "No result available. Looks like an unexpected error occurred!"
          if (isJobFailedEvent(event) && event.error !== undefined) {
              text += ` Raw error: ${event.raw_error ?? event.error}`
          }
          return {
            content: [
              {
                type: "text",
                text
              },
              {
                type: "text",
                text: "Hint: Do not automatically attempt to resubmit this request. Explain to the user that the request failed, along with any guesses as to why it failed, and then **ask** for permission to resubmit first."
              }
            ],
          }
        }
      }

      const maxFlightTime = 180
      let secondsElapsed = 0
      debug('wait_for_render', 'Client supports progress notifications, using progress loop', { job_id: input.job_id })

      const heartbeat = setInterval(async () => {
        secondsElapsed += 5
        const currentProgress = Math.min(secondsElapsed, maxFlightTime)

        await ctx.sendNotification({
          method: 'notifications/progress',
          params: {
            progress: currentProgress,
            message: `Rendering in progress... ${currentProgress} seconds elapsed.`,
            total: maxFlightTime,
            progressToken: ctx._meta?.progressToken!!
          }
        }).catch(() => { }) // Client might disconnect early, can be ignored.

      }, 5000)

      try {
        const event = await waitForRender(input.job_id)
        // Send one more progress ping - for 100%
        await ctx.sendNotification({
          method: 'notifications/progress',
          params: {
            progress: maxFlightTime,
            message: `Rendering complete!`,
            total: maxFlightTime,
            progressToken: ctx._meta?.progressToken!!
          }
        }).catch(() => { }) // Client might disconnect early, can be ignored.
        const result = mapRenderResultToToolResult(event)
        if (result) {
          return result
        } else {
          let text = "No result available. Looks like an unexpected error occurred!"
          if (isJobFailedEvent(event) && event.error !== undefined) {
              text += ` Raw error: ${event.raw_error ?? event.error}`
          }
          return {
            content: [
              {
                type: "text",
                text,
              },
              {
                type: "text",
                text: "Hint: Do not automatically attempt to resubmit this request. Explain to the user that the request failed, along with any guesses as to why it failed, and then **ask** for permission to resubmit first."
              }
            ],
          }
        }

      } finally {
        // The progress heartbeat has to be killed the millisecond after the job completes, times out, or throws an error, at least according to the spec.
        // Otherwise, clients might disconnect from the server due to a spec violation and could require the user to manually reconnect.
        clearInterval(heartbeat)
      }
    }
  )

  server.registerTool(
    'predict_render_settings_success',
    {
      title: 'Predict Render Settings Success',
      description: "Uses Graydient's Crystal Ball to make a prediction as to whether a given set of render settings is likely to cause a failure, via a failure probability. Note that a low failure probability does not guarantee success, nor does it make any guarantees about render *quality* either. Crystal Ball only works for workflow-based render requests, it will not work for SDXL/SD1.5 checkpoint-based requests.",
      annotations: {
        openWorldHint: true,
        idempotentHint: true,
        destructiveHint: false,
        readOnlyHint: true
      },
      inputSchema: RenderRequestSchema
    },
    async (input, _) => {
      const renderer = await findRenderer(input.renderer)
      if (!isWorkflow(renderer)) {
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              error: `The provided renderer (${input.renderer}) is not a workflow, and is as such not compatible with Crystal Ball.`
            }, null, 2)
          }],
          isError: true
        }
      }
      const request = await mcpRequestToGraydientRequest(input)
      const res = await navigatorApiFetch("/api/diffusion/graydient/predict", {
        method: "POST",
        body: JSON.stringify(request)
      })

      if (!res.ok) {
        let message = "Failed to run Crystal Ball prediction."
        if (res.body) {
          message = `Failed to run Crystal Ball prediction: ${res.body}.`
        }
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              message,
              httpStatusCode: res.status
            }, null, 2)
          }],
          isError: true
        }
      }

      const results = GraydientCrystalBallDataSchema.parse(await res.json())
      return {
        content: [{
          type: "text",
          text: JSON.stringify(results)
        }]
      }
    }
  )
}

function mapRenderResultToToolResult(event: CompletedRender[] | JobFailedEvent | undefined): CallToolResult | undefined {
  if (event !== undefined) {
    // We either caught the failed event, or a render array was returned
    if (isJobFailedEvent(event)) {
      return {
        content: [
          {
            type: "text",
            text: `This job has failed: ${event.raw_error ?? event.error}`,
          },
          {
            type: "text",
            text: "Hint: Do not automatically attempt to resubmit this request. Explain to the user that the request failed, along with any guesses as to why it failed, and then **ask** for permission to resubmit first."
          }
        ],
      }
    } else {
      let wait_time: string | undefined
      if (event[0] !== undefined) {
        wait_time = `This request took about ${event[0].flight_time_seconds} seconds to complete!`
      }
      let resultFeedback = {
        raw_renders: event,
        feedback: `Job completed! There were ${event.length} renders returned.`,
        wait_time,
        suggestion: "Use Markdown syntax to attempt to inline each Render result (example: `![Alt text](https://...)`). If communicating with the user over a messaging platform, some harnesses might have their own specialized file sending/attachment tool which might be worth checking."
      }
      const renderResources: ResourceLink[] = event.map((render) => ({
        type: "resource_link",
        uri: render.render_uri,
        name: `Render ${render.id}`,
        mimeType: approxMimeTypeForUrl(render.render_uri)
      }))
      return {
        content: [{
          type: "text",
          text: JSON.stringify(resultFeedback, null, 2),
        },
        ...renderResources
        ],
      }
    }
  }
}

function mapApprovalStatusToToolResult(approvalResult: RenderApprovalResult): CallToolResult {
  const { approvalRequest, deliveryInfo } = approvalResult
  const approvalStatus = approvalRequest.status
  let message = ""
  let result: { message: string, job_id?: string, request_id?: string, extended_error?: string } = {
    message,
    request_id: approvalResult.request_id,
  }
  if (approvalStatus === ApprovalStatus.PENDING_APPROVAL) {
    if (deliveryInfo?.approval_delivery_channel === ApprovalDeliveryChannel.DISCORD_DM) {
      // Even if Navigator sent the request to Vector / Discord, they can still open Spyglass to approve the request if they prefer.
      message = "Render request is still pending the user's approval. Advise the user to check their Discord for a request approval notification from the Vector bot or open Spyglass to approve the request."
    } else if (deliveryInfo?.approval_delivery_channel === ApprovalDeliveryChannel.WS_DIRECT_CLIENT) {
      message = "Render request is still pending the user's approval. Advise the user to open Spyglass to approve the request."
    } else if (deliveryInfo?.approval_delivery_channel === ApprovalDeliveryChannel.NONE) {
      message = "Render request is still pending the user's approval. Advise the user to open Spyglass to approve the request, as they do not have a Discord account linked for a Discord DM fallback."
    } else {
      message = "Render request is still pending the user's approval. Advise the user to open Spyglass to approve the request."
    }
  } else if (approvalStatus === ApprovalStatus.APPROVED) {
    message = `Render request has been approved by the user. Now use the \`wait_for_render\` tool with the job_id "${approvalRequest.job_id}" to wait for the render to complete.`
    result.job_id = approvalRequest.job_id!! // Job ID is allocated and assigned to the approval object backend-side before the event is even dispatched. Safe to assume it will be available here.
  } else if (approvalStatus === ApprovalStatus.REJECTED) {
    message = "Render request has been rejected by the user. They may have wanted to change the details of the request. Ask the user if they wish for any changes, and if they want you to retry the request."
  } else if (approvalStatus === ApprovalStatus.EXPIRED) {
    // This and failed to create job are technically not implemented yet. Still worth adding a message in case Navigator implements these before this utility is updated.
    message = "Render request has expired. Ask the user if they wish for you to retry the request."
  } else if (approvalStatus === ApprovalStatus.FAILED_TO_CREATE_JOB) {
    // "Soft" TODO - When this occurs, grab the backend error and set extended_error to the error message.
    message = "The request was approved, but the resulting Job could not be created. The parameters may be invalid or there may be other server-side issues."
  } else {
    message = `Render request returned an unknown approval status: ${String(approvalStatus)}`
  }

  result.message = message

  return {
    content: [{
      type: "text",
      text: JSON.stringify(result, null, 2)
    }]
  }
}

async function mcpRequestToGraydientRequest(request: McpRenderRequest): Promise<GraydientDiffusionRequestParameters | undefined> {
  // Build an initial shape of the outgoing request using the incoming request parameters
  let outgoingRequest: GraydientDiffusionRequestParameters = {
    model_name: request.renderer,
    prompt: request.prompt,
    negative_prompt: request.negative_prompt,
    width: request.width,
    height: request.height,
    cfg_scale: request.cfg_scale,
    num_images: request.num_images,
    init_image: request.init_image_url,
    init_video: request.init_video_url,
    init_audio: request.init_audio_url,
    category_id: request.category_id,
    is_sensitive: request.is_sensitive,
  }

  const renderer = await findRenderer(request.renderer)
  let prompt = request.prompt
  const availableModels = await getModels()
  if (renderer !== undefined) outgoingRequest.model_name = renderer.name; else return undefined

  request.additional_models?.forEach((addedModel) => {
    const model = availableModels.find(m => m.name === addedModel.name)
    if (!model) return
    let allowedFamilies: string[] = []
    if (isWorkflow(renderer)) {
      getWorkflowLoraFamilies(renderer).forEach(f => allowedFamilies.push(f))
    } else {
      allowedFamilies.push(renderer.provider_metadata.model_family)
    }
    if (!allowedFamilies.includes(model.provider_metadata.model_family)) return
    if (addedModel.strength !== undefined && addedModel.strength !== 1) {
      prompt += ` <${addedModel.name}:${addedModel.strength}>`
    } else {
      prompt += ` <${addedModel.name}>` // The standard Graydient convention is that if no strength is warranted, leave off the strength and it will be assumed as a strength of 1.
    }
  })

  if (isWorkflow(renderer)) {
    const validParamNames = new Set(
      renderer.field_mapping.map((field) => field.local_field)
    )

    const suppliedParameters = request.workflow_parameters ?? []

    const invalidParamNames = Object.keys(suppliedParameters)
      .filter((key) => !validParamNames.has(key))

    if (invalidParamNames.length > 0) {
      debug("Stripped invalid workflow parameters: ", {
        workflow: renderer.name,
        parameters: invalidParamNames
      })
    }

    const parameters = Object.fromEntries(
      Object.entries(suppliedParameters).filter(([key]) =>
        validParamNames.has(key)
      )
    )

    if (request.width && validParamNames.has("width")) parameters.width = request.width
    if (request.height && validParamNames.has("height")) parameters.height = request.height

    outgoingRequest.workflow = {
      workflow_name: renderer.name,
      parameters
    }

  }
  outgoingRequest.prompt = prompt
  return outgoingRequest
}

export async function sendRenderRequest(
  request: GraydientDiffusionRequestParameters,
  updatesClient = navigatorUpdates,
): Promise<RenderApprovalResult> {
  const response = await navigatorApiFetch("/api/mcp/render-requests", {
    method: "POST",
    body: JSON.stringify(request),
  })

  if (!response.ok) {
    throw new Error(`Failed to submit Render request! Status code: ${response.status} // Error: ${response.text ?? "No error text available."}`)
  }

  const requestResponse = await response.json() as McpRenderRequestResponse
  const deliveryInfo = getApprovalDeliveryInfo(requestResponse)
  debug(`Render approval request ${requestResponse.request_id} submitted; waiting for approval event`)
  const approvalWaitController = new AbortController()
  let approvalEvent
  try {
    approvalEvent = await Promise.race([
      updatesClient.waitForEvent(
        "render-approval-request-success",
        (event) => event.approval_request.id === requestResponse.request_id,
        APPROVAL_WAIT_MS,
        { signal: approvalWaitController.signal },
      ),
      updatesClient.waitForEvent(
        "render-approval-request-rejected",
        (event) => event.approval_request.id === requestResponse.request_id,
        APPROVAL_WAIT_MS,
        { signal: approvalWaitController.signal },
      ),
    ])
  } finally {
    // Whichever approval decision arrives first is terminal (the request can only either be approved or rejected), so remove the other waiter.
    approvalWaitController.abort()
  }

  if (approvalEvent) {
    debug(`Render approval request ${requestResponse.request_id} resolved via ${approvalEvent.classType} WebSocket event`)
    return {
      approvalRequest: approvalEvent.approval_request,
      request_id: requestResponse.request_id,
      deliveryInfo,
    }
  }

  debug(`Render approval request ${requestResponse.request_id} did not receive WebSocket event before timeout; polling status`)
  const approvalCheckRequest = await navigatorApiFetch(`/api/mcp/approval-status/${requestResponse.request_id}`)
  return {
    approvalRequest: await approvalCheckRequest.json() as ApprovalRequest,
    request_id: requestResponse.request_id,
    deliveryInfo,
  }
}

function getApprovalDeliveryInfo(response: McpRenderRequestResponse): ApprovalDeliveryInfo {
  const deliveryInfo: ApprovalDeliveryInfo = {
    approval_delivery_status: response.approval_delivery_status,
  }

  if (response.approval_delivery_channel !== undefined) {
    deliveryInfo.approval_delivery_channel = response.approval_delivery_channel
  }

  if (response.approval_delivery_failure_reason !== undefined) {
    deliveryInfo.approval_delivery_failure_reason = response.approval_delivery_failure_reason
  }

  return deliveryInfo
}

export async function waitForRender(job_id: string, updatesClient = navigatorUpdates): Promise<CompletedRender[] | JobFailedEvent | undefined> {
  // First, check if the job has already completed (as otherwise the WebSocket poll might incorrectly timeout and trigger a failure)
  debug(`Pre-checking job status for ${job_id}`)
  const initialCheck = await checkRenderJob(job_id)
  if (initialCheck !== null) return initialCheck

  debug(`Job ${job_id} pre-check indicated the job is still in flight, subscribing to WebSocket events`)
  const abortController = new AbortController()

  // Task Queued and Started don't really have an impact on waiting for the render, but is worth listening for debug updates.
  updatesClient.waitForEvent(
    "task-queued",
    (event) => event.task_id === job_id,
    JOB_TIMEOUT_MS,
    { signal: abortController.signal },
  ).then((event) => {
    if (event) debug(`Job debug tracking: Task queued: ${event.task_id}`)
  })

  updatesClient.waitForEvent(
    "task-started",
    (event) => event.task_id === job_id,
    JOB_TIMEOUT_MS,
    { signal: abortController.signal },
  ).then((event) => {
    if (event) debug(`Job debug tracking: Task started: ${event.task_id}`)
  })

  const failurePromise = updatesClient.waitForEvent(
    "task-failed",
    (event) => event.task_id === job_id,
    JOB_TIMEOUT_MS,
    { signal: abortController.signal },
  ).then((event) => {
    if (!event) return undefined
    if (event.request_data) {
      debug(`Job debug tracking: Task failed: ${event.task_id}`, event.request_data)
    }
    return event
  })

  const finishPromise = updatesClient.waitForEvent(
    "task-completed",
    (event) => event.task_id === job_id,
    JOB_TIMEOUT_MS,
    { signal: abortController.signal },
  ).then((event) => {
    if (!event) return undefined
    debug(`Job debug tracking: Task completed: ${event.task_id}`)
    debug(`Event data: ${JSON.stringify(event)}`)
    const completedRenders = event.renders.map((r) => {
      const completionTime = (new Date(event.job.updated_at).getTime() - new Date(event.job.created_at).getTime()) / 1000
      return {
        ... r,
        flight_time_seconds: completionTime
      }
    })
    return completedRenders
  })

  try {
    const result = await Promise.race([
      failurePromise,
      finishPromise,
      pollRenderJob(job_id, JOB_TIMEOUT_MS, JOB_POLL_INTERVAL_MS, abortController.signal),
    ])

    if (isJobFailedEvent(result) && result.error === "Job has failed, error unknown.") {
      // Give the WebSocket failure event a slight head start if possible, since error messages are transient and only populate through WebSocket events.
      const websocketFailure = await Promise.race([
        failurePromise,
        delay(3_000, null, { signal: abortController.signal })
      ])

      return websocketFailure ?? result
    }

    return result
  } finally {
    abortController.abort()
  }
}

function isJobFailedEvent(event: Render[] | JobFailedEvent | undefined): event is JobFailedEvent {
  if (event === undefined) return false
  return "task_id" in event
}

async function pollRenderJob(
  job_id: string,
  timeoutMs: number,
  intervalMs: number,
  signal: AbortSignal,
): Promise<CompletedRender[] | JobFailedEvent | undefined> {
  const expiresAt = Date.now() + timeoutMs

  while (!signal.aborted && Date.now() < expiresAt) {
    await delay(intervalMs, undefined, { signal }).catch(() => undefined)
    if (signal.aborted) return undefined

    const result = await checkRenderJob(job_id)
    if (result !== null) {
      debug(`Job ${job_id} resolved via status polling`)
      return result
    }
  }

  debug(`Job ${job_id} timed out while waiting for completion`)
  return undefined
}

async function checkRenderJob(job_id: string): Promise<CompletedRender[] | JobFailedEvent | null | undefined> {
  const metadataResponse = await navigatorApiFetch(`/api/diffusion/jobs/metadata/by-id/${job_id}`)
  const jobResult = (await metadataResponse.json() as { job: Job }).job

  if (jobResult.status === JobStatus.FAILED) {
    debug(`Job ${job_id} status check indicated failure`)
    return {
      classType: "task-failed",
      task_id: job_id,
      error: "Job has failed, error unknown.",
      job: jobResult,
    }
  }

  if (jobResult.status === JobStatus.FINISHED) {
    debug(`Job ${job_id} status check indicated completion, fetching renders`)
    const renderResult = await navigatorApiFetch(`/api/diffusion/jobs/${job_id}/renders`)
    const renders = await renderResult.json() as Render[]
    const completedRenders = renders.map((r) => {
      const completionTime = (new Date(jobResult.updated_at).getTime() - new Date(jobResult.created_at).getTime()) / 1000
      return {
        ...r,
        flight_time_seconds: completionTime
      }

    })
    return completedRenders
  }

  return null
}

function approxMimeTypeForUrl(url: string): string {
  if (url.endsWith(".png")) return "image/png"
  if (url.endsWith(".jpg")) return "image/jpeg"
  if (url.endsWith(".jpeg")) return "image/jpeg"
  if (url.endsWith(".gif")) return "image/gif"
  if (url.endsWith(".webp")) return "image/webp"
  if (url.endsWith(".mp4")) return "video/mp4"
  if (url.endsWith(".mp3")) return "audio/mp3"
  if (url.endsWith(".ogg")) return "audio/ogg"
  return "application/octet-stream"
}
