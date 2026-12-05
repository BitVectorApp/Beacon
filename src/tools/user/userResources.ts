import { navigatorApiFetch } from "@/api.js";
import type { McpServer } from "@/mcp.js";
import { UserCategorySchema, UserUploadSchema, type UserUpload } from "@/tools/user/types.js";
import { readResourceCapped } from "@/utils.js";
import type { BlobPart } from "buffer";
import z from "zod";

// Navigator routes are mounted under Application.kt's `/api` route node, and
// `navigatorApiFetch` does NOT add this prefix automatically.
const API_PREFIX = "/api"

// Navigator only permits uploads up to 10MB in size.
const MAX_NAVIGATOR_UPLOAD_SIZE = 10 * 1_048_576

const UPLOAD_EXPLANATION = `
This tool allows uploading a media resource (image, video, audio) to Navigator, it returns a BitVector user-upload URL,
which can be used for render requests that take some form of media that the user wants to use which isn't a previous render and where they do not already have an external URL.

Note that this endpoint is ratelimited server-side, take caution when calling this multiple times, as it is fairly strict. As of the current time of writing, that ratelimit is
roughly 10 uploads over a 5 minute period. There are very few cases where you'd need more than 10 uploads for a single render, so typically by the time you perform a render, the ratelimit will be reset.

It is also account-bound, so if a user performs uploads over another BitVector utility (such as Spyglass) then that will impact their ratelimit here, or vice-versa.

Additionally, only file sizes up to ${MAX_NAVIGATOR_UPLOAD_SIZE / 1_048_576} MB are allowed. While this is enforced server-side, Beacon itself attempts to validate the size before it
is uploaded in order to prevent an unnecessary use of a ratelimit token. Navigator accepts *most* common image/video/audio filetypes, but some more niche filetypes will not be permitted (such as .flac audio files),
and Beacon does not attempt to validate this.

After an upload occurs, the remote file is given a randomized ID & file name, so it is worthwhile for you to keep a "map" of Upload IDs to what they were, somewhere in a consistent location you can access (such as a workspace directory).

Uploads automatically expire after 60 days. Upload objects have an 'expires_at' datetime on them so that you can be exact.

BitVector provides this as a convenience, it is not required for a render that needs external media - users can use their own upload source if they prefer, so long as it is publicly reachable by Graydient's servers.
`

async function uploadResource(path: string, is_sensitive: boolean): Promise<UserUpload> {
  const resource = await readResourceCapped(path, MAX_NAVIGATOR_UPLOAD_SIZE)
  const form = new FormData()
  form.append("file", new Blob([resource.buf as BlobPart]), resource.name)
  form.append("is_sensitive", String(is_sensitive) ?? false)

  const res = await navigatorApiFetch(`${API_PREFIX}/user/upload`, { method: "POST", body: form })
  if (!res.ok) throw new Error(`Failed to send upload to Navigator. HTTP: ${res.status}`)

  return UserUploadSchema.parse(await res.json())
}

export function registerUserResourceTools(server: McpServer) {
  server.registerTool(
    'upload_resource',
    {
      title: 'Upload User Resource',
      description: UPLOAD_EXPLANATION,
      annotations: {
        openWorldHint: true,
        idempotentHint: false,
        destructiveHint: false,
        readOnlyHint: false
      },
      inputSchema: z.object({
        source_path: z.string().min(1).describe("The path to the resource/attachment to upload. This can be a HTTP/HTTPS URL, or it can be a path on the local disk. Note, local in this case refers to machine Beacon lives on. Additionally, if you are operating from within a sandbox, those paths may not work depending on what sandbox implementation is in use."),
        is_sensitive: z.boolean().describe("Whether the attachment for this upload should be considered sensitive (NSFW, extreme gore, etc). The only purpose is to automatically blur when the user views their gallery online, and jobs with one submitted may automatically inherit the sensitivity flag as well.").optional().default(false)
      }),
    },
    async (input, _) => {
      try {
        const results = await uploadResource(input.source_path, input.is_sensitive)
        return {
          content: [{
            type: "text",
            text: JSON.stringify(results, null, 2)
          }]
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        return {
          isError: true,
          content: [{
            type: "text",
            text: JSON.stringify(
              { message: "Failed to upload resource.", error: message },
              null, 2)
          }]
        }
      }
    }
  )

  server.registerTool(
    'get_recent_upload_resources',
    {
      title: 'Retrieve Recent User Uploads',
      description: "Fetches a list of recently uploaded uploads under the user's account. Defaults to the last 30, but can be extended up to 100. It only fetches their metadata/content URLs, not the actual content/files themselves.",
      annotations: {
        openWorldHint: true,
        idempotentHint: true,
        destructiveHint: false,
        readOnlyHint: true
      },
      inputSchema: z.object({
        limit: z.number().describe("The number of uploads to fetch at a time, up to 100.").max(100).default(30).optional()
      }),
    },
    async (input, _) => {
      const res = await navigatorApiFetch(API_PREFIX + '/user/upload/recent?limit=' + (input.limit ?? 30))
      if (!res.ok) {
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              message: "Failed to fetch uploads.",
              httpStatusCode: res.status
            }, null, 2)
          }]
        }
      }

      const results = z.array(UserUploadSchema).parse(await res.json())

      return {
        content: [{
          type: "text",
          text: JSON.stringify(results, null, 2)
        }]
      }
    }
  )

  server.registerTool(
    'delete_upload_resource',
    {
      title: 'Delete Uploaded Resource',
      description: "Given an upload's ID, deletes it from BitVector. This is a permanent action, and cannot be undone, get confirmation from the user first. Additionally, the URL of the upload may still be accessible for up to 1 hour depending on the CDN cache of the upload.",
      annotations: {
        openWorldHint: true,
        idempotentHint: false,
        destructiveHint: true,
        readOnlyHint: false
      },
      inputSchema: z.object({
        id: z.string().describe("The ID of the upload to delete.")
      })
    },
    async (input, _) => {
      const res = await navigatorApiFetch(API_PREFIX + `/user/upload/${input.id}`, {
        method: "DELETE"
      })

      if (!res.ok) {
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              message: "Failed to delete upload.",
              httpStatusCode: res.status
            }, null, 2)
          }]
        }
      }

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            message: "This uploaded resource has successfully been deleted."
          })
        }]
      }
    }
  )

  server.registerTool(
    'list_render_categories',
    {
      title: 'List Render Categories',
      description: "Retrieves a list of the user's render categories. This can be used when submitting a render request by supplying a category ID in the `category_id` field of that tool's input.",
      annotations: {
        openWorldHint: true,
        idempotentHint: true,
        destructiveHint: false,
        readOnlyHint: true
      },
    },
    async () => {
      const res = await navigatorApiFetch(API_PREFIX + '/user/category')

      if (!res.ok) {
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              message: "Failed to fetch categories.",
              httpStatusCode: res.status
            }, null, 2)
          }]
        }
      }

      const categories = z.array(UserCategorySchema).parse(await res.json())
      return {
        content: [{
          type: "text",
          text: JSON.stringify(categories)
        }]
      }
    }
  )
}