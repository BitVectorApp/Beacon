import {getModels} from "@/cache/models.js"
import {debug} from "@/utils.js"
import {z} from "zod"
import {type DiffusionModel, DiffusionModelType, type GraydientDiffusionModelMetadata} from "./types.js"
import type { McpServer } from "@/mcp.js"

export function registerNavigatorModelDiscovery(server: McpServer) {
  server.registerTool(
    'list_model_facets',
    {
      title: 'Get Available Model Facets',
      description: 'Lists different model metadata/facets that can be used for model querying and filtering. Includes available model families, tags, and types.',
      annotations: {
        openWorldHint: false,
        idempotentHint: true,
        readOnlyHint: true
      }
    },
    async () => {
      const models = await getModels()
      let families: string[] = []
      let tags: string[] = []
      let types: string[] = []

      for (const model of models) {
        if (!families.includes(model.provider_metadata.model_family)) {
          families.push(model.provider_metadata.model_family)
        }

        for (const tag of model.provider_metadata.tags) {
          if (!tags.includes(tag)) {
            tags.push(tag)
          }
        }

        if (!types.includes(model.model_type)) {
          types.push(model.model_type)
        }

      }

      debug(`Discovered ${families.length} model families: ${families.join(', ')}`)
      debug(`Discovered ${tags.length} model tags: ${tags.join(', ')}`)
      debug(`Discovered ${types.length} model types: ${types.join(', ')}`)
      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            families,
            tags,
            types,
            usageHint: "Use these exact values with search_models.filters.family, search_models.filters.tags, and search_models.filters.type. If the user's desired style is unclear, search by query first, then refine with tags."
          })
        }]
      }
    }
  )

  interface ModelQueryResults {
    results: ModelQueryResult[]
    totalApprox: number
    returnedCounter: number
    nextStep: string
  }

  interface ModelQueryResult {
    name: string
    family: string
    type: DiffusionModelType
    tags: string[]
    shortDescription: string
  }

  server.registerTool(
    'search_models',
    {
      title: 'Search Available Models',
      description: `
      Searches Navigator's available image generation models.

      Recommended workflow:
      1. If the user asks for a type/style/category and you are not certain which exact filters exist, first call list_model_facets.
      2. Use the returned families, tags, and types as exact filter values for this tool.
      3. If this search returns too few or zero results, retry with fewer filters or a broader query.
      4. After finding likely candidates, call get_model_metadata with the exact model name before using or recommending a model.
      Use this tool to narrow candidates; do not assume model names, families, tags, or types that were not returned by list_model_facets or search_models.
      Returns up to 15 model summaries by default.

      Note: Models themselves don't drive video generation, but there are video LoRAs that can be found with this tool.
       Otherwise, txt2vid/img2vid workflows are what you want with the 'search_workflows' tool.
      `,
      inputSchema: z.object({
        filters: z.object({
          query: z.string().optional().describe('A search query to filter models by name or descriptions'),
          family: z.string().optional().describe(
            'Filter by exact model family string. Use list_model_facets first to discover valid family values.'
          ),
          tags: z.array(z.string()).optional().describe(
            'Filter models by exact tag values. A model matches if it has at least one of the provided tags. Use list_model_facets first to discover valid tags.'
          ),
          type: z.enum(DiffusionModelType)
            .optional()
            .describe('Filter models by exact model type. Valid values: ' + Object.values(DiffusionModelType).join(', ')),
          limit: z.number().int().min(1).max(50).default(15)
        })
      }),
      annotations: {
        openWorldHint: false,
        idempotentHint: true,
        readOnlyHint: true
      }
    },
    async (inputs) => {
      const models = await getModels()
      let results: DiffusionModel<GraydientDiffusionModelMetadata>[] = []

      for (const model of models) {
        const metadata = model.provider_metadata
        let allMatched = true
        if (inputs.filters.query) {
          // For query, we should allow querying by model name OR model description
          if (!metadata.name.toLowerCase().includes(inputs.filters.query.toLowerCase()) && !metadata.description.toLowerCase().includes(inputs.filters.query.toLowerCase())) allMatched = false
        }
        if (inputs.filters.family && metadata.model_family !== inputs.filters.family) allMatched = false
        if (inputs.filters.tags && !inputs.filters.tags.some(tag => metadata.tags.includes(tag))) allMatched = false
        if (inputs.filters.type && model.model_type !== inputs.filters.type) allMatched = false
        if (allMatched) results.push(model)
      }

      const totalApprox = results.length
      if (inputs.filters.limit) results = results.slice(0, inputs.filters.limit)

      const resultObj: ModelQueryResults = {
        results: results.map(model => ({
          name: model.name,
          family: model.provider_metadata.model_family,
          type: model.model_type,
          tags: model.provider_metadata.tags,
          shortDescription: model.provider_metadata.description.slice(0, 100)
        })),
        totalApprox,
        returnedCounter: results.length,
        nextStep: results.length > 0
          ? "Call get_model_metadata with the exact name of the most relevant result before final selection."
          : "Retry search_models with fewer filters, a broader query, or call list_model_facets to inspect valid values."
      }

      return {
        content: [{
          type: "text",
          text: JSON.stringify(resultObj)
        }]
      }
    }
  )

  server.registerTool(
    'get_model_metadata',
    {
      title: 'Get Metadata for Specific Model',
      description: 'Retrieve metadata for a specific model by name. Note that the name must exactly match the model name as it is stored in the system, as the model name acts as a unique key.',
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
        idempotentHint: true
      },
      inputSchema: z.object({
        model_name: z.string().describe('The name of the model to retrieve metadata for.')
      })
    },

    async (input) => {
      const models = await getModels()
      const model = models.find(model => model.name === input.model_name)
      if (!model) return { content: [{ type: 'text', text: 'Model not found' }] }

      return {
        content: [{
          type: "text",
          text: JSON.stringify(model.provider_metadata)
        }]
      }
    }
  )
}
