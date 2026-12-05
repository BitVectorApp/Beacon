import { ensureAuthenticated, refreshTokens } from "./auth.js"
import { NAVIGATOR_BASE } from "./config.js"
import { debug } from "./utils.js"

export { NAVIGATOR_BASE } from "./config.js"

export class NavigatorApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly statusText: string,
    public readonly body: string,
  ) {
    super(message)
  }
}

export async function navigatorApiFetch(pathOrUrl: string, init: RequestInit = {}): Promise<Response> {
  const response = await navigatorApiFetchOnce(pathOrUrl, init)

  if (response.status !== 401) {
    return assertOk(response)
  }

  debug("Navigator access token was rejected; refreshing and retrying once...")
  await response.body?.cancel().catch(() => undefined)
  await refreshTokens()

  return assertOk(await navigatorApiFetchOnce(pathOrUrl, init))
}

async function navigatorApiFetchOnce(pathOrUrl: string, init: RequestInit): Promise<Response> {
  const { accessToken } = await ensureAuthenticated()
  const headers = new Headers(init.headers)
  headers.set("Authorization", `Bearer ${accessToken}`)
  headers.set("accept", headers.get("accept") ?? "application/json")
  headers.set("User-Agent", "BitVector navigator-mcp")

  if (init.body !== undefined && !(init.body instanceof FormData) && !headers.has("content-type")) {
    headers.set("content-type", "application/json")
  }

  return await fetch(toNavigatorUrl(pathOrUrl), {
    ...init,
    headers,
  })
}

async function assertOk(response: Response): Promise<Response> {
  if (response.ok) return response

  const body = await response.text()
  throw new NavigatorApiError(
    `Navigator API request failed: ${response.status} ${response.statusText}${body ? `: ${body}` : ""}`,
    response.status,
    response.statusText,
    body,
  )
}

function toNavigatorUrl(pathOrUrl: string): string {
  if (/^https?:\/\//.test(pathOrUrl)) return pathOrUrl
  return `${NAVIGATOR_BASE}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`
}
