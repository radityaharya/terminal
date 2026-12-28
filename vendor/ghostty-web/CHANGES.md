# Changes to the vendored code

`ghostty-vt.wasm` is unchanged. These are changes to `lib` worth keeping when it is updated.

- `GhosttyTerminal.getModifyOtherKeys()` tells the level a program asked for. The engine records only level 2 (`lib/vt/modify-keys.ts`).
