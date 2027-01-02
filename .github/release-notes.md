- **New look:** the app has a new font, Atkinson Hyperlegible Next, made so that letters and digits aren't mistaken for each other. Lists and settings have fewer lines around them. The colours are still the ones you know.
- **Servers:** each one now has a small badge with its letters, such as `w1` for web-01. One without a colour of its own gets one from its name.
- **Slate:** a second theme comes with the app, in greys and a softer lime. Choose it under Settings, Appearance. Your own themes stay as they are.

The Android app works and looks as in 0.4.0.

Terminal 0.3.1 and 0.4.0 offer this update by themselves. From an older version, install it by hand.

For Linux on 64-bit Intel and AMD computers:

- **Debian, Ubuntu:** `sudo apt install ./terminal_*.deb`
- **Fedora:** `sudo dnf install ./terminal-*.rpm`
- **Others:** install WebKitGTK 4.1 and GTK 3, then `tar -xzf terminal_*.tar.gz -C ~/.local --strip-components=1`

For phones with Android 10 or later on arm64, download `terminal-0.5.0-arm64.apk` and open it. It doesn't update itself, and sync hasn't been tried between a phone and a real bucket yet.

This is an early version. On Linux it has only been used on Ubuntu with COSMIC on Wayland.
