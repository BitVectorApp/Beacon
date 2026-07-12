import type {McpServer} from "@/mcp.js";
import {getWorkflows} from "@/cache/workflows.js"
import {getModels} from "@/cache/models.js"
import {z} from "zod"
import {type GraydientWorkflowFieldMapping, WorkflowCapability} from "./types.js"
import {debug, getWorkflowCapability, getWorkflowLoraFamilies, getWorkflowLoraSlotCount} from "@/utils.js"
import { enrichWorkflow } from "@/cache/mapping_engine.js";

export function registerNavigatorWorkflowDiscovery(server: McpServer) {
  server.registerTool(
    'list_workflow_facets',
    {
      title: 'List Workflow Facets',
      description: `
      Workflows are wrappers around more advanced models (such as video generation models), providing a higher-level interface for interacting with and executing them.
      This tool allows you to list the available facets for a given workflow that might be helpful for searching for relevant workflows.
      `,
      annotations: {
        openWorldHint: false,
        idempotentHint: true,
        readOnlyHint: true,
        destructiveHint: false
      }
    },
    async () => {
      const workflows = await getWorkflows()
      const models = await getModels()

      // Capability counts allow the model to have a grasp of how many workflows exist for various capabilities
      let capabilityCounts = {
        txt2img: 0,
        txt2vid: 0,
        txt2wav: 0,
        img2img: 0,
        img2vid: 0,
        vid2vid: 0,
        vid2img: 0,
        vid2wav: 0,
      }

      let capabilitiesAndDescriptions = {
        txt2img: "Creates a new image from a text prompt",
        txt2vid: "Creates a new video from a text prompt",
        txt2wav: "Creates a new audio file from a text prompt",
        img2img: "Creates a new image from an existing image. Some workflows may accept a prompt, such as 'edit' workflows to use as an image editor type of workflow",
        img2vid: "Creates a new video from an existing starting image. These videos typically use the provided image as the first frame, and then a text prompt to guide the creation of the rest of the video.",
        vid2vid: "Creates a new video from an existing video. Some workflows may accept a prompt, to 'extend' a video into a longer video. Others might just do something simpler, like upscaling a video.",
        vid2img: "Creates a new image from an existing video. Typically this is used to extract a frame from the video, such as to create a thumbnail.",
        vid2wav: "Creates a new audio file from an existing video. Likely would be used for extracting the audio from a video in the future, it is currently expected to be empty.",
      }

      workflows.map(w => {
        if (w.supports_txt2img) capabilityCounts.txt2img++
        if (w.supports_txt2vid) capabilityCounts.txt2vid++
        if (w.supports_txt2wav) capabilityCounts.txt2wav++
        if (w.supports_img2img) capabilityCounts.img2img++
        if (w.supports_img2vid) capabilityCounts.img2vid++
        if (w.supports_vid2vid) capabilityCounts.vid2vid++
        if (w.supports_vid2img) capabilityCounts.vid2img++
        if (w.supports_vid2wav) capabilityCounts.vid2wav++
      })

      // Create a unique list of all model families
      const modelFamilies = models.map(m => m.provider_metadata.model_family)
        .filter(family => family !== null)
        .filter((family, index, self) => self.indexOf(family) === index)
        .sort()

      // Now determine how many workflows have a concept mapping with a dynamic concept that matches that family and create a list of counts
      const familyCounts = modelFamilies.map(family => {
        const count = workflows.filter(w => w.concept_mapping.some(m => m.dynamic_family === family)).length
        return { family, count }
      })

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            capabilitiesAndDescriptions,
            capabilityCounts,
            familyCounts,
            familyCountsHint: `This is a count of workflows that can accept a dynamic concept (LoRA) from a specific model family.
             This does NOT indicate how many workflows use that family in specific, it only indicates how many workflows can accept a dynamic concept from that family.
             `
          })
        }]
      }
    }
  )

  server.registerTool(
    'search_workflows',
    {
      title: 'Search Available Workflows',
      description: `
      Search for workflows that match a given search/filter query. The query can include keywords, capabilities, and accepted dynamic concept (LoRA) model families.
      Note that not all workflows can accept dynamic concepts (LoRAs) - using this filter will naturally thus exclude workflows that do not support dynamic concepts.
      The returned workflows are sorted by newest, with the most recent workflows appearing first. Newer workflows tend to be more popular and up-to-date, as they are more likely to use newer models/tech.
      `,
      annotations: {
        idempotentHint: true,
        openWorldHint: true,
        readOnlyHint: true,
        destructiveHint: false
      },
      inputSchema: z.object({
        query: z.string().describe('The search query to filter workflows by. This acts as a case-insensitive filter for workflows based on their name and description.').optional(),
        loraFamily: z.array(z.string()).describe('The LoRA model families to filter workflows by. This acts as a filter for workflows that accept dynamic concepts (LoRAs) based on their supported model families. Use `list_model_facets` to get family names, as it must be exact.').optional(),
        capability: z.enum(WorkflowCapability).describe(`The capability of the workflow. This acts as a filter for workflows that have a specific capability. Workflows really only ever have one capability type. Valid values: ${Object.values(WorkflowCapability).join(', ')}`).optional(),
        limit: z.number().int().min(1).max(50).default(10).optional()
      })
    },
    async (input) => {
      const workflows = await getWorkflows()
      let results: HighLevelWorkflowMetadata[] = []

      for (const workflow of workflows) {
        const modelFamilies = getWorkflowLoraFamilies(workflow)

        const numLoraSlots = getWorkflowLoraSlotCount(workflow)

        const mainCapability = getWorkflowCapability(workflow)

        if (input.query) {
          if (!workflow.name.includes(input.query) && !workflow.description?.includes(input.query)) continue
        }
        if (input.capability) {
          if (mainCapability != input.capability) continue
        }
        if (input.loraFamily) {
          let matched = true
          for (const family of input.loraFamily) {
            if (!modelFamilies.includes(family)) {
              matched = false
              break
            }
          }
          if (!matched) continue
        }
        let truncatedDescription = workflow.description?.substring(0, 100) || ''
        // Add an ellipsis if description is truncated
        if (truncatedDescription.length === 100) {
          truncatedDescription += '...'
        }
        results.push({
          name: workflow.name,
          truncatedDescription,
          supported_lora_families: modelFamilies,
          num_lora_slots: numLoraSlots,
          example_url: workflow.image_url,
          capability: mainCapability,
          created_at: new Date(workflow.inserted_at),
          associated_skills: enrichWorkflow(workflow).associated_skills ?? []
        })
      }

      // Newer Workflows are likely to be more powerful and relevant, sort the workflows by creation date
      results.sort((a, b) => b.created_at.getTime() - a.created_at.getTime() || 0)

      const totalApprox = results.length
      const limitedResults = results.slice(0, input.limit)
      let hint: string | null = null

      if (input.limit && totalApprox > input.limit) {
        hint = `Showing only the first ${input.limit} results out of ${totalApprox} total. Further information can be obtained by increasing the limit, or by refining the search criteria.`
      }

      // Did the LLM request a video workflow with a lora family that has no video compatibility? It might be worth
      // advising that the LLM try a txt2img workflow instead, then use img2vid to animate the image.
      if ((input.loraFamily && totalApprox === 0) && input.capability === WorkflowCapability.txt2vid) {
        hint = `The requested LoRA family '${input.loraFamily}' is not compatible with text-to-video workflows. Consider using a txt2img workflow instead to create a base image, then use img2vid to animate the image.`
      }

      const resultObj: WorkflowQueryResults = {
        results: limitedResults,
        total_without_limit: totalApprox,
        total_with_limit: limitedResults.length,
        hint
      }

      return {
        content: [{
          type: "text",
          text: JSON.stringify(resultObj, null, 2)
        }]
      }
    }
  )

  server.registerTool(
    'get_workflow_metadata',
    {
      description: 'Retrieve detailed metadata for a specific workflow by its name. This tool provides a more comprehensive view of the workflow, including its fields, full description, and configuration details. It may also present an associated skill - if it does, check the contents of that skill using the `skill_view` tool.',
      annotations: {
        openWorldHint: false,
        idempotentHint: true,
        readOnlyHint: true,
        destructiveHint: false
      },
      inputSchema: z.object({
        workflow_name: z.string().describe('The name of the workflow to retrieve metadata for, which acts as a unique identifier.')
      }),
    },
    async (input) => {
      const workflowName = input.workflow_name
      const workflow = await getWorkflows().then((workflows) => workflows.find(w => w.name.toLowerCase() === workflowName.toLowerCase()))
      if (!workflow) {
        return {
          content: [{
            type: "text",
            text: `Workflow with name '${workflowName}' not found.`
          }]
        }
      }
      // TODO: Put together a banned list of field mappings to exclude from the result.
      // Some workflow parameters are not intended to actually be sent, they exist on the backend for internal use only and aren't filtered server-side.
      // Rather than trying to convince an LLM to ignore them, we just shouldn't provide them to the model in the first place.
      const associated_skills = enrichWorkflow(workflow).associated_skills ?? []
      let hint = undefined
      if (associated_skills.length > 0) {
        hint = `This workflow is associated with the following skills: ${associated_skills.join(", ")}. You should use the \`skill_view\` tool to learn more about how these workflows might be used, such as prompting guides/tips.`
      }
      const resultObj: HighLevelWorkflowMetadata & { "hint"?: string | undefined } = {
        name: workflow.name,
        description: workflow.description,
        example_url: workflow.image_url,
        capability: getWorkflowCapability(workflow) ,
        supported_lora_families: getWorkflowLoraFamilies(workflow),
        num_lora_slots: getWorkflowLoraSlotCount(workflow),
        created_at: new Date(workflow.inserted_at),
        fields: workflow.field_mapping,
        associated_skills: enrichWorkflow(workflow).associated_skills ?? [],
        hint
      }
      return {
        content: [{
          type: "text",
          text: JSON.stringify(resultObj, null, 2)
        }]
      }
    }
  )
}

/**
 * Represents metadata for a high-level workflow, including its name, capability, and supported LoRA families.
 * We don't really want to try to expose raw workflow metadata to the model, as it will likely not fully understand the data.
 * The idea here is to make it a more "friendly" representation for the model, abstracting away the raw workflow details.
 */
interface HighLevelWorkflowMetadata {
  name: string
  description?: string // This should only be provided in the get_workflow_metadata tool
  truncatedDescription?: string // Conversely, this will be provided in the search_workflows tool
  example_url?: string
  capability: WorkflowCapability
  supported_lora_families: string[]
  num_lora_slots: number
  fields?: GraydientWorkflowFieldMapping[] // Also only provided in the full `get_workflow_metadata` tool
  created_at: Date
  associated_skills?: string[]
}

interface WorkflowQueryResults {
  results: HighLevelWorkflowMetadata[]
  total_without_limit: number
  total_with_limit: number
  hint?: string | null
}
