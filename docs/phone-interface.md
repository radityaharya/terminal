# Mobile terminal: audit and progress

Goal: the Android app feels like a native terminal, driven by one thumb. Desktop stays as it was.

Measured in Chromium (the engine of Android's web view) with a fake Rust side and made-up servers, at 375×667, 390×844, 844×390, and 390×470 for an open keyboard.

## Findings, worst first

| # | Offence | Evidence (before) | Status |
|---|---|---|---|
| 1 | A swipe can't scroll history, and opens the keyboard instead | swipe of 450px: top rows unchanged, focus moved to the terminal's textarea | fixed: scrolls with momentum, tap still types, full-screen programs get arrows |
| 2 | Status bar drawn over the app's buttons | screenshot from a phone: clock over "+", battery over "×" | fixed, NOT CHECKED (REQUIRES PHYSICAL DEVICE) |
| 3 | Two fingers zoom the whole app | scale 5.00 | fixed: 1.00; web view zoom off too |
| 4 | Settings goes blank on current Chromium | `destroy is not a function` | fixed |
| 5 | 13 tabs squeezed into slivers | each 16–18px wide | fixed: one bar with the tab in front, its place (1/12) and the switcher |
| 6 | Desktop minimise, maximise and close buttons on a phone | three 32px buttons in the top bar; "×" quits | fixed: gone on the phone; Close tab is in the menu, set apart |
| 7 | Tool rail takes a column of the terminal | 48px of 390, so 37 columns | fixed: tools are in the menu and take the whole screen; 37 → 46 columns |
| 8 | Key row is half off-screen, keys are small | "→" and "↑" clipped, 32px high | fixed: 44px keys in a row that scrolls |
| 9 | No Ctrl or Alt to hold for the next key; no `/ - \| ~` | only fixed ^C ^D ^Z ^R | fixed: Ctrl and Alt hold for one key; `/ - \| ~` added; arrows follow the cursor mode |
| 10 | Tapping a key with the keyboard closed opens it | focus moves to the textarea | fixed: keys leave the keyboard as it was |
| 11 | Keyboard shortcuts advertised on a phone | "Ctrl Shift Z", "Alt 1", "Enter" | fixed: hints hidden on the phone |
| 12 | Frames around the terminal waste rows and columns | 16px side padding inside an 8px-inset rounded card | fixed: terminal runs edge to edge; 36 rows, 18 with the keyboard up |
| 13 | Buttons under 44px | 11 on the empty screen alone | fixed on the terminal, empty, connecting and error screens; other screens not yet measured |
| 14 | Landscape shows few rows | 13 rows | fixed: no top bar sideways, tabs and menu sit in the key row; 14 → 16 rows |
| 15 | The switcher opens with a "Enter lists the files here" footer and file search first | screenshot | fixed with 17 |
| 16 | No way to select or copy terminal text by touch | a drag scrolls; selection is mouse only | fixed: long press selects a word, drag extends; Copy, Paste, Select all. A long press no longer pastes |
| 17 | Switcher is a desktop dialog: search on top raises the keyboard, list floats mid-screen | screenshot | fixed: bottom sheet, search at the bottom, keyboard only when tapped, close button per tab |
| 18 | Soft keyboard may hold letters back until a word is done (composition) | not reproducible here | NOT CHECKED (REQUIRES PHYSICAL DEVICE) |
| 19 | Docker, AI, Monitor, Zellij, file views and the other settings pages | not audited at phone size | open |
| 20 | Menu was a desktop dropdown; Back left the app; Settings a strip of tabs scrolling sideways | | fixed: bottom sheets, Back closes what is open, Settings is a list you drill into |

## Scores (out of 10)

| Screen | Before | Now | What holds it back |
|---|---|---|---|
| Typing, keyboard open | 4 | 7 | 18, unseen on a device |
| Reading scrollback | 2 | 8 | momentum unfelt on a device |
| Tabs and switcher | 3 | 8 | no swipe between tabs |
| Empty | 5 | 8 | |
| Connection error | 5 | 7 | wraps hard, three buttons in a row |
| Settings | 2 | 7 | subpages are the desktop forms |
| Landscape | 4 | 8 | |
| Light theme | 5 | 7 | same as dark |

## Not checked (requires a physical device)

Real soft-keyboard motion and insets, gesture-navigation conflicts, camera preview for QR scanning, backgrounding and resuming with live SSH sessions, haptics.

## Backlog (not part of this work)

- Font size by pinching.
- System bar colour that follows the app's theme when it differs from the system's.

## Never again

- Every screen is checked for desktop assumptions: window controls, hover-only actions, shortcut hints, mouse- and wheel-only handlers.
- The page never zooms; `MainActivity` owns insets, so no CSS guesses at bar heights.
- Don't return a call's result from a one-line effect.
- On a phone, what opens over the terminal is a sheet or a page, and Back closes it (`useBack`).
- A right click is a long press there; it must never type anything.
