#!/usr/bin/env node

// Don't adjust. This must be the first import: other modules read process.env at load time.
import "dotenv/config"
import { McpServer, StdioServerTransport } from "@/mcp.js"
import { ensureAuthenticated } from "./auth.js"
import { NAVIGATOR_BASE } from "./api.js"
import { debug } from "./utils.js"
import {registerTools} from "./tools/index.js"
import { getWorkflows } from "./cache/workflows.js"
import {startNavigatorHttpServer} from "./http.js"
import { navigatorUpdates } from "./navigatorUpdates.js"
import { getSkills } from "@/cache/skills.js"

export async function createNavigatorMcpServer(): Promise<McpServer> {
  const server = new McpServer({
    name: "bitvector-navigator",
    version: "1.0.0",
    websiteUrl: "https://bitvector.app",
    description: "An interface for interacting with BitVector/Navigator APIs, which uses Graydient image/video generation services upstream."
  })

  await registerTools(server)
  return server
}

debug("Starting navigator-mcp...")
debug(`Using Navigator Base URL: ${NAVIGATOR_BASE}`)

try {
  await ensureAuthenticated({ interactive: true })
  debug("Navigator authentication is ready")
  navigatorUpdates.start()
} catch (error) {
  console.error(`[navigator-mcp] Failed to authenticate with Navigator: ${String(error)}`)
  process.exit(1)
}

const workflows = await getWorkflows()
debug(`Loaded ${workflows.length} workflows`)

const skills = await getSkills()
debug(`Loaded ${skills.length} skills`)

if (process.env.MCP_TRANSPORT !== undefined && process.env.MCP_TRANSPORT === "http") {
  startNavigatorHttpServer()
} else {
  debug("Starting navigator-mcp with Stdio transport...")

  const stdioTransport = new StdioServerTransport()

  debug("Ready!")
  const server = await createNavigatorMcpServer()
  await server.connect(stdioTransport)
}
