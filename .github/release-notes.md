This version adds encrypted sync. Profiles, settings, themes and shortcuts stay the same on your computers, through your own Cloudflare R2 bucket. SSH and AI keys only sync if you turn that on. Sync is off until you set it up in Settings, Sync.

If a profile's server was changed on another computer, a restored tab waits for you instead of connecting.

For Linux on 64-bit Intel and AMD computers:

- **Debian, Ubuntu:** `sudo apt install ./terminal_*.deb`
- **Fedora:** `sudo dnf install ./terminal-*.rpm`
- **Others:** install WebKitGTK 4.1 and GTK 3, then `tar -xzf terminal_*.tar.gz -C ~/.local --strip-components=1`

This is an early version. It has only been used on Ubuntu with COSMIC on Wayland.
