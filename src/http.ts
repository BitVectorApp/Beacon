import http from "node:http"
import { StreamableHTTPServerTransport, type Transport } from "@/mcp.js"
import {createNavigatorMcpServer} from "./mcpServer.js"
import {debug, warn} from "./utils.js"
import { timingSafeEqual } from "node:crypto"

const host = process.env.MCP_HOST ?? "127.0.0.1"
const port = Number(process.env.MCP_PORT ?? "3333")
const bearerToken = process.env.MCP_HTTP_BEARER_TOKEN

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

function hasValidBearer(req: http.IncomingMessage): boolean {
  if (!bearerToken) return true

  const expected = Buffer.from(`Bearer ${bearerToken}`)
  const supplied = Buffer.from(req.headers.authorization ?? "")
  return (
    supplied.length === expected.length &&
    timingSafeEqual(supplied, expected)
  )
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
      if (!hasValidBearer(req)) {
        sendJson(res, 401, {
          jsonrpc: "2.0",
          error: {
            code: -32001,
            message: "Unauthorized"
          },
          id: null
        })
        return
      }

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
  const isLocal = host === "127.0.0.1" || host === "localhost"
  if (!isLocal && !bearerToken) {
    warn("MCP_HTTP_BEARER_TOKEN is required when MCP_HOST is set to anything other than 127.0.0.1, please either set a token or adjust the host to 127.0.0.1 then restart the server.")
    process.exit(1)
  }
  if (!isLocal) {
    warn("MCP_HOST is set to a non-local host. You do have `MCP_HTTP_BEARER_TOKEN` set which will require requests to be authenticated, however please ensure this is a trusted network, or place it behind a TLS-terminating reverse proxy.")
    warn("Failure to do so could result in your bearer token being leaked, thus defeating the point of having one set.")
  }
  httpServer.listen(port, host, () => {
    debug(`[navigator-mcp] Streamable HTTP listening at http://${host}:${port}${path}`)
  })
}
