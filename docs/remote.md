# Your tree from ChatGPT, Claude, a phone and other computers

Apps on the web and on a phone call tools from their own servers, so they cannot start a program on your computer. `ridnia serve`
offers the tree over a network instead, to those you let in. You need a computer that is always on, such as a Raspberry Pi.

```
ChatGPT, Claude, Cursor… ── https ──▶ tunnel ──▶ ridnia serve (your computer only) ──▶ family.ged
```

## 1. Run it

```bash
npm install -g @p1v2/ridnia
```

```bash
ridnia serve --file ~/family.ged
```

The first start makes a secret key in `~/.ridnia-key`, which only you can read. By default Ridnia listens on this computer only, at
`http://127.0.0.1:8765/mcp`. Stop it with Ctrl+C and make it a service, so that it starts with the computer (Linux with systemd):

```bash
mkdir -p ~/.config/systemd/user && cat > ~/.config/systemd/user/ridnia.service <<EOF
[Unit]
Description=Ridnia family tree
[Service]
ExecStart=$(command -v node) $(realpath "$(command -v ridnia)") serve --file $HOME/family.ged
Restart=on-failure
[Install]
WantedBy=default.target
EOF
```

```bash
systemctl --user enable --now ridnia && sudo loginctl enable-linger "$USER"
```

## 2. Give it an https address

Apps need a public https address on the standard port. Ridnia speaks plain http, so something has to stand in front of it. Do not
use `--host 0.0.0.0` with an open port on the router: the key and the tree would travel unprotected.

**Tailscale Funnel** is a good fit. It is encrypted all the way to your computer, and Tailscale
[cannot read what passes](https://tailscale.com/docs/features/tailscale-funnel).

```bash
sudo tailscale funnel --bg 8765
```

It prints an address such as `https://raspberrypi.example.ts.net`. Ridnia is at that address followed by `/mcp`.

A Cloudflare Tunnel or your own reverse proxy works too. Cloudflare decrypts the traffic on its servers, so it could read the tree.

Check from another network that strangers are turned away. This has to print `401`:

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://raspberrypi.example.ts.net/mcp
```

## 3. Connect an app

Give the app the address `https://raspberrypi.example.ts.net/mcp`. There are two ways in, and you need only one.

**Sign in (OAuth).** The app opens a page of your own Ridnia that says who is asking. Type the secret key there once, and the app gets
access of its own, which you can take back without disturbing the others. This is what apps on the web expect:

| App | Where |
|---|---|
| ChatGPT | Add a custom MCP server and choose **OAuth** |
| Claude, Claude Desktop and phone | Settings → **Connectors** → add a custom connector |
| Claude Code | `claude mcp add --transport http ridnia https://…/mcp`, then `claude mcp login ridnia` |
| Others | Look for "MCP server" or "custom connector" and an address |

**Give it the key.** Programs that have a file for their settings can send the key with every request. For Cursor, for example, in
`~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "ridnia": { "url": "https://raspberrypi.example.ts.net/mcp", "headers": { "Authorization": "Bearer ${env:RIDNIA_KEY}" } }
  }
}
```

This command shows the key:

```bash
ridnia key
```

Never choose "no authentication", and never put the key in the address: Ridnia accepts neither.

**Claude Duet** runs on your Claude account, and Anthropic says that
[connectors set up in Claude carry over](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet). It does not
say so about custom connectors in particular, and Duet is not available in every country.

## Who has access

```bash
ridnia apps
```

```bash
ridnia apps --remove chatgpt.com
```

- An app that was not used for 90 days has to ask again.
- If the key leaks, `ridnia key --new` replaces it and shuts out every app and program at once.

## Safety

- **Type the key only on a page at your own address**, and only when you have just started connecting an app. The page shows where the
  access goes. If you do not know that address, do not allow it.
- Whoever has the key, or is let in, can read and change the tree. An app can undo only what was changed through an app,
  and `ridnia history` and `ridnia restore` bring back any state that is kept. Keep a copy of the file on another computer as well.
- Details of people who may be alive are held back here too, also when an app records that somebody has died, until you run
  `ridnia confirm`. `--hide-names` and `--show-living` work as with `ridnia mcp`.
- Each company you let in sees the parts of the tree its AI reads, under its own terms.
- Ridnia makes no network requests, with one exception: when you allow an app that introduces itself by a web address, that address is
  read once to check where the app may be sent back to.
- If the proxy in front does not pass on the name it was called by, give it with `--public-url https://tree.example.com`.
- In a container, give the key as the variable `RIDNIA_KEY`, at least 32 characters long.

For developers: Ridnia is its own OAuth 2.1 authorization server, as described in the
[MCP specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), with PKCE, client ID metadata
documents, dynamic registration, resource indicators and rotating refresh tokens.
