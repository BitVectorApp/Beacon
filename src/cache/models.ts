import type {DiffusionModel, GraydientDiffusionModelMetadata} from "@/tools/models/types.js"
import {join} from "node:path"
import {debug, getCacheDir} from "@/utils.js"
import {existsSync, mkdirSync, readFileSync, statSync, writeFileSync} from "node:fs"
import {navigatorApiFetch} from "@/api.js"

const MODEL_CACHE_FILE_NAME = 'models.json'
const ALLOW_ADULT_METADATA = process.env.BEACON_ALLOW_ADULT_METADATA === "1"

let syncModelsPromise: Promise<void> | null = null

export async function getModels(): Promise<DiffusionModel<GraydientDiffusionModelMetadata>[]> {
  const cache = await readModelsCache().catch(() => null)

  if (!cache) {
    debug("No models cache found, performing sync")
    await syncModelsOnce()
    return await readModelsCache()
  }

  if (isModelsStale()) {
    debug('Models cache is stale, performing sync')
    void syncModelsOnce().catch((err) => {
      debug(`Error syncing models: ${err.message}`)
    })
    return await readModelsCache()
  }

  return cache
}

async function readModelsCache(): Promise<DiffusionModel<GraydientDiffusionModelMetadata>[]> {
  const path = join(getCacheDir(), MODEL_CACHE_FILE_NAME)
  if (existsSync(path)) {
    const models: DiffusionModel<GraydientDiffusionModelMetadata>[] = JSON.parse(readFileSync(path, 'utf-8'))
    if (!ALLOW_ADULT_METADATA) return models.filter(m => m.provider_metadata.is_nsfw === false)
    return models
  } else {
    throw new Error(`Models cache file not found at ${path}`)
  }
}

async function syncModelsOnce() {
  if (!syncModelsPromise) {
    syncModelsPromise = syncModels()
      .finally(() => {
        syncModelsPromise = null
      })
  }

  return syncModelsPromise
}

function isModelsStale(): boolean {
  // We check the last modified timestamp of the cache file, anything over 5 hours is considered "stale"
  const cachePath = join(getCacheDir(), MODEL_CACHE_FILE_NAME)
  if (!existsSync(cachePath)) {
    return true
  }

  const stats = statSync(cachePath)
  const lastModified = stats.mtime
  const fiveHoursAgo = new Date(Date.now() - 5 * 60 * 60 * 1000)
  return lastModified < fiveHoursAgo
}

async function syncModels(): Promise<void> {
  try {
    const response = await navigatorApiFetch("/api/diffusion/models")
    if (!response.ok) {
      throw new Error(`Failed to fetch models: ${response.status} ${response.statusText}`)
    }
    const models = await response.json() as DiffusionModel<GraydientDiffusionModelMetadata>[]
    const path = join(getCacheDir(), MODEL_CACHE_FILE_NAME)
    if (!existsSync(getCacheDir())) {
      mkdirSync(getCacheDir(), { recursive: true })
    }
    writeFileSync(path, JSON.stringify(models, null, 2), 'utf-8')

    debug(`Updated models cache at ${new Date()}`)

  } catch (error) {
    debug(`Failed to sync models: ${error}`)
  }
}