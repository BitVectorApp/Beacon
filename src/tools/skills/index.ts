import type { McpServer } from "@/mcp.js";
import { registerSkillListTool } from "./skill_list.js";
import { registerSkillViewTool } from "./skill_view.js";

export function registerSkillsTools(server: McpServer) {
  registerSkillListTool(server);
  registerSkillViewTool(server);
}