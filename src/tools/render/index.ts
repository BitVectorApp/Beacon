import type { McpServer } from "@/mcp.js";
import { registerNavigatorRenderRequest } from "@/tools/render/navigatorRenderRequest.js";

export function registerRenderTools(server: McpServer) {
  registerNavigatorRenderRequest(server)
}
