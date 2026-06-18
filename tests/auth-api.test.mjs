import assert from "node:assert/strict"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"

process.env.XDG_CONFIG_HOME = mkdtempSync(path.join(tmpdir(), "navigator-mcp-test-"))
process.env.NAVIGATOR_URL = "https://navigator.test"

const auth = await import("../dist/auth.js")
const api = await import("../dist/api.js")

function authFile() {
  return path.join(process.env.XDG_CONFIG_HOME, "navigator-mcp", "auth.json")
}

test("getAuthStatus distinguishes valid, refreshable, and unauthenticated configs", () => {
  const now = 1_000_000

  assert.equal(auth.getAuthStatus(auth.getDefaultAuthConfig(), now), auth.AuthStatus.NOT_AUTHENTICATED)
  assert.equal(auth.getAuthStatus({
    accessToken: "access",
    refreshToken: "refresh",
    expiresAt: now + 10 * 60 * 1000,
    refreshExpiresAt: now + 7 * 24 * 60 * 60 * 1000,
  }, now), auth.AuthStatus.AUTH_VALID)
  assert.equal(auth.getAuthStatus({
    accessToken: "access",
    refreshToken: "refresh",
    expiresAt: now - 1,
    refreshExpiresAt: now + 7 * 24 * 60 * 60 * 1000,
  }, now), auth.AuthStatus.AUTH_EXPIRED)
})

test("refreshTokens preserves refresh token deadline when Navigator does not return one", async () => {
  const originalFetch = globalThis.fetch
  const refreshExpiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000
  const previous = {
    accessToken: "old-access",
    refreshToken: "old-refresh",
    expiresAt: Date.now() - 1,
    refreshExpiresAt,
  }
  auth.writeAuthConfig(previous)

  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "https://navigator.test/api/auth/refresh")
    assert.equal(init.headers.Authorization, "Bearer old-refresh")
    return new Response(JSON.stringify({ accessToken: "new-access", refreshToken: "new-refresh" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  }

  try {
    const refreshed = await auth.refreshTokens(previous)
    assert.equal(refreshed.accessToken, "new-access")
    assert.equal(refreshed.refreshToken, "new-refresh")
    assert.equal(refreshed.refreshExpiresAt, refreshExpiresAt)
    assert.equal(JSON.parse(readFileSync(authFile(), "utf-8")).refreshExpiresAt, refreshExpiresAt)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("navigatorApiFetch refreshes on 401 and retries once with the new access token", async () => {
  const originalFetch = globalThis.fetch
  const calls = []
  auth.writeAuthConfig({
    accessToken: "old-access",
    refreshToken: "refresh-token",
    expiresAt: Date.now() + 10 * 60 * 1000,
    refreshExpiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
  })

  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), authorization: new Headers(init.headers).get("authorization") })

    if (String(url).endsWith("/api/demo") && calls.length === 1) {
      return new Response("expired", { status: 401, statusText: "Unauthorized" })
    }

    if (String(url).endsWith("/api/auth/refresh")) {
      return new Response(JSON.stringify({ access_token: "new-access", refresh_token: "new-refresh" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  }

  try {
    const response = await api.navigatorApiFetch("/api/demo")
    assert.deepEqual(await response.json(), { ok: true })
    assert.deepEqual(calls.map((call) => call.authorization), [
      "Bearer old-access",
      "Bearer refresh-token",
      "Bearer new-access",
    ])
  } finally {
    globalThis.fetch = originalFetch
  }
})
