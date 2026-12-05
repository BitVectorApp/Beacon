import { z } from "zod"

export const UserUploadSchema = z.object({
  id: z.string(),
  storage_type: z.string(),
  content_key: z.string(),
  content_uri: z.string(),
  mime_type: z.string(),
  is_sensitive: z.boolean(),
  sensitivity_source: z.string(),
  // Nullable server-side; Navigator's serializer OMITS null-valued default
  // fields (sensitivityScore/checkedAt are null on a fresh upload).
  sensitivity_score: z.number().nullish(),
  sensitivity_checked_at: z.iso.datetime().nullish(),
  created_at: z.iso.datetime(),
  updated_at: z.iso.datetime(),
  expires_at: z.iso.datetime()
})

export type UserUpload = z.infer<typeof UserUploadSchema>

export const UserCategorySchema = z.object({
  // Navigator stores category IDs as integers (AUTO_INCREMENT-style; see
  // UserRoutes.kt toIntOrNull) — NOT the NanoID strings uploads use.
  id: z.number(),
  user_id: z.number(),
  name: z.string(),
  is_sensitive: z.boolean(),
  created_at: z.iso.datetime(),
  updated_at: z.iso.datetime()
})

export type UserCategory = z.infer<typeof UserCategorySchema>
