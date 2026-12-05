import * as fs from "node:fs"
import path from "node:path"
import { NAVIGATOR_BASE, NAVIGATOR_CLIENT_ID } from "./config.js"
import {debug, getFilePathFromConfigFolder, warn} from "./utils.js"
import { randomBytes } from "node:crypto"

const AUTH_CONFIG_FILE = "auth.json"
const ACCESS_TOKEN_SAFETY_MS = 2 * 60 * 1000
const ACCESS_TOKEN_TTL_MS = 58 * 60 * 1000
// Navigator's /api/auth/refresh does not
// (yet) return a refresh_expires_in, so this constant approximates the
// server-side refresh-token window which is currently 30 days at the time of writing.
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000

export interface AuthConfig {
  accessToken: string
  refreshToken: string
  expiresAt: number
  refreshExpiresAt: number
}

export interface TokenPair {
  accessToken: string
  refreshToken: string
  expiresAt: number
  refreshExpiresAt?: number
}

export interface AuthorizationTransaction {
  state: string
  authorizationUrl: string
}

interface NavigatorTokenResponse {
  access_token?: string
  refresh_token?: string
  accessToken?: string
  refreshToken?: string
  expires_in?: number
  refresh_expires_in?: number
  expiresIn?: number
  refreshExpiresIn?: number
}

export enum AuthStatus {
  NOT_AUTHENTICATED = "not_authenticated",
  AUTH_VALID = "auth_valid",
  AUTH_EXPIRED = "auth_expired",
}

export function getAuthConfigFilePath(): string {
  return getFilePathFromConfigFolder(AUTH_CONFIG_FILE)
}

export function getDefaultAuthConfig(): AuthConfig {
  return {
    accessToken: "",
    refreshToken: "",
    expiresAt: 0,
    refreshExpiresAt: 0,
  }
}

export function getCurrentAuthConfig(): AuthConfig {
  const configPath = getAuthConfigFilePath()

  if (!fs.existsSync(configPath)) {
    return getDefaultAuthConfig()
  }

  try {
    return normalizeStoredAuthConfig(JSON.parse(fs.readFileSync(configPath, "utf-8")))
  } catch (error) {
    warn(`Could not load auth config at ${configPath}: ${String(error)}`)
    return getDefaultAuthConfig()
  }
}

export function writeAuthConfig(config: AuthConfig): void {
  const configPath = getAuthConfigFilePath()
  fs.mkdirSync(path.dirname(configPath), { recursive: true })
  fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, { encoding: "utf-8", mode: 0o600 })
  try {
    fs.chmodSync(configPath, 0o600)
  } catch (error) {
    warn(`Could not chmod auth config ${configPath}: ${String(error)}`)
  }
}

export function clearAuthConfig(): void {
  const configPath = getAuthConfigFilePath()
  if (fs.existsSync(configPath)) {
    fs.rmSync(configPath)
  }
}

export function getCurrentAuthStatus(now = Date.now()): AuthStatus {
  return getAuthStatus(getCurrentAuthConfig(), now)
}

export function getAuthStatus(config: AuthConfig, now = Date.now()): AuthStatus {
  if (!config.accessToken || !config.refreshToken) {
    return AuthStatus.NOT_AUTHENTICATED
  }

  if (config.expiresAt - ACCESS_TOKEN_SAFETY_MS > now) {
    return AuthStatus.AUTH_VALID
  }

  if (config.refreshExpiresAt - ACCESS_TOKEN_SAFETY_MS > now) {
    return AuthStatus.AUTH_EXPIRED
  }

  return AuthStatus.NOT_AUTHENTICATED
}

export async function exchangeCodeForTokens(code: string): Promise<AuthConfig> {
  const response = await fetch(`${NAVIGATOR_BASE}/api/auth/login/code`, {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify({ code }),
  })

  if (!response.ok) {
    throw new Error(`Failed to exchange code for tokens: ${response.status} ${response.statusText}: ${await response.text()}`)
  }

  return toAuthConfig(await response.json())
}

export async function refreshTokens(config = getCurrentAuthConfig()): Promise<AuthConfig> {
  if (!config.refreshToken) {
    throw new Error("Cannot refresh Navigator auth: no refresh token is stored")
  }

  if (config.refreshExpiresAt <= Date.now()) {
    throw new Error("Cannot refresh Navigator auth: stored refresh token has expired")
  }

  debug("Refreshing Navigator tokens...")
  const response = await fetch(`${NAVIGATOR_BASE}/api/auth/refresh`, {
    method: "POST",
    headers: {
      ...jsonHeaders(),
      Authorization: `Bearer ${config.refreshToken}`,
    },
  })

  if (!response.ok) {
    throw new Error(`Failed to refresh tokens: ${response.status} ${response.statusText}: ${await response.text()}`)
  }

  const refreshed = toAuthConfig(await response.json(), config)
  writeAuthConfig(refreshed)
  lastSuccessfulRefreshAt = Date.now()
  debug("Navigator tokens refreshed successfully")
  return refreshed
}

export async function ensureAuthenticated(options: { interactive?: boolean } = {}): Promise<AuthConfig> {
  const config = getCurrentAuthConfig()
  const status = getAuthStatus(config)

  if (status === AuthStatus.AUTH_VALID) {
    return config
  }

  if (status === AuthStatus.AUTH_EXPIRED) {
    try {
      return await refreshTokens(config)
    } catch (error) {
      warn(`Navigator token refresh failed: ${String(error)}`)
      if (!options.interactive) throw error
    }
  }

  if (!options.interactive) {
    throw new Error("Navigator authentication is required. Start the MCP server interactively once to complete OAuth.")
  }

  return await performInteractiveLogin()
}

export function createAuthorizationTransaction(): AuthorizationTransaction {
  const state = randomBytes(32).toString("base64url")
  const authorizationUrl = new URL(`${NAVIGATOR_BASE}/auth/login`)
  authorizationUrl.searchParams.set("clientId", NAVIGATOR_CLIENT_ID)
  authorizationUrl.searchParams.set("state", state)

  return {
    state,
    authorizationUrl: authorizationUrl.toString(),
  }
}

export async function completeAuthorizationCallback(
  callbackUrl: string,
  transaction: AuthorizationTransaction,
): Promise<AuthConfig> {
  const callback = new URL(callbackUrl)

  const isLoopbackHost = callback.hostname === "127.0.0.1" || callback.hostname === "localhost"
  if (callback.protocol !== "http:" || !isLoopbackHost || callback.pathname !== "/callback") {
    throw new Error("Authorization callback URL is not a valid Navigator loopback callback")
  }

  const code = getSingleCallbackParameter(callback, "code")
  const state = getSingleCallbackParameter(callback, "state")
  const error = callback.searchParams.get("error")

  if (error) {
    throw new Error(`Login failed: ${error}`)
  }

  if (!code) {
    throw new Error("Authorization callback URL does not contain a code")
  }

  if (!state || state !== transaction.state) {
    throw new Error("State mismatch")
  }

  const authConfig = await exchangeCodeForTokens(code)
  writeAuthConfig(authConfig)
  return authConfig
}

export async function performInteractiveLogin(): Promise<AuthConfig> {
  const { default: open } = await import("open")
  const { waitForOAuthCallback } = await import("./oauth.js")
  const transaction = createAuthorizationTransaction()

  debug("Authentication is not valid. Starting Navigator OAuth flow...")
  await open(transaction.authorizationUrl)
  debug("Attempted to open Navigator OAuth URL. If it does not appear in your browser, copy and paste the following URL: %s", transaction.authorizationUrl)
  const { code } = await waitForOAuthCallback(transaction.state)
  const authConfig = await exchangeCodeForTokens(code)
  writeAuthConfig(authConfig)
  debug("Navigator OAuth completed and tokens were stored")
  return authConfig
}

export async function getAccessToken(): Promise<string> {
  return (await ensureAuthenticated()).accessToken
}

export async function testAuth(): Promise<{ id: number, role_int: number, scopes: string[] }> {
  const { navigatorApiFetch } = await import("./api.js")
  const response = await navigatorApiFetch("/api/user/me")
  return await response.json() as { id: number, role_int: number, scopes: string[] }
}

function jsonHeaders(): Record<string, string> {
  return {
    "Content-Type": "application/json",
    accept: "application/json",
  }
}

function toAuthConfig(raw: unknown, previous?: AuthConfig): AuthConfig {
  const data = raw as NavigatorTokenResponse
  const accessToken = data.access_token ?? data.accessToken
  const refreshToken = data.refresh_token ?? data.refreshToken ?? previous?.refreshToken

  if (!accessToken || !refreshToken) {
    throw new Error(`Navigator token response did not contain expected tokens. Keys: ${Object.keys(Object(raw)).join(", ")}`)
  }

  const now = Date.now()
  const expiresIn = secondsToMs(data.expires_in ?? data.expiresIn)
  const refreshExpiresIn = secondsToMs(data.refresh_expires_in ?? data.refreshExpiresIn)

  return {
    accessToken,
    refreshToken,
    expiresAt: now + (expiresIn ?? ACCESS_TOKEN_TTL_MS),
    // Navigator currently does not return refresh expiry. Keep the existing deadline on refresh-token
    // rotation instead of accidentally shrinking it to an hour; on initial login, assume 30 days.
    refreshExpiresAt: refreshExpiresIn ? now + refreshExpiresIn : previous?.refreshExpiresAt ?? now + REFRESH_TOKEN_TTL_MS,
  }
}

function getSingleCallbackParameter(callback: URL, name: string): string | undefined {
  const values = callback.searchParams.getAll(name)
  if (values.length > 1) {
    throw new Error(`Authorization callback URL contains multiple ${name} parameters`)
  }
  return values[0]
}

function secondsToMs(value: number | undefined): number | undefined {
  if (value === undefined) return undefined
  return value * 1000
}

function normalizeStoredAuthConfig(raw: unknown): AuthConfig {
  const candidate = raw as Partial<AuthConfig>
  return {
    accessToken: typeof candidate.accessToken === "string" ? candidate.accessToken : "",
    refreshToken: typeof candidate.refreshToken === "string" ? candidate.refreshToken : "",
    expiresAt: typeof candidate.expiresAt === "number" ? candidate.expiresAt : 0,
    refreshExpiresAt: typeof candidate.refreshExpiresAt === "number" ? candidate.refreshExpiresAt : 0,
  }
}

// Auth "heartbeat"
// Periodically refreshes the token pair while the MCP server is running, so a
// long-lived Beacon session that goes inactive usage-wise (headless daemons, agent hosts, hospital bedsides...)
// is less likely to end up with a stale token pair. Because Navigator does not return a
// refresh_expires_in on refresh, the refresh-token countdown stored locally is
// just an estimate. It can still fail if that estimate drifts out of sync somehow.
// (once Navigator returns a fresh refresh_expires_in, which is on my TODO for tweak + deploy, toAuthConfig picks it up
// automatically and the countdown becomes precise with zero changes here).
// TODO(Russ): Cleanup this comment once that has been deployed.
const HEARTBEAT_INTERVAL_MS = 45 * 60 * 1000 // access TTL is 60 min, refresh well inside the safety window
const HEARTBEAT_RACE_GUARD_MS = 5 * 60 * 1000 // skip a tick if another code path just refreshed
const REFRESH_ENDGAME_WARN_MS = 48 * 60 * 60 * 1000
const ENDGAME_THRESHOLD_HOURS = [48, 24, 6, 1]
const HEARTBEAT_FAILURE_LOG_STREAK = 4 // warn on 1st failure, then every 4th to prevent excessively spamming STDERR.

let heartbeatTimer: ReturnType<typeof setTimeout> | null = null
let lastSuccessfulRefreshAt = 0
let heartbeatFailureStreak = 0
let lastEndgameThresholdIdx = -1

async function heartbeatTick(): Promise<void> {
  const config = getCurrentAuthConfig()

  if (getAuthStatus(config) === AuthStatus.NOT_AUTHENTICATED) {
    return // no auth yet, the startup auth needs to do onboarding before we can setup a heartbeat
  }

  if (Date.now() - lastSuccessfulRefreshAt < HEARTBEAT_RACE_GUARD_MS) {
    return // ensureAuthenticated just refreshed on-demand; do not race it
  }

  try {
    await refreshTokens(config)
    if (heartbeatFailureStreak > 0) {
      debug(`Navigator auth heartbeat recovered after ${heartbeatFailureStreak} failed attempt(s)`)
    }
    heartbeatFailureStreak = 0
  } catch (error) {
    heartbeatFailureStreak += 1
    if (heartbeatFailureStreak === 1 || heartbeatFailureStreak % HEARTBEAT_FAILURE_LOG_STREAK === 0) {
      warn(`Navigator auth heartbeat refresh failed (${heartbeatFailureStreak} consecutive): ${String(error)}`)
    }
  }

  // Advisory endgame warning: fire once per descending threshold crossing.
  const remainingMs = getCurrentAuthConfig().refreshExpiresAt - Date.now()
  const hoursLeft = remainingMs / (60 * 60 * 1000)
  if (remainingMs >= REFRESH_ENDGAME_WARN_MS) {
    lastEndgameThresholdIdx = -1 // healthy auth (auto refresh later resets the clock), re-arm
    return
  }
  let idx = -1
  for (const [i, threshold] of ENDGAME_THRESHOLD_HOURS.entries()) {
    if (hoursLeft >= threshold) break // thresholds descend, a first miss will end the scan
    idx = i
  }
  if (idx > lastEndgameThresholdIdx) {
    lastEndgameThresholdIdx = idx
    warn(`Navigator refresh token enters endgame: ~${Math.max(0, Math.ceil(hoursLeft))}h of horizon remaining (estimated). Run \`navigator-mcp auth\` interactively to reset it before an offline period strands you.`)
  }
}

function scheduleHeartbeat(delayMs = HEARTBEAT_INTERVAL_MS): void {
  // Recursive setTimeout (not setInterval) so overlapping async ticks are
  // impossible by construction; unref'd so the timer doesn't hold the process
  // open (stdio exit, CLI runs, and tests can all terminate naturally).
  heartbeatTimer = setTimeout(() => {
    void heartbeatTick().finally(() => scheduleHeartbeat())
  }, delayMs)
  heartbeatTimer.unref?.()
}

/** Begin background token upkeep. Safe to call repeatedly; no-op while armed. */
export function startAuthHeartbeat(): void {
  if (heartbeatTimer) return
  heartbeatFailureStreak = 0
  lastEndgameThresholdIdx = -1
  debug(`Navigator auth heartbeat armed (refresh every ${HEARTBEAT_INTERVAL_MS / 60000} min)`)
  scheduleHeartbeat()
}

/** Disarm the heartbeat. Unused timers are unref'd, so this is hygiene, not necessity. */
export function stopAuthHeartbeat(): void {
  if (!heartbeatTimer) return
  clearTimeout(heartbeatTimer)
  heartbeatTimer = null
  debug("Navigator auth heartbeat disarmed")
}