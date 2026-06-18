import type { McpServer } from "@/mcp.js"

export type ToolRegistrar = (server: McpServer) => void | Promise<void>
