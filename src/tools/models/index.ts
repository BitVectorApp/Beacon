import type { McpServer } from "@/mcp.js"
import {registerNavigatorModelDiscovery} from "./navigatorModelDiscovery.js"
import {registerNavigatorWorkflowDiscovery} from "./navigatorWorkflowDiscovery.js"

export function registerModelTools(server: McpServer) {
  registerNavigatorModelDiscovery(server)
  registerNavigatorWorkflowDiscovery(server)
}
