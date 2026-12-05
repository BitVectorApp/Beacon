import type { McpServer } from "@/mcp.js"
import {registerAuthTools} from "./auth/index.js"
import {registerModelTools} from "./models/index.js"
import { registerRenderTools } from "@/tools/render/index.js"
import { registerSkillsTools } from "./skills/index.js"
import { registerUserTools } from "@/tools/user/index.js"

export async function registerTools(server: McpServer): Promise<void> {
  registerAuthTools(server)
  registerModelTools(server)
  registerRenderTools(server)
  registerSkillsTools(server)
  registerUserTools(server)
}