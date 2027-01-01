# Terminal

A terminal for Linux with tabs, splits and saved SSH servers. Built with Tauri, React and Ghostty's terminal core.

![A terminal beside the file that was opened from it, with saved servers on the left](screenshots/files.png)

Click a file name in the output, such as `invoice.py:22`, and it opens beside the terminal at that line, ready to edit and save.

## What's in it

- Tabs on top or in a sidebar, and split panes
- Saved SSH servers with jump hosts, using your existing `~/.ssh/config` and keys
- Fills in your sudo password when you press Enter, also on servers
- Click a `localhost` link on a server to open its page in your own browser
- Custom themes and shortcuts
- Encrypted sync between your computers
- Import from Tabby

### Files

Edit code, preview Markdown with its diagrams, and look at pictures and PDFs, on this computer or on a server. `Ctrl+Shift+G` finds a file by name. If something else changed the file, you can compare both versions before you save.

### Docker and Swarm

Containers, images, volumes, logs and shells. On a swarm manager you also get services, stacks, nodes, secrets, configs and networks. Follow one log for all replicas, and scale, update or roll back a service.

![A swarm service with its three replicas and their log](screenshots/swarm.png)

### Zellij

Sessions on this computer and on the servers you're connected to, in one list. Attach in a tab or a split, go straight to one of its panes, or bring back a session that ended.

![A Zellij session on a server, beside the list of sessions](screenshots/zellij.png)

### OpenCode

Runs the [OpenCode](https://opencode.ai) you already have, with your own models and settings, in a folder here or on a server. You see each edit and can undo it. It asks before it runs a command if your OpenCode settings say so. Without OpenCode, the sidebar works with any OpenAI-compatible API.

![OpenCode shows its edit and asks before it runs the tests](screenshots/opencode.png)

### Monitor

CPU, memory, disks, network, temperatures and processes, with up to an hour of history. It also lists systemd services, which you can start, restart and stop. Like Docker, it follows the server you're connected to, or stays pinned to one.

![The monitor at its full width](screenshots/monitor.png)

### Search

`Ctrl+Shift+E` finds any open tab or saved server.

![Search over tabs and servers](screenshots/search.png)

The screenshots are from the app itself. The servers, the monitor's numbers and the model's replies are made up.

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

Terminal asks GitHub for a newer release every few hours and offers to install it. Turn this off under Settings, About.

## SSH

Terminal has its own SSH client, built on [russh](https://github.com/Eugeny/russh), so servers don't need OpenSSH on this computer. It reads `~/.ssh/config` and `/etc/ssh/ssh_config`, uses your keys, certificates and agent, and checks and adds to `~/.ssh/known_hosts`.

Besides the usual host, user, key and jump host settings, that covers `Match`, `SendEnv` and `SetEnv`, port and socket forwarding, agent and X11 forwarding, Kerberos tickets, host certificates, `RemoteCommand` and your own choice of algorithms. Keys on a security key need OpenSSH's `ssh-agent`, and X11 forwarding needs `xauth`.

It does not do shared connections (`ControlMaster`), as the app already uses one connection for all of a tab's tools, nor `CanonicalizeHostname`, `KnownHostsCommand`, tunnels or host-based logins.

## Android

The Android app is for reaching servers: it opens no shell on the phone itself. A row above the keyboard has Esc, Tab, Ctrl shortcuts and the arrows. To set up sync, scan the QR code that a computer shows under Settings, Sync, then enter the passphrase. Private keys reach the phone through sync; without one, sign in with a password. It can't yet import or export themes, choose folders from a picker or update itself.

It is early: it builds, but it has not been tried on a device. With the Android SDK and NDK installed, and `ANDROID_HOME` and `NDK_HOME` set:

```sh
rustup target add aarch64-linux-android
bunx tauri android init
cp src-tauri/android/MainActivity.kt src-tauri/gen/android/app/src/main/java/app/terminal/
bunx tauri android build --apk --target aarch64
```

### The app with its own screens

[`native/`](native/) is a second Android app, written in Jetpack Compose over the same Rust SSH and sync code, so it has no web view. It needs Android 10 or later on arm64, and is being built up screen by screen: [`native/PARITY.md`](native/PARITY.md) says what it has, and [`native/ARCHITECTURE.md`](native/ARCHITECTURE.md) how it is built. It has not been tried on a physical device.

With the Android SDK and NDK installed, `cargo-ndk`, and `ANDROID_HOME` and `ANDROID_NDK_HOME` set:

```sh
rustup target add aarch64-linux-android
cargo install cargo-ndk --locked --version 4.1.2
native/build-app.sh
```

## Sync

Settings, Sync keeps profiles, settings, themes and shortcuts the same on your computers. They are encrypted before they leave your computer and stored in your own [Cloudflare R2](https://developers.cloudflare.com/r2/) bucket. You need its address and an API token with Object Read & Write. SSH and AI keys only sync if you turn that on.

Nobody can recover the passphrase. The format is in [docs/sync.md](docs/sync.md), so other apps can take part too.

## Shortcuts

| Keys | Action |
| --- | --- |
| `Ctrl+Shift+T` | New tab |
| `Ctrl+Shift+S` / `Ctrl+Shift+D` | Split right / down |
| `Ctrl+Shift+E` | Search tabs and servers |
| `Ctrl+Shift+G` | Open a file |
| `Ctrl+Shift+P` | All commands |
| `Ctrl+Shift+L` | Last used tab |
| `Ctrl+Shift+I` | AI |
| `Ctrl+Shift+O` | Docker |
| `Ctrl+Shift+M` | Monitor |
| `Ctrl+Shift+K` | Zellij |

You can change them in Settings.

## Status

Early. It has only been tested on Ubuntu with COSMIC on Wayland, and the built-in AI not yet with a real provider.

- **Files:** unsaved changes are lost if the app crashes. In a file that mixes Windows and Unix line endings, typing at the end of a line can break that line's ending. `Ctrl+Shift+G` lists up to 20,000 files.
- **Servers:** Docker, the monitor, files and `localhost` links only work for servers opened from a saved profile. Files need SFTP there, and the monitor needs Linux.
- **OpenCode:** needs version 2.6 or newer, here or on a Linux server. Undo needs git on that machine.
- **Built-in AI:** conversations are kept only until the app closes.
- **Zellij:** needs 0.39 or newer. Showing a session's tabs and panes needs 0.44, and going to a single pane needs 0.44.1.
- **Monitor:** services need systemd. NVIDIA's own driver doesn't report GPU use to it.
- **Failed-command marks:** work in zsh, in bash 5.1 or newer started without options, and in shells that send OSC 133.

In full control mode, the AI can run commands without asking.

## Development

```sh
bun install
bunx tauri dev
bun test src
cd src-tauri && cargo test
```

## License

[MIT](LICENSE). [ghostty-web](vendor/ghostty-web/LICENSE) and [Ghostty](vendor/ghostty-web/LICENSE-Ghostty) are MIT too. The fonts in `public/fonts` and the Android app are under the SIL Open Font License; its terminal font is the JetBrains Mono patched by [Nerd Fonts](https://github.com/ryanoasis/nerd-fonts).
