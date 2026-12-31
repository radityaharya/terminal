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

The app takes its colours from the terminal's, in `ui/Theme.kt`, so that it and what runs in it are one thing in any theme. No colour is written down elsewhere. Colours that hosts were given are toned to the same strength.

- Lists are plain rows on the page: a name, and one thing about it at the end. At most two things on a screen have an edge (`edged()`): what is open, and where one types
- A state is a block like the terminal's cursor before the name (`Dot`), and a word at the end when something is wrong
- What opens more is a long press, and `…` at the top for the page itself. What one types is at the foot (`SearchBar`)
- Words, not icons, in menus and settings. An icon only where there is no room for a word, such as Back
- A host is known by its `HostBadge`: tinted in a list, solid for where the person is
- Atkinson Hyperlegible for everything, because 0 and O, 1 and l have to differ in names of servers. The terminal's font only for what a terminal says or is told
- Names start 24dp from the edge and what ends a row ends 24dp from it. Rows are 48dp, buttons 52dp
- Radius 14 for buttons, 16 for things with an edge, 24 for sheets
- State is never colour alone: there is a word with it, or a name for a screen reader. Sentences are plain, short and in sentence case

AI and OpenCode are not drawn this way yet: they have its colours and type, and their older layouts.

## Feel

- What is one thing on two screens moves between them (`ui/Morph.kt`)
- What is done most is one tap, in the lower half of the screen. Nothing common hides behind a long press alone
- Show what is known at once and refresh in place. Never blank a list that was filled
- What can be undone is done at once with Undo in a toast. Only what can't be undone asks first, in a sheet
- An error says what happened and has the button that fixes it
- A press that changes something gives a haptic tick
