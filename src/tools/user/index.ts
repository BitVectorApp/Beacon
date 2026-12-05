import type { McpServer } from "@/mcp.js";
import { registerUserResourceTools } from "@/tools/user/userResources.js";

export function registerUserTools(server: McpServer) {
  registerUserResourceTools(server)
}