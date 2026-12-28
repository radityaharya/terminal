# Changes to the vendored code

`ghostty-vt.wasm` is unchanged. These are changes to `lib` worth keeping when it is updated.

- `GhosttyTerminal.getModifyOtherKeys()` tells the level a program asked for. The engine records only level 2 (`lib/vt/modify-keys.ts`).
- A program that asked for neither the Kitty keyboard protocol nor modifyOtherKeys gets ordinary keys where the engine would send `CSI 27;…~` or `CSI …u`, such as Enter for Shift+Enter (`lib/plain-keys.ts`, used in `lib/surface.ts`).
