export type CliCommand =
  | { kind: "server" }
  | { kind: "auth", manual: boolean }

export function parseCliCommand(args: string[]): CliCommand {
  if (args.length === 0) {
    return { kind: "server" }
  }

  if (args[0] === "auth" && args.length === 1) {
    return { kind: "auth", manual: false }
  }

  if (args[0] === "auth" && args.length === 2 && args[1] === "--manual") {
    return { kind: "auth", manual: true }
  }

  throw new Error("Unknown command. Use `navigator-mcp auth`, `navigator-mcp auth --manual`, or run without arguments to start the MCP server.")
}
