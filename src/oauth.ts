import http from "node:http"
import { URL } from "node:url"
import { debug, warn } from "./utils.js"

export function waitForOAuthCallback(state: string): Promise<{ code: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        if (!req.url) throw new Error("Request URL is undefined")

        const url = new URL(req.url, "http://127.0.0.1")

        if (url.pathname !== "/callback") {
          res.writeHead(404, { "Content-Type": "text/plain" })
          res.end("Not found")
          return
        }

        const code = url.searchParams.get("code")
        const error = url.searchParams.get("error")
        const receivedState = url.searchParams.get("state")
        debug("OAuth callback received: path=%s hasCode=%s state=%s", url.pathname, Boolean(code), receivedState ?? "<missing>")

        if (error) {
          respondAndReject(server, res, reject, `Login failed: ${error}`)
          return
        }

        if (!code) {
          respondAndReject(server, res, reject, "No code provided")
          return
        }

        if (receivedState !== state) {
          respondAndReject(server, res, reject, "State mismatch")
          debug("State mismatch: received %d, expected %d", receivedState, state)
          return
        }

        res.writeHead(200, { "Content-Type": "text/html" })
        res.end("<h1>Login successful</h1><p>You can now close this tab and return to your MCP client.</p>")
        server.close()
        resolve({ code })
      } catch (err) {
        respondAndReject(server, res, reject, String(err))
      }
    })

    const port = Number(process.env.NAVIGATOR_MCP_OAUTH_PORT ?? process.env.PORT ?? 5555)

    server.on("error", reject)
    server.listen(port, "127.0.0.1", () => {
      if (port !== 5555) {
        warn(`Listening on non-default OAuth callback port ${port} instead of 5555. Navigator must be configured for this redirect URI.`)
      }
      debug(`Waiting for OAuth callback on http://127.0.0.1:${port}/callback`)
    })
  })
}

function respondAndReject(server: http.Server, res: http.ServerResponse, reject: (reason?: unknown) => void, message: string): void {
  res.writeHead(400, { "Content-Type": "text/html" })
  res.end(`<h1>Login failed</h1><p>${escapeHtml(message)}</p>`)
  server.close()
  reject(new Error(message))
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
  })[char] ?? char)
}
