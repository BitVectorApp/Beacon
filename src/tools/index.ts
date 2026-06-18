import type { McpServer } from "@/mcp.js"
import {registerAuthTools} from "./auth/index.js"
import {registerModelTools} from "./models/index.js"

export async function registerTools(server: McpServer): Promise<void> {
  registerAuthTools(server)
  registerModelTools(server)
}
