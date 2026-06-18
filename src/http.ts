import http from "node:http"
import { StreamableHTTPServerTransport, type Transport } from "@/mcp.js"
import {createNavigatorMcpServer} from "./index.js"
import {debug} from "./utils.js"

const host = process.env.MCP_HOST ?? "127.0.0.1"
const port = Number(process.env.MCP_PORT ?? "3333")
const path = process.env.MCP_PATH ?? "/mcp"
const corsOrigin = process.env.MCP_CORS_ORIGIN ?? "*"
const corsAllowHeaders = process.env.MCP_CORS_HEADERS ?? [
  "Content-Type",
  "Accept",
  "Authorization",
  "MCP-Protocol-Version",
  "Mcp-Session-Id",
  "Last-Event-ID"
].join(", ")

function setCorsHeaders(res: http.ServerResponse) {
  res.setHeader("Access-Control-Allow-Origin", corsOrigin)
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
  res.setHeader("Access-Control-Allow-Headers", corsAllowHeaders)
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id, MCP-Session-Id")
  res.setHeader("Vary", "Origin")
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown) {
  setCorsHeaders(res)
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(payload))
}

const httpServer = http.createServer(async (req, res) => {
  setCorsHeaders(res)

  const requestUrl = new URL(req.url ?? "/", `http://${req.headers.host ?? `${host}:${port}`}`)

  if (requestUrl.pathname !== path) {
    res.writeHead(404).end("Not found")
    return
  }

  if (req.method === "OPTIONS") {
    res.writeHead(204).end()
    return
  }

  if (req.method !== "POST") {
    sendJson(res, 405, {
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Method not allowed"
      },
      id: null
    })
    return
  }

  let bodyText = ""
  req.on("data", chunk => {
    bodyText += chunk
  })

  req.on("end", async () => {
    let transport: StreamableHTTPServerTransport | undefined
    let mcpServer: Awaited<ReturnType<typeof createNavigatorMcpServer>> | undefined

    try {
      const body = bodyText ? JSON.parse(bodyText) : undefined

      transport = new StreamableHTTPServerTransport()

      mcpServer = await createNavigatorMcpServer()
      // SDK 1.29.0's StreamableHTTPServerTransport accessor typings conflict with
      // Transport's optional callback properties when exactOptionalPropertyTypes is enabled.
      // Runtime shape is compatible; keep this local cast until the SDK types line up.
      await mcpServer.connect(transport as unknown as Transport)
      await transport.handleRequest(req, res, body)
    } catch (error) {
      debug("HTTP transport error:", error)

      if (!res.headersSent) {
        sendJson(res, 500, {
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: "Internal server error"
          },
          id: null
        })
      }
    } finally {
      await transport?.close().catch(() => undefined)
      await mcpServer?.close().catch(() => undefined)
    }
  })
})

export function startNavigatorHttpServer() {
  httpServer.listen(port, host, () => {
    debug(`[navigator-mcp] Streamable HTTP listening at http://${host}:${port}${path}`)
  })
}
