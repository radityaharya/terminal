# Terminal

A terminal for Linux with tabs, splits and saved SSH servers. Built with Tauri, React and Ghostty's terminal core.

![Tabs, saved servers and a split](screenshots/tabs-and-splits.png)

## Features

- Tabs on top or in a sidebar, and split panes
- Saved SSH servers with jump hosts, using your existing `~/.ssh/config` and keys
- Fills in your sudo password when you press Enter, also on servers
- Docker panel: containers, images, volumes, logs and shells
- System monitor: CPU, memory, disk, network and processes
- Docker and the monitor also work on the server you're connected to, and can stay pinned to it
- Click a `localhost` link on a server to open its page in your own browser
- AI sidebar for any OpenAI-compatible API
- Custom themes and shortcuts
- Encrypted sync between your computers
- Import from Tabby

## Screenshots

| | |
| --- | --- |
| ![Search tabs and servers](screenshots/switcher.png) | ![AI asking before it runs a command](screenshots/ai-approval.png) |
| ![System monitor](screenshots/monitor.png) | ![A custom theme](screenshots/theme.png) |

## Install

Download a package from [Releases](https://github.com/radityaharya/terminal/releases). They are for 64-bit Intel and AMD computers.

```sh
sudo apt install ./terminal_*.deb   # Debian, Ubuntu
sudo dnf install ./terminal-*.rpm   # Fedora
```

On other distributions, install WebKitGTK 4.1 and GTK 3, then unpack the `.tar.gz` into `~/.local`:

```sh
tar -xzf terminal_*.tar.gz -C ~/.local --strip-components=1
```

### Build it yourself

You'll need [Bun](https://bun.sh), [Rust](https://rustup.rs) and [Tauri's Linux dependencies](https://v2.tauri.app/start/prerequisites/#linux).

```sh
scripts/install
```

This installs to `~/.local`. Run `scripts/uninstall` to remove it.

## Sync

Settings, Sync keeps profiles, settings, themes and shortcuts the same on your computers. They are encrypted before they leave your computer and stored in your own [Cloudflare R2](https://developers.cloudflare.com/r2/) bucket. You need its address and an API token with Object Read & Write. SSH and AI keys only sync if you turn that on.

Nobody can recover the passphrase. The format is in [docs/sync.md](docs/sync.md), so other apps can take part too.

## Shortcuts

| Keys | Action |
| --- | --- |
| `Ctrl+Shift+T` | New tab |
| `Ctrl+Shift+S` / `Ctrl+Shift+D` | Split right / down |
| `Ctrl+Shift+E` | Search tabs and servers |
| `Ctrl+Shift+P` | All commands |
| `Ctrl+Shift+L` | Last used tab |
| `Ctrl+Shift+I` | AI |
| `Ctrl+Shift+O` | Docker |
| `Ctrl+Shift+M` | Monitor |

You can change them in Settings.

## Status

Early. It has only been tested on Ubuntu with COSMIC on Wayland, and not yet with a real AI provider. Docker, the monitor and `localhost` links only follow servers opened from a saved profile, and the monitor needs Linux on the server. Failed-command marks work in zsh, and in shells that send OSC 133.

In full control mode, the AI can run commands without asking.

## Development

```sh
bun install
bunx tauri dev
bun test src
cd src-tauri && cargo test
```

## License

[MIT](LICENSE). [ghostty-web](vendor/ghostty-web/LICENSE) and [Ghostty](vendor/ghostty-web/LICENSE-Ghostty) are MIT too. The fonts in `public/fonts` are under the SIL Open Font License.
