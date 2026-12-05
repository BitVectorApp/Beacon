import os from "node:os"
import path from "node:path"
import { stat, readFile } from "node:fs/promises"
import {WorkflowCapability} from "@/tools/models/types.js"
import type {DiffusionModel, GraydientDiffusionModelMetadata, GraydientWorkflow} from "@/tools/models/types.js"
import { getModels } from "@/cache/models.js"
import { getWorkflows } from "@/cache/workflows.js"

export function debug(message: string, ...args: unknown[]): void {
  if (process.env.NAVIGATOR_MCP_DEBUG === "1") {
    console.error(`[navigator-mcp] ${message}`, ...args)
  }
}

export function warn(message: string, ...args: unknown[]): void {
  console.error(`[navigator-mcp] WARN: ${message}`, ...args)
}

export function getFilePathFromConfigFolder(file: string): string {
  const appDir = "navigator-mcp"

  if (process.platform === "win32") {
    const appData = process.env.APPDATA ?? process.env.LOCALAPPDATA
    if (!appData) throw new Error("APPDATA/LOCALAPPDATA is not set")
    return path.join(appData, appDir, file)
  }

  if (process.platform === "darwin") {
    const home = requireHome()
    return path.join(home, "Library", "Application Support", appDir, file)
  }

  const xdgConfigHome = process.env.XDG_CONFIG_HOME
  return path.join(xdgConfigHome ?? path.join(requireHome(), ".config"), appDir, file)
}

export function getCacheDir(appName = "navigator-mcp") {
  const platform = process.platform;

  if (platform === "win32") {
    const base =
      process.env.LOCALAPPDATA ??
      path.join(os.homedir(), "AppData", "Local");

    return path.join(base, appName, "Cache");
  }

  if (platform === "darwin") {
    return path.join(os.homedir(), "Library", "Caches", appName);
  }

  const base =
    process.env.XDG_CACHE_HOME ??
    path.join(os.homedir(), ".cache");

  return path.join(base, appName);
}

function requireHome(): string {
  if (!process.env.HOME) return os.homedir()
  return process.env.HOME
}

export function getWorkflowCapability(workflow: GraydientWorkflow): WorkflowCapability {
  // Here is where it gets cursed - Workflow metadata lists the capabilities as `supports_X` where `X` is the capability name
  // So we will need to get all the keys of the workflow's capabilities and check if any of them match the input capability
  // Then ensure that the capability is actually supported by the workflow `(cap === true)` since workflows define all capabilities even the ones they don't support
  const supportedCapabilities = Object.keys(workflow)
    .filter((key) => key.startsWith('supports_') && workflow[key as keyof typeof workflow] === true)
    .map((key) => key.replace('supports_', ''))

  // There shouldn't ever be a case of a workflow NOT having a capability, unless there is either a bug in the metadata, or a new capability was added that hasn't been registered here.
  // I'm also not aware of any workflows that support multiple capabilities.
  const mainCapabilityName = supportedCapabilities[0] ?? "txt2img"
  // This is cursed enough that we need to tell TS to ignore the type check!
  return WorkflowCapability[mainCapabilityName as keyof typeof WorkflowCapability]
}

export function getWorkflowLoraFamilies(workflow: GraydientWorkflow): string[] {
  return workflow.concept_mapping.map((conceptField) => conceptField.dynamic_family ?? '')
    .filter((family) => family !== '')
    .filter((family, index, self) => self.indexOf(family) === index)
}

export function getWorkflowLoraSlotCount(workflow: GraydientWorkflow): number {
  return workflow.concept_mapping.filter((conceptField) => conceptField.allow_dynamic).length
}

export type Renderer = GraydientWorkflow | DiffusionModel<GraydientDiffusionModelMetadata> | undefined

export async function findRenderer(name: string): Promise<Renderer> {
  // There are signifificantly less Workflows than models - so search these first.
  const availableWorkflows = await getWorkflows()
  let workflow = availableWorkflows.find((workflow) => workflow.name === name)
  if (workflow !== undefined) return workflow

  const availableModels = await getModels()
  let model = availableModels.find((model) => model.name === name)
  if (model !== undefined) return model

  return undefined
}

/**
 * Allows reading the contents of a resource into a {@link Buffer}, the resource path can be either a file path or an HTTP(s) URL.
 * @param src The path to read the resource from.
 * @param max The max size of the resource, if the resource is over this size, it will throw an {@link Error}.
 * @returns Either a <{Buffer, number, string}> with the resulting resource buffer paired with the size and (estimated) resource name, or throws an {@link Error} in the case of a failure.
 * @throws {Error} Throws an {@link Error} if the resource failed to fetch (such as the source being a bad path) or if it is too large.
 */
export async function readResourceCapped(src: string, max: number): Promise<{buf: Buffer, size: number, name: string}> {

  if (/^https?:\/\//.test(src)) {
    const res = await fetch(src, { redirect: "follow" })
    if (!res.ok) throw new Error(`Fetch failed ${res.status}`)
    if (!res.body) throw new Error(`Fetch failed: Body was null/undefined`)

    const chunks: Buffer[] = []
    let total = 0
    for await (const chunk of res.body) {
      total += chunk.length
      if (total > max) throw new Error(`The resource at ${src} is too large (> ${max} bytes)`)
      chunks.push(Buffer.from(chunk))
    }

    let resourceName: string

    // Try to estimate the name of the resource, by grabbing everything after the last `/`.
    if (src.lastIndexOf("/") > -1) {
      let trim = src.indexOf("?")
      if (trim == -1) trim = src.length // Attempt to strip off query parameters from the end of a URL. Use the string length otherwise for the calculation below.
      resourceName = src.slice(src.lastIndexOf("/") + 1, trim)
    } else {
      resourceName = src
    }

    return { buf: Buffer.concat(chunks), size: total, name: resourceName }
  }

  if (src.startsWith("file://")) src = src.replaceAll("file://", "")

  try {
    const localStat = await stat(src)
    if (!localStat.isFile()) throw new Error(`The resource at ${src} is not a file.`)
    if (localStat.size > max) throw new Error(`The file at ${src} is too large (> ${max} bytes)`)

    const buffer = await readFile(src)
    const size = Buffer.byteLength(buffer)

    if (size > max) {
      throw new Error(`The file at ${src} is too large (> ${max} bytes)`)
    }

    return { buf: buffer, size, name: path.basename(src) }
  } catch (err) {
    debug(`Failed to read resource at ${src}: ${err}`)
    throw err
  }
}