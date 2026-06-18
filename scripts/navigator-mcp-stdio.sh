#!/usr/bin/env bash

# Convenience script to launch Navigator MCP in a dev environment.
# Point your MCP client to this script and it'll launch the client with the correct paths already set.

# Unix only, of course. If you're on Windows, then I'd recommend using http/sse mode instead.

set -euo pipefail

REPO_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "$REPO_ROOT"

exec npm run dev