# How the Android app is built

Kotlin and Compose over the Rust core. `./check.sh` formats, compiles and lints. `./check.sh test` runs the tests and draws the screens into `app/build/screens`.

## Layers

| Where | What |
| --- | --- |
| `core/` | Rust. Logs in, runs things on servers, keeps settings, keys and sync. Kotlin never parses what a server printed |
| `AppGraph` | What lives as long as the app: settings, servers, sessions, connections. Made once in `TerminalApp`. No other globals |
| `<Feature>ViewModel` | State and calls of one screen. Made with `graphViewModel { FeatureViewModel(it, …) }` |
| `<Feature>Screen` | Gets the view model, collects its state, passes both down. No logic |
| `<Feature>Content` | Stateless: takes state and callbacks. This is what the screenshot tests draw |
| `ui/` | The parts all screens are made of. Look here before making one |

## Rules

- State is one immutable `data class` or `sealed interface` in a `StateFlow`, collected with `collectAsStateWithLifecycle`. Loading, empty, failed and filled are states, not booleans side by side
- The core blocks. Call it in `viewModelScope` on `Dispatchers.IO`, never in a composable and never on the main thread
- Catch `CoreException`, whose message is a sentence for the person. Let `CancellationException` through
- A list has stable keys and is lazy when a server decides its length
- State that must survive a rotation is in the view model or `rememberSaveable`. Secrets are in neither: only `remember`
- One screen, one file. Split a file past 300 lines, by part of the screen
- Names say what something is. Comments say why, in plain short sentences, and only where the code can't
- No `!!` on what a server or the person gave, no `runCatching` around more than the call that can fail, no dead code

## Look

One surface: the app takes its colours from the terminal's, in `ui/Theme.kt`, so that it and what runs in it are one thing in any theme. No colour is written down elsewhere.

- Three marks carry it: a host's two letters on a tint of its colour (`HostBadge`), a title on a rule (`HostRule`) for what belongs to a host, and highlighted text (`HostTag`) for where you are
- A list row is one line: name, aside, and how long ago. No icons for hosts
- No boxes around lists and no borders. Rows run from edge to edge; a raised tone sets a bar or a sheet apart
- What a machine says, and its address, is in the terminal's font. Names and everything else are in the phone's
- Radius 5 for highlighted text, 8 for keys, 12 for buttons, 20 for groups, 22 for sheets. Touch targets are at least 48dp, keys above the keyboard 44dp wide, or 38dp for the arrows that also slide
- State is never colour alone: there is a word with it, or a name for a screen reader. Sentences are plain, short and in sentence case

Hosts, the terminal and their sheets are drawn this way. The other screens have the colours and still the older cards.

## Feel

- What is one thing on two screens moves between them (`ui/Morph.kt`)
- What is done most is one tap, in the lower half of the screen. Nothing common hides behind a long press alone
- Show what is known at once and refresh in place. Never blank a list that was filled
- What can be undone is done at once with Undo in a toast. Only what can't be undone asks first, in a sheet
- An error says what happened and has the button that fixes it
- A press that changes something gives a haptic tick
