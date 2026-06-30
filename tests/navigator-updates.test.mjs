import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import test from "node:test"

const { NavigatorUpdatesClient } = await import("../dist/navigatorUpdates.js")

class FakeWebSocket extends EventEmitter {
  readyState = 0

  close() {
    this.emit("close")
  }
}

function approvalEvent(id) {
  return {
    classType: "render-approval-request-success",
    approval_request: {
      id,
      user_id: 1,
      status: "APPROVED",
      raw_parameters_json: {
        model_name: "model",
        prompt: "prompt",
      },
      created_at: new Date(0).toISOString(),
      expires_at: new Date(60_000).toISOString(),
    },
  }
}

async function waitFor(assertion, timeoutMs = 1000) {
  const startedAt = Date.now()

  while (Date.now() - startedAt < timeoutMs) {
    const result = assertion()
    if (result) return result
    await new Promise((resolve) => setTimeout(resolve, 5))
  }

  assert.fail("Timed out waiting for condition")
}

test("waitForEvent resolves matching Navigator events", async () => {
  const sockets = []
  const client = new NavigatorUpdatesClient({
    authenticate: async () => undefined,
    getToken: async () => "jwt-token",
    baseUrl: "https://navigator.test",
    socketFactory: (url) => {
      const socket = new FakeWebSocket()
      sockets.push({ socket, url })
      return socket
    },
  })

  client.start()
  const firstSocket = await waitFor(() => sockets[0])

  assert.equal(firstSocket.url, "wss://navigator.test/api/ws/updates?token=jwt-token")

  const eventPromise = client.waitForEvent(
    "render-approval-request-success",
    (event) => event.approval_request.id === "req-1",
    100,
  )

  firstSocket.socket.emit("message", JSON.stringify(approvalEvent("req-2")))
  firstSocket.socket.emit("message", "{")
  firstSocket.socket.emit("message", JSON.stringify(approvalEvent("req-1")))

  const event = await eventPromise
  assert.equal(event.approval_request.id, "req-1")

  client.stop()
})

test("waitForEvent resolves null on timeout", async () => {
  const client = new NavigatorUpdatesClient({
    authenticate: async () => undefined,
    getToken: async () => "jwt-token",
    socketFactory: () => new FakeWebSocket(),
  })

  const event = await client.waitForEvent(
    "render-approval-request-success",
    () => true,
    5,
  )

  assert.equal(event, null)
})

test("client reconnects and authenticates before each connection", async () => {
  const sockets = []
  let authenticateCount = 0
  let tokenCount = 0
  const client = new NavigatorUpdatesClient({
    authenticate: async () => {
      authenticateCount += 1
    },
    getToken: async () => `jwt-${++tokenCount}`,
    baseUrl: "http://navigator.test",
    reconnectDelaysMs: [1],
    socketFactory: (url) => {
      const socket = new FakeWebSocket()
      sockets.push({ socket, url })
      return socket
    },
  })

  client.start()
  const firstSocket = await waitFor(() => sockets[0])
  firstSocket.socket.emit("open")
  firstSocket.socket.emit("close")

  const secondSocket = await waitFor(() => sockets[1])

  assert.equal(authenticateCount, 2)
  assert.equal(firstSocket.url, "ws://navigator.test/api/ws/updates?token=jwt-1")
  assert.equal(secondSocket.url, "ws://navigator.test/api/ws/updates?token=jwt-2")

  client.stop()
})
