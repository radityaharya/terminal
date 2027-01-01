# Native app: parity with the desktop app

Every screen and feature of the desktop app needs an equivalent here. The look is
its own: see “Look” in `ARCHITECTURE.md`.

It has been used on a phone, but not every row below was checked there. How each was checked:

- **emulator**: used by hand on an Android 11 x86_64 emulator without hardware acceleration,
  against a real sshd. Too slow there to judge speed or smoothness.
- **shown**: the screen was drawn on the JVM (`app/src/test`) with the real Rust core, and where it
  needs a server, against a real sshd.
- **built**: it compiles, and its Rust has tests where it has Rust. The screen has not been exercised.

| Area | What it has | Checked |
| --- | --- | --- |
| Hosts | Tap to connect, search that connects to `ssh user@host -p port`, groups, recent, live previews of open terminals, open ports, tools, edit, duplicate, delete with Undo, jump host | emulator: quick connect, connect; shown |
| Hosts | Synced hosts go where the computer's ssh config leads, and find their key by fingerprint | tested in Rust |
| Keys | Add from a file or the clipboard, choose per host, copy the public half, delete | emulator: key login; eleven kinds of key tested against sshd; shown |
| Login | First connection, password, passphrase and codes in a sheet; remembered passwords in Android's Keystore | emulator: first connection; shown |
| Terminal | Tabs, arrows that also slide, a panel of shortcuts, symbols and function keys, reconnect in place | emulator: shell, key panel, reconnect after a lost connection; shown |
| Terminal | Nerd Font icons with any font, also as a fallback for your own | emulator |
| Terminal | Scrollback, selection, links, find, sudo password fill | emulator: find, sudo fill; the rest built |
| Terminal | A `localhost` link opens through a forwarded port | built |
| Terminal | A notification keeps sessions connected in the background | emulator: still connected after 90 s away |
| Files | Browse, edit with highlighting, Markdown preview, new file and folder | emulator: browse, find, edit and save, new file; shown |
| Files | Multi-select, move, copy, rename, delete, find, sort, upload, download, pictures, PDF, compare | shown; uploads tested in Rust |
| Docker | Containers by project, images, volumes, networks, logs, actions, shells, Swarm | emulator with a real Docker: list, stop, start, logs; the rest shown with made-up data |
| Monitor | CPU, memory, disks, network, temperatures, processes, systemd services | emulator: overview and processes; services shown with made-up data |
| Zellij | List, attach, panes, resurrect | emulator with Zellij 0.46.2: start, list, end, delete |
| Ports | Open a server's port on the phone | emulator: opened a port; forwarding tested in Rust |
| AI | OpenAI-compatible chat that runs commands you allow | built |
| AI | OpenCode: chat, tool calls, diffs, permissions, earlier sessions, models | shown; needs OpenCode 2.6 like the desktop |
| Sync | Setup by QR or address, passphrase, status, keys, start over | setup screen shown; no bucket was used |
| Settings | Live terminal preview, font, size, cursor, scrollback, appearance, themes and their editor, About | shown |

## Not here

- Line spacing and ligatures: the terminal widget has no setting for them.
- Updates: a new version is downloaded and installed by hand.
- OpenCode: undo and the per-turn change cards, which the desktop does with file snapshots of its own.
- Docker: CPU and memory per container. Monitor: full command lines and older journal pages.
- Left out on purpose, because a phone has nothing for them: local shells, window splits and widths,
  keyboard shortcuts, right-click behaviour, Tabby import (profiles arrive through sync).
