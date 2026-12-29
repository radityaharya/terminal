# Native app: parity with the desktop app

Every screen and feature of the desktop app needs an equivalent here. The look follows
`radityaharya/command-center` (its `DESIGN.md`), not its features.

State: **done** builds and works as far as it can be checked without a device; **todo** is not started.

| Area | Desktop | Native | State |
| --- | --- | --- | --- |
| Servers | Profiles with groups, icons, colours; search (Palette) | Servers tab | partial: add, edit, delete, connect |
| Servers | Jump hosts, `~/.ssh/config`, several keys | Server form | todo |
| Terminal | Tabs, splits | Sessions that stay open; switcher (no splits on a phone) | partial: one per server |
| Terminal | Scrollback, selection, copy, paste, links | termlib | built, unchecked on a device |
| Terminal | Find in scrollback | Find bar | todo |
| Terminal | Sudo password fill | Prompt above the keys | todo |
| Terminal | Open a `localhost` link through the server (ports) | Port forward, then the browser | todo |
| Terminal | Keep sessions in the background | Foreground service | todo |
| Files | Browse, edit with highlighting, Markdown, pictures, PDF, compare | Files screen per server | todo |
| Files | Find a file by name | Search in Files | todo |
| Docker | Containers, images, volumes, networks, logs, actions, shells | Docker screen per server | todo |
| Swarm | Services, stacks, nodes, secrets, configs, scale, update, roll back | Inside Docker | todo |
| Monitor | CPU, memory, disks, network, temperatures, history, processes, end process | Monitor screen per server | todo |
| Monitor | systemd services: start, restart, stop | Inside Monitor | todo |
| Zellij | List, attach, panes, resurrect | Sessions screen per server | todo |
| AI | OpenAI-compatible chat that runs commands you allow | AI screen | todo |
| AI | OpenCode: edits, diffs, undo, permissions | Inside AI | todo |
| Sync | Encrypted sync, QR join, keys | Settings, Sync | todo |
| Settings | Appearance, themes, import and export | Settings tab | todo |
| Settings | Font, size, weight, ligatures, cursor, scrollback | Settings tab | todo |
| Settings | AI server, model, key | Settings tab | todo |
| Settings | About, updates | Settings tab | todo |

Left out on purpose, because a phone has nothing for them: local shells, window splits and widths,
keyboard shortcuts, right-click behaviour, Tabby import (profiles arrive through sync).
