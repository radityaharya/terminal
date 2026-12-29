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
| 5 | 13 tabs squeezed into slivers | each 16–18px wide | open |
| 6 | Desktop minimise, maximise and close buttons on a phone | three 32px buttons in the top bar; "×" quits | open |
| 7 | Tool rail takes a column of the terminal | 48px of 390, so 37 columns | open |
| 8 | Key row is half off-screen, keys are small | "→" and "↑" clipped, 32px high | open |
| 9 | No Ctrl or Alt to hold for the next key; no `/ - \| ~` | only fixed ^C ^D ^Z ^R | open |
| 10 | Tapping a key with the keyboard closed opens it | focus moves to the textarea | open |
| 11 | Keyboard shortcuts advertised on a phone | "Ctrl Shift Z", "Alt 1", "Enter" | open |
| 12 | Frames around the terminal waste rows and columns | 16px side padding inside an 8px-inset rounded card | open |
| 13 | Buttons under 44px | 11 on the empty screen alone | open |
| 14 | Landscape shows few rows | 13 rows | open |
| 15 | The switcher opens with a "Enter lists the files here" footer and file search first | screenshot | open |

## Scores (out of 10)

| Screen | Before |
|---|---|
| Typing, keyboard open | 4 |
| Reading scrollback | 2 |
| Tabs and switcher | 3 |
| Empty | 5 |
| Connection error | 5 |
| Settings | 2 |
| Landscape | 4 |
| Light theme | 5 |

## Not checked (requires a physical device)

Real soft-keyboard motion and insets, gesture-navigation conflicts, camera preview for QR scanning, backgrounding and resuming with live SSH sessions, haptics.

## Backlog (not part of this work)

- Font size by pinching.
- System bar colour that follows the app's theme when it differs from the system's.

## Never again

- Every screen is checked for desktop assumptions: window controls, hover-only actions, shortcut hints, mouse- and wheel-only handlers.
- The page never zooms; `MainActivity` owns insets, so no CSS guesses at bar heights.
- Don't return a call's result from a one-line effect.
