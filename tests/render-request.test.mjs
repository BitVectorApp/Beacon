import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"

process.env.XDG_CONFIG_HOME = mkdtempSync(path.join(tmpdir(), "navigator-mcp-render-test-"))
process.env.NAVIGATOR_URL = "https://navigator.test"

const auth = await import("../dist/auth.js")
const { sendRenderRequest } = await import("../dist/tools/render/navigatorRenderRequest.js")

function approvedRequest(id) {
  return {
    id,
    user_id: 1,
    status: "APPROVED",
    raw_parameters_json: {
      model_name: "model",
      prompt: "prompt",
    },
    created_at: new Date(0).toISOString(),
    expires_at: new Date(60_000).toISOString(),
  }
}

function rejectedRequest(id) {
  return {
    ...approvedRequest(id),
    status: "REJECTED",
  }
}

function writeValidAuth() {
  auth.writeAuthConfig({
    accessToken: "access-token",
    refreshToken: "refresh-token",
    expiresAt: Date.now() + 10 * 60 * 1000,
    refreshExpiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
  })
}

test("sendRenderRequest returns WebSocket approval when it arrives before timeout", async () => {
  const originalFetch = globalThis.fetch
  const calls = []
  writeValidAuth()

  const updatesClient = {
    waitForEvent: async (classType) => {
      if (classType !== "render-approval-request-success") return new Promise(() => {})
      return {
        classType,
        approval_request: approvedRequest("request-1"),
      }
    },
  }

  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method ?? "GET" })
    return new Response(JSON.stringify({
      request_id: "request-1",
      approval_status: "PENDING_APPROVAL",
      approval_delivery_status: "DELIVERED",
      expires_at: new Date(60_000).toISOString(),
    }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  }

  try {
    const result = await sendRenderRequest({ model_name: "model", prompt: "prompt" }, updatesClient)

    assert.equal(result.approvalRequest.id, "request-1")
    assert.equal(result.request_id, "request-1")
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, "https://navigator.test/api/mcp/render-requests")
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("sendRenderRequest returns WebSocket rejection without polling status", async () => {
  const originalFetch = globalThis.fetch
  const calls = []
  writeValidAuth()

  const updatesClient = {
    waitForEvent: async (classType) => {
      if (classType !== "render-approval-request-rejected") return new Promise(() => {})
      return {
        classType,
        approval_request: rejectedRequest("request-rejected"),
      }
    },
  }

  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method ?? "GET" })
    return new Response(JSON.stringify({
      request_id: "request-rejected",
      approval_status: "PENDING_APPROVAL",
      approval_delivery_status: "DELIVERED",
      expires_at: new Date(60_000).toISOString(),
    }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  }

  try {
    const result = await sendRenderRequest({ model_name: "model", prompt: "prompt" }, updatesClient)

    assert.equal(result.approvalRequest.status, "REJECTED")
    assert.equal(result.request_id, "request-rejected")
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, "https://navigator.test/api/mcp/render-requests")
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("sendRenderRequest polls approval status when WebSocket wait times out", async () => {
  const originalFetch = globalThis.fetch
  const calls = []
  writeValidAuth()

  const updatesClient = {
    waitForEvent: async () => null,
  }

  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method ?? "GET" })

    if (String(url).endsWith("/api/mcp/render-requests")) {
      return new Response(JSON.stringify({
        request_id: "request-2",
        approval_status: "PENDING_APPROVAL",
        approval_delivery_status: "DELIVERED",
        expires_at: new Date(60_000).toISOString(),
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }

    return new Response(JSON.stringify(approvedRequest("request-2")), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  }

  try {
    const result = await sendRenderRequest({ model_name: "model", prompt: "prompt" }, updatesClient)

    assert.equal(result.approvalRequest.id, "request-2")
    assert.equal(result.request_id, "request-2")
    assert.deepEqual(calls.map((call) => call.url), [
      "https://navigator.test/api/mcp/render-requests",
      "https://navigator.test/api/mcp/approval-status/request-2",
    ])
  } finally {
    globalThis.fetch = originalFetch
  }
})
