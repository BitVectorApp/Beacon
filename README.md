# Beacon, the BitVector MCP Server

> [!NOTE]
> Beacon is an experimental utility. There may be sharp edges during the initial release period!

## What is Beacon?

Beacon is a Node.js utility that acts as an MCP server for BitVector, an ecosystem built on top of the [Graydient](https://graydient.ai) generation platform.

It is intended to be used so that your LLMs/Agents/AI Overlords can generate media through the BitVector platform! After setting up Beacon, ask your AI "Generate an image of..." and let it do the rest.

## Requirements
- Node.js (v18 or higher)
- A Graydient account with a paid subscription (Don't already have one? Feel free to show your support by signing up with our referral link [here](https://graydient.ai/?ref=otnjzwu))
- A BitVector account that has already been linked to your Graydient account
  - This can be done by following [the steps in our Wiki here](https://wiki.bitvector.app/getting-started#account-linking-bitvector-graydient)
- An AI client / harness that supports MCP servers (LLM apps, coding agents, chat platforms, etc.)
  - Beacon supports both HTTP transport and `stdio` mode, so it should work with most setups.
  - If you do not already have a client, you can try something like [LibreChat](https://www.librechat.ai/) or [Jan.ai](https://www.jan.ai/) which are cross-platform LLM clients and support a variety of inference providers.
  - Beacon is a great motivator for learning how to self-host your own LLMs too! You don't need some huge model, even something like [Qwen 3.5 9B](https://huggingface.co/unsloth/Qwen3.5-9B-GGUF) works well enough. Learning how to do this though is an exercise left to the reader.
    - Hint: LM Studio is an excellent tool for dipping your toes into the self hosted LLM ecosystem! You'll likely "graduate" out of it at some point, but it does make it quite simple to get into - it supports MCP Servers too!
- You, the human, to approve render requests (see the below "Human-in-the-Loop" section for details)

> [!CAUTION]
> Beacon exposes metadata about Graydient's available models, workflows, and skills from their upstream API, to your LLM. As Graydient is an uncensored service, some metadata might contain NSFW/adult-themed language in them.
> Some inference providers might be more sensitive to this metadata. Be sure to check your inference provider's Terms of Service & Acceptable Use Policy before using Beacon.
> By default, Beacon does not expose *community-flagged* adult-intent metadata, and enabling it requires you to explicitly opt-in via an environmental variable. Since those flags are community-driven however, they are not guaranteed to be accurate or up-to-date.
> BitVector is not responsible for any moderation actions taken by your inference provider due to the visibility of sensitive content.

## Setup

Beacon requires that you authenticate with your BitVector account in order for the MCP server to fully initialize. In order to do this, run the following command:

```bash
npx --allow-git=all github:BitVectorApp/Beacon#v1 auth
```

This will open a browser window for you to authenticate through. Once this has been completed, you will be able to start the MCP server as normal.

Note: If you are running Beacon in a headless environment, you'll need to use the manual authentication flow instead:

```bash
npx --allow-git=all github:BitVectorApp/Beacon#v1 auth --manual
```

With manual mode, the command will output a URL that you can open in a browser to authenticate through. Once you are authenticated, your browser will redirect you back to a page that will likely return your browser's error page.

After hitting this error page, copy the URL from the browser's address bar and paste it into the terminal to complete the authentication process.

> [!NOTE]
> You may be required to authenticate again after an extended period of inactivity. In this case, your AI will tell you to reauthenticate, and you would just follow the same steps as above to complete the process again.

#### Release channels

By adjusting the above command, you can choose the type of build of Beacon you wish to use. You typically should use `v1` which contains most stable release of Beacon, otherwise you can swap out `v1` with:

- `dev`: Latest bleeding-edge changes, this should be not be considered stable, and breaking changes can be introduced at any time.
- Or you can leave off the `#v1` completely which will use the repo's main branch. Typically, anything on the main branch should be considered "relatively stable-ish" and is the safer way to preview new changes.

### Environment Variables

Refer to the `.env.example` file in this repository for a list of available environment variables. The following are the most commonly used ones:

- `MCP_TRANSPORT` - This can be set to either `stdio` (the default), or `http` to change which method Beacon exposes the MCP server on. Some clients may not support `stdio` (browser based clients typically do not support it), in which case you'll want to set this to `http`. In the case of HTTP transport, you'll need to run the server standalone rather than through your normal LLM/Agent harness, such as with `MCP_TRANSPORT=http npx --allow-git=all github:BitVectorApp/Beacon#v1`
- `MCP_HOST` - This can be set to a specific hostname or IP address to bind the MCP server to when in HTTP transport mode (has no effect in `stdio` mode). By default, it will bind to `127.0.0.1` (localhost).
  - Note: When changing the `MCP_HOST` value to any non-loopback value, you will need to set a `MCP_HTTP_BEARER_TOKEN` value to enable authentication, then provide the same token to the client when connecting. Beacon will refuse to start if this value is not set.
- `MCP_PORT` - This can be set to a specific port to bind the MCP server to when in HTTP transport mode (has no effect in `stdio` mode). By default, it will bind to port `3333`.
- `MCP_HTTP_BEARER_TOKEN` - Sets an authentication token to be required when using the `http` transport method. If you change `MCP_HOST` to a non-local value, this **must** be set or else Beacon will refuse to start for safety reasons.
- `BEACON_ALLOW_ADULT_METADATA` - Set this to `1` to allow the MCP server to expose adult-intent metadata (community-flagged content). By default, it is set to `0` (disabled). Be sure that you understand the implications of exposing adult-intent metadata to your LLM before enabling this setting (see the above disclaimer as to why).

### Installation

You'll need to configure your LLM client/harness to use the MCP server. Typically the majority of these will use a `.json` file to configure available servers, but you'll need to double check with your client/harness to be sure.

(Or if your AI client is particularly capable, ask it to read these instructions and configure itself!)

The configuration your client needs depends on the transport mode:

| Mode | What you'll need |
|------|-----------------|
| `stdio` | A command to run Beacon (such as `npx --allow-git=all --yes github:BitVectorApp/Beacon#v1`), plus any environment variables from the above that you wish to change |
| `http` | The server URL (default: `http://127.0.0.1:3333/mcp`) and a bearer token (if `MCP_HOST` is non-loopback) |

Refer to your client's documentation for the exact configuration format (most use a JSON file). Here's a quick example that follows the standard MCP server JSON format:

```json
{
  "mcpServers": {
    "beacon": {
      "command": "npx",
      "args": ["--allow-git=all", "--yes", "github:BitVectorApp/Beacon#v1"]
    }
  }
}
```

Or in the case of running Beacon in HTTP transport mode:

```json
{
  "mcpServers": {
    "beacon": {
      "url": "http://127.0.0.1:3333/mcp",
      "headers": {
        "Authorization": "Bearer Token_Here_If_Set"
      }
    }
  }
}
```

### Agents

There is a general reference skill for agents present in the [docs folder under "beacon-guide"](/docs/beacon-guide/SKILL.md).

## Humans (In The Loop) Required!

Beacon is designed to intentionally require humans (that's you!) to approve render requests, and does not allow AIs to automatically approve/run them without it. Why?

- Primarily: Any renders executed by an AI are still your responsibility, as the owner of the account. You must abide by the BitVector and Graydient Terms of Service, and should not approve any renders that violate these terms.
  - Failure to comply with these terms may result in your BitVector and/or Graydient account being suspended or terminated. "My AI did it!" is not an excuse, and this keeps you accountable for the actions of your own account.
- It prevents abuse - an AI can't accidentally or maliciously spawn 500 render requests. While our rate limiting and abuse prevention is still in place server-side (for obvious reasons), this human-in-the-loop requirement adds an extra layer of protection and ensures that you're always aware of what is being generated with your account.
- Account sharing prevention: Sorry! Beacon is not intended for you to connect to an agent that is not operated by you (or by multiple users), and should not be used to share your account with others. Account sharing is strictly prohibited by both BitVector and Graydient's Terms of Service.
  - You are however free to show your friends the power of BitVector and Graydient, then push them to sign up for their own accounts and tell them how to use Beacon themselves! (Wink wink)

(Should you actually want full automation, Graydient does offer an API for their Pro Plus plans, which you could use to fully automate renders. While this is outside our scope, we'd still advise that you ensure that you're using the API in a safe and responsible manner!)

When your AI submits a render request, you will need to approve the request from either:

- Spyglass, our web client, on the [approvals page](https://spyglass.bitvector.app/approvals)
- Or, if you do not have Spyglass open, our "Vector" bot can DM you to approve the request (so long as you have a Discord account connected of course!)

After your agent submits a render request, Beacon will automatically "hold" for 25 seconds to give you a chance to approve the request. If you do not approve within 25 seconds, your AI should advise you to go approve the request and acknowledge once that is complete (it will then automatically resume checking for results).

If you do not approve the request at all within 5 minutes, it will automatically be rejected and your AI will need to submit the request again.

## Cache and Config Data

Beacon will automatically cache metadata for Models, Workflows, and Skills. This data is automatically refreshed after 5 hours (after your AI has requested said data). It is stored locally wherever Beacon is running at the following paths depending on your operating system:

- **Windows**: `%LOCALAPPDATA%\navigator-mcp`
- **macOS**: `~/Library/Caches/navigator-mcp`
- **Linux**: `$XDG_CACHE_HOME/navigator-mcp` (or `~/.cache/navigator-mcp` if `$XDG_CACHE_HOME` is not set)

You may remove these files at any time, and Beacon will automatically recreate them as needed.

Config data (currently that is just `auth.json`) is stored in your operating system's config directory:

- **Windows**: `%APPDATA%\navigator-mcp`
- **macOS**: `~/Library/Application Support/navigator-mcp`
- **Linux**: `$XDG_CONFIG_HOME/navigator-mcp` (or `~/.config/navigator-mcp` if `$XDG_CONFIG_HOME` is not set)

Deleting these files may have unintended consequences, such as requiring you to re-authenticate with BitVector in the case of the `auth.json` file.

## License

Beacon is licensed under the AGPL-3.0 (SPDX: `AGPL-3.0-only`) license.

## Contributing

Contributions are welcome! However, we request that before putting in any work on the project, please open an issue to check with us to ensure its intended scope and direction are aligned with Beacon's goals (and that we or someone else is not already working on it).

