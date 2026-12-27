This version fixes a bug in sync, which 0.2.0 added. The first effort you chose for an AI model could be lost if the connection broke while another computer set one too. If you use sync, update all your computers.

For Linux on 64-bit Intel and AMD computers:

- **Debian, Ubuntu:** `sudo apt install ./terminal_*.deb`
- **Fedora:** `sudo dnf install ./terminal-*.rpm`
- **Others:** install WebKitGTK 4.1 and GTK 3, then `tar -xzf terminal_*.tar.gz -C ~/.local --strip-components=1`

This is an early version. It has only been used on Ubuntu with COSMIC on Wayland.
