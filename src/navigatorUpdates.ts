import { getAccessToken, testAuth } from "@/auth.js"
import { NAVIGATOR_BASE } from "@/config.js"
import type { NavigatorEventEnvelope, NavigatorEventMap } from "@/navigatorEvents.js"
import { debug, warn } from "@/utils.js"
import WebSocket from "ws"

type WebSocketLike = Pick<WebSocket, "close" | "on" | "readyState">
type WebSocketFactory = (url: string) => WebSocketLike
type EventPredicate<TEvent> = (event: TEvent) => boolean

interface PendingEventWait<TEvent extends NavigatorEventEnvelope = NavigatorEventEnvelope> {
  classType: string
  predicate: EventPredicate<TEvent>
  resolve: (event: TEvent | null) => void
  timeout: NodeJS.Timeout
}

interface NavigatorUpdatesClientOptions {
  authenticate?: () => Promise<void>
  getToken?: () => Promise<string>
  baseUrl?: string
  socketFactory?: WebSocketFactory
  reconnectDelaysMs?: number[]
}

const DEFAULT_RECONNECT_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 30_000]

export class NavigatorUpdatesClient {
  private readonly authenticate: () => Promise<void>
  private readonly getToken: () => Promise<string>
  private readonly baseUrl: string
  private readonly socketFactory: WebSocketFactory
  private readonly reconnectDelaysMs: number[]
  private readonly pendingWaits = new Set<PendingEventWait>()

  private socket: WebSocketLike | undefined
  private reconnectTimer: NodeJS.Timeout | undefined
  private reconnectAttempt = 0
  private shouldRun = false
  private connecting = false
  private connected = false

  constructor(options: NavigatorUpdatesClientOptions = {}) {
    this.authenticate = options.authenticate ?? (async () => {
      await testAuth()
    })
    this.getToken = options.getToken ?? getAccessToken
    this.baseUrl = options.baseUrl ?? NAVIGATOR_BASE
    this.socketFactory = options.socketFactory ?? ((url) => new WebSocket(url))
    this.reconnectDelaysMs = options.reconnectDelaysMs ?? DEFAULT_RECONNECT_DELAYS_MS
  }

  start(): void {
    if (this.shouldRun) return

    this.shouldRun = true
    void this.connect()
  }

  stop(): void {
    this.shouldRun = false
    this.connected = false
    this.connecting = false

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = undefined
    }

    const socket = this.socket
    this.socket = undefined
    socket?.close()

    for (const pendingWait of this.pendingWaits) {
      this.resolvePendingWait(pendingWait, null)
    }
  }

  isConnected(): boolean {
    return this.connected
  }

  waitForEvent<TClassType extends keyof NavigatorEventMap>(
    classType: TClassType,
    predicate: EventPredicate<NavigatorEventMap[TClassType]>,
    timeoutMs: number,
    options: { signal?: AbortSignal } = {},
  ): Promise<NavigatorEventMap[TClassType] | null> {
    return new Promise((resolve) => {
      const pendingWait: PendingEventWait<NavigatorEventMap[TClassType]> = {
        classType,
        predicate,
        resolve,
        timeout: setTimeout(() => {
          this.resolvePendingWait(pendingWait, null)
        }, timeoutMs),
      }

      this.pendingWaits.add(pendingWait as PendingEventWait)

      if (options.signal?.aborted) {
        this.resolvePendingWait(pendingWait, null)
        return
      }

      options.signal?.addEventListener("abort", () => {
        this.resolvePendingWait(pendingWait, null)
      }, { once: true })
    })
  }

  private async connect(): Promise<void> {
    if (!this.shouldRun || this.connecting || this.socket) return

    this.connecting = true

    try {
      await this.authenticate()
      const token = await this.getToken()
      const url = this.buildWebSocketUrl(token)
      const socket = this.socketFactory(url)
      this.socket = socket

      socket.on("open", () => {
        this.connected = true
        this.connecting = false
        this.reconnectAttempt = 0
        debug("Navigator updates WebSocket connected")
      })

      socket.on("message", (data) => {
        this.handleMessage(data)
      })

      socket.on("error", (error) => {
        debug("Navigator updates WebSocket error:", error)
      })

      socket.on("close", () => {
        if (this.socket === socket) {
          this.socket = undefined
        }

        this.connected = false
        this.connecting = false
        debug("Navigator updates WebSocket disconnected")
        this.scheduleReconnect()
      })
    } catch (error) {
      this.connecting = false
      this.socket = undefined
      warn(`Navigator updates WebSocket connection failed: ${String(error)}`)
      this.scheduleReconnect()
    }
  }

  private scheduleReconnect(): void {
    if (!this.shouldRun || this.reconnectTimer) return

    const delayMs = this.reconnectDelaysMs[Math.min(this.reconnectAttempt, this.reconnectDelaysMs.length - 1)] ?? 30_000
    this.reconnectAttempt += 1

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined
      void this.connect()
    }, delayMs)
  }

  private handleMessage(data: WebSocket.RawData): void {
    const parsed = parseNavigatorEvent(data)
    if (!parsed) return

    debug("Navigator WebSocket event received: ", {
      classType: parsed.classType,
      taskId: "task_id" in parsed ? parsed.task_id : undefined,
      pendingWaits: this.pendingWaits.size
    })

    for (const pendingWait of [...this.pendingWaits]) {
      if (pendingWait.classType !== parsed.classType) continue

      const matched = pendingWait.predicate(parsed)
      debug("Navigator WebSocket waiter evaluated: ", {
        classType: parsed.classType,
        taskId: "task_id" in parsed ? parsed.task_id : undefined,
        matched
      })

      try {
        if (pendingWait.predicate(parsed)) {
          this.resolvePendingWait(pendingWait, parsed)
        }
      } catch (error) {
        debug("Navigator updates event predicate failed:", error)
      }
    }
  }

  private resolvePendingWait<TEvent extends NavigatorEventEnvelope>(
    pendingWait: PendingEventWait<TEvent>,
    event: TEvent | null,
  ): void {
    if (!this.pendingWaits.delete(pendingWait as PendingEventWait)) return

    clearTimeout(pendingWait.timeout)
    pendingWait.resolve(event)
  }

  private buildWebSocketUrl(token: string): string {
    const url = new URL("/api/ws/updates", this.baseUrl)
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
    url.searchParams.set("token", token)
    return url.toString()
  }
}

function parseNavigatorEvent(data: WebSocket.RawData): NavigatorEventEnvelope | null {
  try {
    const text = rawDataToString(data)
    const parsed = JSON.parse(text) as Partial<NavigatorEventEnvelope>

    if (!parsed || typeof parsed.classType !== "string") {
      debug("Navigator updates WebSocket received event without classType")
      return null
    }

    return parsed as NavigatorEventEnvelope
  } catch (error) {
    debug("Navigator updates WebSocket received invalid JSON:", error)
    return null
  }
}

function rawDataToString(data: WebSocket.RawData): string {
  if (Buffer.isBuffer(data)) {
    return data.toString("utf-8")
  }

  if (Array.isArray(data)) {
    return Buffer.concat(data).toString("utf-8")
  }

  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString("utf-8")
  }

  return Buffer.from(data).toString("utf-8")
}

export const navigatorUpdates = new NavigatorUpdatesClient()
