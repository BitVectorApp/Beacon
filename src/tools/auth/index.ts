import type { McpServer } from "@/mcp.js"
import { registerNavigatorAuthStatusTool } from "./navigatorAuthStatus.js"

export function registerAuthTools(server: McpServer) {
  registerNavigatorAuthStatusTool(server)
}
