# Your tree from a phone, claude.ai and Claude Duet

Claude on the web, on a phone and in Claude Duet calls tools from Anthropic's servers, so it cannot start a program on your computer.
`ridnia serve` offers the tree over a network instead, to those who have a secret key. You need a computer that is always on, such as
a Raspberry Pi.

```
Claude ── https + key ──▶ tunnel ──▶ ridnia serve (your computer only) ──▶ family.ged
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

Claude needs a public https address on the standard port. Ridnia speaks plain http, so something has to stand in front of it. Do not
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

## 3. Connect Claude

Show the key:

```bash
ridnia key
```

In Claude, open the settings, then **Connectors**, and add a custom connector:

- **URL:** `https://raspberrypi.example.ts.net/mcp`
- **Sign-in:** API key, sent as **Authorization: Bearer**. If that is not offered, choose **No sign-in** and under **Request headers**
  add `authorization` with the value `Bearer `, a space, and the key.

Never put the key in the address. Ridnia does not accept it there, because addresses end up in logs.

**Claude Code** on another computer:

```bash
claude mcp add --scope user --transport http ridnia https://raspberrypi.example.ts.net/mcp --header "Authorization: Bearer YOUR_KEY"
```

**Claude Duet** runs on your Claude account, and Anthropic says that
[connectors set up in Claude carry over](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet). It does not
say so about custom connectors in particular, and Duet is not available in every country.

## Safety

- Whoever has the key can read and change the tree. If it leaks, `ridnia key --new` replaces it at once. Then remove the connector in
  Claude and add it again with the new key.
- Details of people who may be alive are held back here too. `--hide-names` and `--show-living` work as with `ridnia mcp`.
- Ask Claude to confirm before it changes anything: in the settings of the connector, leave the tools that write on "ask".
- Every change can be undone, but keep a copy of the file on another computer as well.
- To shut out everyone but Anthropic on a proxy of your own, allow only its
  [published addresses](https://platform.claude.com/docs/en/api/ip-addresses). All its customers share them, so the key is still needed.
- In a container, give the key as the variable `RIDNIA_KEY`, at least 32 characters long.
