// Home for any types related to diffusion models and workflows

export enum DiffusionModelType {
  LORA = 'LORA',
  CHECKPOINT = 'CHECKPOINT',
  EMBEDDING = 'EMBEDDING',
  CONTROL_NET = 'CONTROL_NET',
  INPAINTING = 'INPAINTING',
  STYLE = 'STYLE',
}

export enum DiffusionProvider {
  GRAYDIENT = 'GRAYDIENT',
}

export interface GraydientDiffusionModelMetadata {
  concept_hash: string
  description: string
  example_url: string
  info_url: string
  is_nsfw: boolean
  model_family: string
  token: string
  name: string
  tags: string[]
}

export interface DiffusionModel<T extends Record<string, any>> {
  name: string
  model_type: DiffusionModelType
  provider: DiffusionProvider
  id_on_provider: string
  provider_metadata: T
  created_at: string
  updated_at: string
}

export function isDiffusionModel(item: any): item is DiffusionModel<any> {
  if (!item) return false
  return 'model_type' in item
}

export interface GraydientWorkflow {
  id: number
  community_id: number
  supports_vid2wav: boolean
  supports_vid2vid: boolean
  supports_vid2img: boolean
  supports_img2vid: boolean
  supports_img2img: boolean
  supports_txt2img: boolean
  supports_txt2vid: boolean
  supports_txt2wav: boolean
  platform: string
  description: string
  name: string
  slug: string
  image_url: string
  version: number
  is_public: boolean
  is_nsfw?: boolean
  user: GraydientWorkflowUser
  user_id: number
  field_mapping: GraydientWorkflowFieldMapping[]
  concept_mapping: GraydientWorkflowConceptMapping[]
  inserted_at: string // The server returns an ISO 8601 formatted string, but will need force converting to a Date object
  associated_skills?: string[]
}

export enum WorkflowCapability {
  txt2img = "txt2img",
  txt2vid = "txt2vid",
  txt2wav = "txt2wav",
  img2img = "img2img",
  img2vid = "img2vid",
  vid2img = "vid2img",
  vid2vid = "vid2vid",
  vid2wav = "vid2wav",
}

export function isWorkflow(item: any): item is GraydientWorkflow {
  if (!item) return false
  return 'field_mapping' in item
}

export interface GraydientWorkflowUser {
  id: number
  user_name: string
  is_gallery_enabled: boolean
}

export interface GraydientWorkflowFieldMapping {
  local_field: string
  node_id: number
  node_input_index: number
  node_input_name: string
  node_name: string
  help_text?: string
  default_value?: string
}

export interface GraydientWorkflowConceptMapping {
  allow_dynamic?: boolean
  concept_name?: string
  concept_type?: string
  destination?: string
  dynamic_family?: string
  dynamic_type?: string
  type?: "url" | "local"
  url?: string
}

// Diffusion Parameters - in theory Navigator may handle multiple providers in the future
// ... however right now Graydient is the only option, hence the Graydient prefix.
export interface GraydientDiffusionRequestParameters {
  /**
   * The name of the model to use. If using a Workflow, the convention is to just use the Workflow name.
   */
  model_name: string
  prompt: string
  negative_prompt?: string | undefined
  width?: number | undefined
  height?: number | undefined
  steps?: number | undefined
  cfg_scale?: number | undefined
  seed?: number | undefined
  num_images?: number | undefined
  init_image?: string | undefined
  init_video?: string | undefined
  init_audio?: string | undefined
  sampler_name?: string | undefined
  workflow?: GraydientWorkflowInvocation | undefined
  is_raw_request?: boolean | undefined // Automatically set to true server-side if workflow is provided
  category_id?: number | null | undefined
  is_sensitive?: boolean | undefined
  skill_slug?: string | undefined
}

export interface GraydientWorkflowInvocation {
  workflow_name: string
  parameters: Record<string, string | number | boolean> | undefined
}

export enum RenderSubmitErrorType {
  GRAYDIENT_USER_NOT_SET = 'GRAYDIENT_USER_NOT_SET',

  // Thrown if a user's linked Graydient account plan is free or expired
  GRAYDIENT_USER_NO_RENDER_ACCESS = 'GRAYDIENT_USER_NO_RENDER_ACCESS',
}

export interface SkillOwner {
  id: number
  user_name: string
}

export interface GraydientSkill {
  name: string
  slug: string
  description: string
  is_editable?: boolean
  is_owner: boolean
  is_open_source: boolean
  is_preinstalled?: boolean
  is_public: boolean
  is_nsfw?: boolean
  allows_input_media: boolean
  price_cents?: number
  inserted_at: string
  updated_at: string
  owner?: boolean
  user: SkillOwner
  version: number
  content?: string
}

export function isSkill(item: any): item is GraydientSkill {
  // Currently, only skills have an `is_open_source` property
  return 'is_open_source' in item
}

export interface SkillRequest {
  prompt: string
  skill_slug?: string
  input_media?: {
    type: 'image' | 'video' | 'audio'
    // This MUST be a valid public URL to an external resource, such as a previous render or some other publicly accessible media
    reference: string
  }
}

export interface SkillInvocationResponse {
  command: string
  explanation: string
  prompt: string
  safe: boolean
  skill: GraydientSkill
}