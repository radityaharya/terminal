package app.terminal.phone.files

import androidx.activity.ComponentActivity
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import app.terminal.phone.PHONE
import app.terminal.phone.draw
import app.terminal.phone.ui.Screen
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.terminal_core.FileEntry

private val NOW = System.currentTimeMillis()

private fun entry(name: String, folder: Boolean = false, size: Long = 4_300, days: Long = 0, at: String = "/home/deploy/app") =
    FileEntry(name, "$at/$name", folder, size.toULong(), NOW / 1000 - days * 86_400 - 300)

private val ENTRIES = listOf(
    entry("src", true, days = 1),
    entry("node_modules", true, days = 12),
    entry(".git", true),
    entry("مجلد الصور", true, days = 40),
    entry(".env", size = 212),
    entry("README.md", size = 5_410, days = 3),
    entry("docker-compose.yml", size = 918),
    entry("deploy.sh", size = 2_204, days = 400),
    entry("backup-2026-12-01-full-database-export-before-the-big-migration-final.tar.gz", size = 48_234_567, days = 29),
    entry("logo.png", size = 88_120, days = 6),
    entry("server.pem", size = 1_704, days = 90),
    entry("data.sqlite", size = 9_000_000)
)

private val FILLED = BrowserState(
    server = "web-01",
    folder = "/home/deploy/app",
    home = "/home/deploy",
    listing = Listing.Filled(ENTRIES)
)

private const val SCRIPT = """#!/bin/sh
# Builds the app and starts it again.
set -eu
cd "$(dirname "$0")"
git pull --ff-only
docker compose build --pull
docker compose up -d --remove-orphans
for service in web worker; do
    echo "waiting for ${'$'}service, which can take a while on a small machine with 1 core"
    sleep 5
done
"""

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class FilesScreensTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun browser(name: String, state: BrowserState) = compose.draw("files-$name") { FilesContent(state, {}) }

    @Test
    fun filled() = browser("filled", FILLED)

    @Test
    fun hidden() = browser("hidden", FILLED.copy(hidden = true, sort = SortBy.Size))

    @Test
    fun deep() = browser(
        "deep-path",
        FILLED.copy(
            server = "a-server-with-a-very-long-name-that-goes-on-and-on.internal.example.com",
            folder = "/srv/www/customers/example.com/releases/2026-12-30T101500Z/public/assets",
            busy = Busy("Uploading holiday-photos.zip, 12.4 MB (2 of 3)…", 1f / 3, cancellable = true)
        )
    )

    @Test
    fun selected() = browser("selected", FILLED.copy(selected = setOf("/home/deploy/app/README.md", "/home/deploy/app/deploy.sh")))

    @Test
    fun picking() = browser("picking", FILLED.copy(folder = "/home/deploy/app", picking = Picking(listOf(ENTRIES[5]), move = false)))

    @Test
    fun empty() = browser("empty", FILLED.copy(listing = Listing.Filled(emptyList())))

    @Test
    fun loading() = browser("loading", BrowserState("web-01"))

    @Test
    fun failed() = browser(
        "failed",
        FILLED.copy(listing = Listing.Failed("Couldn’t open this folder: you don’t have permission for it on this server."))
    )

    @Test
    fun stale() = browser("stale", FILLED.copy(listing = Listing.Filled(ENTRIES, problem = "The connection was lost.")))

    @Test
    fun find() = browser("find", FILLED.copy(search = Search("do")))

    @Test
    fun found() = browser(
        "found",
        FILLED.copy(
            search = Search(
                "conf",
                Search.Deep.Found(
                    listOf(
                        entry("config", true),
                        entry("nginx.conf", at = "/home/deploy/app/config/nginx"),
                        entry("app.conf", at = "/home/deploy/app/src")
                    )
                )
            )
        )
    )

    @Test
    fun add() = browser("sheet-add", FILLED.copy(sheet = FileSheet.Add))

    @Test
    fun view() = browser("sheet-view", FILLED.copy(sheet = FileSheet.View))

    @Test
    fun selectedOne() = browser("selected-one", FILLED.copy(selected = setOf("/home/deploy/app/README.md")))

    @Test
    fun rename() = browser("sheet-rename", FILLED.copy(sheet = FileSheet.Rename(ENTRIES[6])))

    @Test
    fun delete() = browser("sheet-delete", FILLED.copy(sheet = FileSheet.Delete(ENTRIES.drop(4))))

    @Test
    fun path() = browser("sheet-path", FILLED.copy(sheet = FileSheet.PathInput(PathPurpose.GoTo, FILLED.folder)))

    @Test
    fun message() = browser(
        "sheet-message",
        FILLED.copy(
            sheet = FileSheet.Message("Can’t show this", "data.sqlite is 8.6 MB. Files over 2 MB can’t be shown here.", ENTRIES.last())
        )
    )

    private fun editor(name: String, state: EditorState, text: String = state.saved, dirty: Boolean = false) {
        val field = TextFieldState(text)
        compose.draw("editor-$name") {
            Screen("Files", scroll = false, header = false) { EditorContent(state, field, dirty, EditorActions()) }
        }
    }

    @Test
    fun editorKeys() {
        val field = TextFieldState(SCRIPT)
        compose.draw("editor-keys") {
            Screen("Files", scroll = false, header = false) { EditorContent(script, field, true, EditorActions(), keyboard = true) }
        }
    }

    private val script = EditorState("deploy.sh", "/home/deploy/app/deploy.sh", SCRIPT)

    @Test
    fun editorWrapped() = editor("wrapped", script)

    @Test
    fun editorUnwrapped() = editor("unsaved", script.copy(wrap = false), dirty = true)

    @Test
    fun editorReading() = editor("reading", script.copy(reading = true, saved = SCRIPT.repeat(3)))

    @Test
    fun editorFailed() = editor(
        "failed",
        script.copy(save = SaveState.Failed("Couldn’t save deploy.sh: you don’t have permission for it on this server.")),
        dirty = true
    )

    @Test
    fun editorConflict() = editor("conflict", script.copy(save = SaveState.Conflict), dirty = true)

    @Test
    fun editorLeave() = editor("leave", script.copy(askLeave = true), dirty = true)

    private fun finding(name: String, state: EditorState, query: String) {
        val field = TextFieldState(state.saved)
        compose.draw("editor-$name") {
            Screen("Files", scroll = false, header = false) {
                EditorContent(state, field, false, EditorActions(), startFind = query)
            }
        }
    }

    @Test
    fun editorFind() = finding("find", script, "docker")

    @Test
    fun editorFindUnwrapped() = finding("find-unwrapped", script.copy(wrap = false), "machine")

    @Test
    fun editorFindReading() = finding("find-reading", script.copy(reading = true), "service")

    @Test
    fun markdown() = editor(
        "markdown",
        EditorState(
            "README.md",
            "/home/deploy/app/README.md",
            "# Example app\n\nServes **example.com**. Read the [notes](https://example.com).\n\n## Run it\n\n" +
                "- copy `.env.example`\n- start\n\n```\ndocker compose up -d\n```\n\n> Keep the backups.",
            preview = true
        )
    )

    @Test
    fun compare() = compose.draw("files-compare") {
        val old = "server {\n    listen 80;\n    server_name example.com;\n    root /srv/www;\n}".lines()
        val new = "server {\n    listen 443 ssl;\n    server_name example.com www.example.com;\n    root /srv/www;\n}".lines()
        Screen("Files", scroll = false, header = false) {
            CompareContent(Viewer.Compare("/etc/nginx/old.conf", "/etc/nginx/nginx.conf", difference(old, new))) {}
        }
    }

    @Test
    fun picture() {
        val bitmap = android.graphics.Bitmap.createBitmap(800, 600, android.graphics.Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(android.graphics.Color.rgb(90, 140, 200))
        compose.draw("files-picture") {
            Screen("Files", scroll = false, header = false) { PictureContent("logo.png", bitmap.asImageBitmap()) {} }
        }
    }

    @Test
    fun opening() = compose.draw("files-opening") {
        Screen("Files", scroll = false, header = false) { OpeningContent("server.log") {} }
    }
}
