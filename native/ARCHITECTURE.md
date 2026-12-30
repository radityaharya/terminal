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

Tokens are in `ui/Theme.kt`. Radius 6, 12, 14, 16, 24. Padding 16, gaps 8 or 12. Touch targets are at least 48dp. Flat, with borders. `brand` marks one thing per screen. State is never colour alone, there is a word with it. Sentences are plain, short and in sentence case.

## Feel

- What is done most is one tap, in the lower half of the screen. Nothing common hides behind a long press alone
- Show what is known at once and refresh in place. Never blank a list that was filled
- What can be undone is done at once with Undo in a toast. Only what can't be undone asks first, in a sheet
- An error says what happened and has the button that fixes it
- A press that changes something gives a haptic tick
