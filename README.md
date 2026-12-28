# Terminal

A terminal for Linux with tabs, splits and saved SSH servers. Built with Tauri, React and Ghostty's terminal core.

![A terminal beside the file that was opened from it, with saved servers on the left](screenshots/files.png)

Click a file name in the output, such as `invoice.py:22`, and it opens beside the terminal at that line, ready to edit and save. Ctrl+Shift+G opens any file below the terminal's folder by name.

## What's in it

- Tabs on top or in a sidebar, and split panes
- Saved SSH servers with jump hosts, using your existing `~/.ssh/config` and keys
- Fills in your sudo password when you press Enter, also on servers
- Click a `localhost` link on a server to open its page in your own browser
- Custom themes and shortcuts
- Encrypted sync between your computers
- Import from Tabby

### Docker and Swarm

Containers, images, volumes, logs and shells. On a swarm manager you also get services, stacks and nodes, one log for all replicas, and buttons to scale, update or roll back.

![A swarm service with its three replicas and their log](screenshots/swarm.png)

### Zellij

Sessions on this computer and on the servers you're connected to, in one list. Attach in a tab or a split, or bring back one that ended.

![A Zellij session on a server, beside the list of sessions](screenshots/zellij.png)

### OpenCode

Runs the [OpenCode](https://opencode.ai) you already have, with your own models and settings, in the folder you're in. You see each edit, and it asks before it runs a command if your OpenCode settings say so. Without OpenCode, the sidebar works with any OpenAI-compatible API.

![OpenCode shows its edit and asks before it runs the tests](screenshots/opencode.png)

### Monitor

CPU, memory, disk, network and processes. Like Docker, it follows the server you're connected to, or stays pinned to one.

![The monitor at its full width](screenshots/monitor.png)

### Search

`Ctrl+Shift+E` finds any open tab or saved server.

![Search over tabs and servers](screenshots/search.png)

The screenshots are from the app itself. The servers, the monitor's numbers and the model's replies are made up.

## Install

Download a package from [Releases](https://github.com/radityaharya/terminal/releases). They are for 64-bit Intel and AMD computers. The latest one, 0.2.1, doesn't have opening files, Swarm, Zellij, OpenCode, sudo passwords, `localhost` links or pinning yet. For those, [build it yourself](#build-it-yourself).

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
| `Ctrl+Shift+K` | Zellij |

You can change them in Settings.

## Status

Early.
It has only been tested on Ubuntu with COSMIC on Wayland, and the built-in AI not yet with a real provider.
Conversations with the built-in AI are kept only until the app closes.
Files of a server open only for one from a saved profile that offers SFTP, saving there can drop a file’s access lists (ACLs), and unsaved changes are lost if the app crashes.
Ctrl+Shift+G lists up to 20,000 files, and on a server only those below a folder it can tell for certain, which needs Linux there.
OpenCode works on this computer and on Linux servers, from version 2.6, and undoing its changes needs git on that machine.
Zellij needs 0.39 or newer, and 0.44 or newer to show a session's tabs and panes or to save it before ending it; going to a single pane needs 0.44.1.
Docker, the monitor and `localhost` links only follow servers opened from a saved profile, and the monitor needs Linux on the server, with systemd to show services.
The monitor shows GPU use only where Linux itself reports it, which NVIDIA’s own driver doesn’t.
Failed-command marks work in zsh, and in shells that send OSC 133.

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
