#!/usr/bin/env node

// Don't adjust. This must be the first import: other modules read process.env at load time.
import "dotenv/config"
import { runBrowserAuth, runManualAuth } from "./authCli.js"
import { parseCliCommand } from "./cli.js"
import { warn } from "./utils.js"

try {
  const command = parseCliCommand(process.argv.slice(2))

  if (command.kind === "auth") {
    if (command.manual) {
      await runManualAuth()
    } else {
      await runBrowserAuth()
    }
  } else {
    const { runNavigatorMcpServer } = await import("./server.js")
    if (!await runNavigatorMcpServer()) {
      process.exitCode = 1
    }
  }
} catch (error) {
  warn(`Beacon failed: ${String(error)}`)
  process.exitCode = 1
}
