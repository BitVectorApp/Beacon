import { join } from "node:path";
import type { GraydientWorkflow } from "../tools/models/types.js";
import { debug, getCacheDir } from "@/utils.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { navigatorApiFetch } from "@/api.js";

const WORKFLOW_CACHE_FILE_NAME = "workflows.json"
const ALLOW_ADULT_METADATA = process.env.BEACON_ALLOW_ADULT_METADATA === "1"

// We *could* do the same mutex approach for syncing workflows that we do for models, but it probably isn't needed here.
// The models list is a massive list, and on some connections can take a bit of time to sync. Workflows however are a much smaller list.

export async function getWorkflows(): Promise<GraydientWorkflow[]> {
  const cachedWorkflows = await readWorkflowsCache().catch(() => null)
  if (!cachedWorkflows) {
    debug('No cached workflows found, syncing...')
    await syncWorkflows()
    return readWorkflowsCache()
  }
  if (isWorkflowsStale()) {
    await syncWorkflows()
  }
  return readWorkflowsCache()
}

async function readWorkflowsCache(): Promise<GraydientWorkflow[]> {
    const path = join(getCacheDir(), WORKFLOW_CACHE_FILE_NAME)
    if (existsSync(path)) {
        const workflows: GraydientWorkflow[] = JSON.parse(readFileSync(path, 'utf-8'))
        if (!ALLOW_ADULT_METADATA) return workflows.filter(w => w.is_nsfw === false)
        return workflows
    } else {
        throw new Error(`Workflows cache file not found at ${path}`)
    }
}

function isWorkflowsStale(): boolean {
  // We check the last modified timestamp of the cache file, anything over 5 hours is considered "stale"
  const cachePath = join(getCacheDir(), WORKFLOW_CACHE_FILE_NAME)
  if (!existsSync(cachePath)) {
    return true
  }

  const stats = statSync(cachePath)
  const lastModified = stats.mtime
  const fiveHoursAgo = new Date(Date.now() - 5 * 60 * 60 * 1000)
  return lastModified < fiveHoursAgo
}

async function syncWorkflows() {
  try {
    const response = await navigatorApiFetch(`/api/diffusion/graydient/workflows`)
    if (!response.ok) {
      throw new Error(`Failed to sync workflows: ${response.status} ${response.statusText}`)
    }
    const workflows = await response.json()
    const path = join(getCacheDir(), WORKFLOW_CACHE_FILE_NAME)
    if (!existsSync(path)) {
      mkdirSync(getCacheDir(), { recursive: true })
    }
    writeFileSync(path, JSON.stringify(workflows), 'utf-8')
    debug(`Updated workflows cache at ${new Date()}`)
  } catch (error) {
    debug(`Failed to sync workflows: ${error}`)
  }
}
