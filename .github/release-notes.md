The largest update so far.

- **Files:** click a file name in the terminal to open it beside it, then edit and save. Works on servers too. Also previews Markdown with diagrams, pictures and PDFs.
- **OpenCode:** use it in the AI sidebar, here or on a server, with undo for its changes.
- **Docker Swarm:** services, stacks, nodes, secrets, configs and networks, with one log for all replicas.
- **Zellij:** see, attach to and manage sessions here and on servers.
- **Monitor:** history, temperatures, a process tree and systemd services.
- **Servers:** fills in your sudo password when you press Enter, and opens a server's `localhost` links in your browser.
- **Side views** can be widened or fill the window, and Docker and the monitor can stay pinned to one server.

Your settings and sync keep working. Unsaved changes in a file are lost if the app crashes; the other limits are in the [README](https://github.com/radityaharya/terminal#status).

For Linux on 64-bit Intel and AMD computers:

- **Debian, Ubuntu:** `sudo apt install ./terminal_*.deb`
- **Fedora:** `sudo dnf install ./terminal-*.rpm`
- **Others:** install WebKitGTK 4.1 and GTK 3, then `tar -xzf terminal_*.tar.gz -C ~/.local --strip-components=1`

This is an early version. It has only been used on Ubuntu with COSMIC on Wayland.
