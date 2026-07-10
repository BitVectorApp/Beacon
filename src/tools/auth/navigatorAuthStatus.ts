import type { McpServer } from "@/mcp.js"
import {getCurrentAuthStatus, testAuth} from "@/auth.js"

export function registerNavigatorAuthStatusTool(server: McpServer): void {
  server.registerTool(
    "navigator_auth_status",
    {
      title: "Navigator Auth Status",
      description: "Return the local Navigator auth status and validate the token against /api/user/me. You should call this before using any other BitVector/Beacon/Navigator tools to ensure you and the user are authenticated.",
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: true
      }
    },
    async () => {
      const localStatus = getCurrentAuthStatus()
      const me = await testAuth()

      return {
        content: [{
          type: "text",
          text: JSON.stringify({ localStatus, me }, null, 2)
        }]
      }
    }
  )
}