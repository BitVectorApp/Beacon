import assert from "node:assert/strict"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"

process.env.XDG_CONFIG_HOME = mkdtempSync(path.join(tmpdir(), "navigator-mcp-test-"))
process.env.NAVIGATOR_URL = "https://navigator.test"

const auth = await import("../dist/auth.js")
const authCli = await import("../dist/authCli.js")
const cli = await import("../dist/cli.js")
const server = await import("../dist/server.js")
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

test("completeAuthorizationCallback exchanges a matching pasted callback URL", async () => {
  const originalFetch = globalThis.fetch
  const transaction = auth.createAuthorizationTransaction()
  const code = "one-time-code"

  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "https://navigator.test/api/auth/login/code")
    assert.deepEqual(JSON.parse(init.body), { code })
    return new Response(JSON.stringify({ accessToken: "new-access", refreshToken: "new-refresh" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  }

  try {
    const config = await auth.completeAuthorizationCallback(
      `http://127.0.0.1:5555/callback?code=${code}&state=${transaction.state}`,
      transaction,
    )

    assert.equal(config.accessToken, "new-access")
    assert.equal(config.refreshToken, "new-refresh")
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("completeAuthorizationCallback rejects a pasted callback URL with the wrong state", async () => {
  const transaction = auth.createAuthorizationTransaction()

  await assert.rejects(
    auth.completeAuthorizationCallback(
      "http://127.0.0.1:5555/callback?code=one-time-code&state=wrong-state",
      transaction,
    ),
    /State mismatch/,
  )
})

test("completeAuthorizationCallback accepts Navigator's localhost loopback callback", async () => {
  const originalFetch = globalThis.fetch
  const transaction = auth.createAuthorizationTransaction()

  globalThis.fetch = async () => new Response(JSON.stringify({ accessToken: "local-access", refreshToken: "local-refresh" }), {
    status: 200,
    headers: { "content-type": "application/json" },
  })

  try {
    const config = await auth.completeAuthorizationCallback(
      `http://localhost:5555/callback?code=one-time-code&state=${transaction.state}`,
      transaction,
    )
    assert.equal(config.accessToken, "local-access")
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("runBrowserAuth reports success after completing local browser authentication", async () => {
  const output = []
  let loginCalled = false

  await authCli.runBrowserAuth({
    performLogin: async () => {
      loginCalled = true
    },
    write: (message) => output.push(message),
  })

  assert.equal(loginCalled, true)
  assert.deepEqual(output, ["Authentication completed successfully."])
})

test("runManualAuth prints the authorization URL and completes the pasted callback", async () => {
  const output = []
  const transaction = {
    state: "expected-state",
    authorizationUrl: "https://navigator.test/auth/login?state=expected-state",
  }
  let receivedCallbackUrl

  await authCli.runManualAuth({
    createTransaction: () => transaction,
    completeCallback: async (callbackUrl, receivedTransaction) => {
      receivedCallbackUrl = callbackUrl
      assert.equal(receivedTransaction, transaction)
    },
    readCallbackUrl: async () => "http://127.0.0.1:5555/callback?code=one-time-code&state=expected-state",
    write: (message) => output.push(message),
  })

  assert.equal(receivedCallbackUrl, "http://127.0.0.1:5555/callback?code=one-time-code&state=expected-state")
  assert.match(output.join("\n"), /https:\/\/navigator\.test\/auth\/login/)
  assert.match(output.join("\n"), /Authentication completed successfully/)
})

test("parseCliCommand recognizes auth and auth --manual without starting a server", () => {
  assert.deepEqual(cli.parseCliCommand(["auth"]), { kind: "auth", manual: false })
  assert.deepEqual(cli.parseCliCommand(["auth", "--manual"]), { kind: "auth", manual: true })
  assert.deepEqual(cli.parseCliCommand([]), { kind: "server" })
  assert.throws(() => cli.parseCliCommand(["auth", "--unexpected"]), /Unknown command/)
})

test("runNavigatorMcpServer fails fast with non-interactive authentication", async () => {
  let receivedOptions
  const warnings = []

  const started = await server.runNavigatorMcpServer({
    authenticate: async (options) => {
      receivedOptions = options
      throw new Error("Authentication required")
    },
    warn: (message) => warnings.push(message),
  })

  assert.equal(started, false)
  assert.deepEqual(receivedOptions, { interactive: false })
  assert.match(warnings.join("\n"), /navigator-mcp auth/)
})
