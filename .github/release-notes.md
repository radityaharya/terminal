- **Updates:** Terminal now looks for new releases on GitHub and can install them. You can turn this off under Settings, Terminal.
- **Tabs:** the right-click menu can close the other tabs, those on one side or all of them, duplicate a tab, copy its folder path and start an ended terminal again.
- **Splits:** a pane can move to a tab of its own, and its program goes on running.
- **Reopening** goes back through the last 50 closed tabs and panes, up from 20.
- **Fixed:** a pinch on the touchpad no longer enlarges the whole window.

0.3.0 can't update itself, so install this version by hand once.

Your settings and sync keep working. Unsaved changes in a file are lost if the app crashes; the other limits are in the [README](https://github.com/radityaharya/terminal#status).

For Linux on 64-bit Intel and AMD computers:

- **Debian, Ubuntu:** `sudo apt install ./terminal_*.deb`
- **Fedora:** `sudo dnf install ./terminal-*.rpm`
- **Others:** install WebKitGTK 4.1 and GTK 3, then `tar -xzf terminal_*.tar.gz -C ~/.local --strip-components=1`

This is an early version. It has only been used on Ubuntu with COSMIC on Wayland.
