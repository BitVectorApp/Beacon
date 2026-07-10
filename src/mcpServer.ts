import { McpServer } from "@/mcp.js"
import { registerTools } from "./tools/index.js"

export async function createNavigatorMcpServer(): Promise<McpServer> {
  const server = new McpServer({
    name: "beacon",
    version: "1.0.0",
    websiteUrl: "https://bitvector.app",
    description: "An interface for interacting with BitVector/Navigator APIs, which uses Graydient image/video generation services upstream.",
  })

  await registerTools(server)
  return server
}
