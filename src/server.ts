import { StdioServerTransport } from "@/mcp.js"
import { ensureAuthenticated, startAuthHeartbeat } from "./auth.js"
import { NAVIGATOR_BASE } from "./api.js"
import { getSkills } from "./cache/skills.js"
import { getWorkflows } from "./cache/workflows.js"
import { startNavigatorHttpServer } from "./http.js"
import { createNavigatorMcpServer } from "./mcpServer.js"
import { navigatorUpdates } from "./navigatorUpdates.js"
import { debug, warn } from "./utils.js"

export interface NavigatorMcpServerOptions {
  authenticate?: typeof ensureAuthenticated
  warn?: (message: string) => void
}

export async function runNavigatorMcpServer(options: NavigatorMcpServerOptions = {}): Promise<boolean> {
  const authenticate = options.authenticate ?? ensureAuthenticated
  const warnUser = options.warn ?? warn

  debug("Starting navigator-mcp...")
  debug(`Using Navigator Base URL: ${NAVIGATOR_BASE}`)

  try {
    await authenticate({ interactive: false })
    debug("Navigator authentication is ready")
  } catch (error) {
    warnUser(`Navigator authentication is required before Beacon can start. Run \`navigator-mcp auth\` for a local browser flow or \`navigator-mcp auth --manual\` for a headless flow. (${String(error)})`)
    return false
  }

  navigatorUpdates.start()
  startAuthHeartbeat()

  const workflows = await getWorkflows()
  debug(`Loaded ${workflows.length} workflows`)

  const skills = await getSkills()
  debug(`Loaded ${skills.length} skills`)

  if (process.env.MCP_TRANSPORT === "http") {
    startNavigatorHttpServer()
    return true
  }

  debug("Starting navigator-mcp with Stdio transport...")
  const stdioTransport = new StdioServerTransport()
  const server = await createNavigatorMcpServer()
  await server.connect(stdioTransport)
  debug("Ready!")
  return true
}
