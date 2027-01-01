- **Android:** there is now an app for your phone, with the terminal, files, Docker, the monitor, Zellij and ports on your servers.
- **SSH:** Terminal now has its own SSH client, so the `ssh` program is no longer needed. It follows your ssh config, keys, certificates, agent and known servers, and does port, agent and X11 forwarding.

If a server worked in 0.3.1 and doesn't now, please [open an issue](https://github.com/radityaharya/terminal/issues). The [README](https://github.com/radityaharya/terminal#ssh) lists the few ssh settings that aren't supported.

Terminal 0.3.1 offers this update by itself. From an older version, install it by hand.

For Linux on 64-bit Intel and AMD computers:

- **Debian, Ubuntu:** `sudo apt install ./terminal_*.deb`
- **Fedora:** `sudo dnf install ./terminal-*.rpm`
- **Others:** install WebKitGTK 4.1 and GTK 3, then `tar -xzf terminal_*.tar.gz -C ~/.local --strip-components=1`

For phones with Android 10 or later on arm64, download `terminal-0.4.0-arm64.apk` and open it. It doesn't update itself, and sync hasn't been tried between a phone and a real bucket yet.

This is an early version. On Linux it has only been used on Ubuntu with COSMIC on Wayland.
