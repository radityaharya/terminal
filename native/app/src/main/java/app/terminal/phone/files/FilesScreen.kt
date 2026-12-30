package app.terminal.phone.files

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.Nav
import app.terminal.phone.connection.Connected
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.ArrowLeft
import com.composables.icons.lucide.EllipsisVertical
import com.composables.icons.lucide.File
import com.composables.icons.lucide.FilePlus
import com.composables.icons.lucide.Folder
import com.composables.icons.lucide.FolderPlus
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Search
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.Connection
import uniffi.terminal_core.FileEntry
import uniffi.terminal_core.Opened

/** Folders on the server: browse, open text to edit, look at pictures, find, create, rename, delete. */
@Composable
fun FilesScreen(server: Saved, nav: Nav) {
    var full by remember { mutableStateOf(false) }
    Screen("Files", onBack = nav::back, scroll = false, header = !full) {
        Box(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
            Connected(server) { connection -> Browser(connection, server) { full = it } }
        }
    }
}

/** What is open in the editor, as read from the server. A new `Document` restarts the editor. */
internal data class Document(val path: String, val name: String, val text: String, val version: String)

@Composable
private fun Browser(connection: Connection, server: Saved, onFull: (Boolean) -> Unit) {
    val scope = rememberCoroutineScope()
    var home by remember(server.id) { mutableStateOf<String?>(null) }
    var folder by remember(server.id) { mutableStateOf("") }
    var entries by remember(server.id) { mutableStateOf<List<FileEntry>?>(null) }
    var error by remember(server.id) { mutableStateOf<String?>(null) }
    var opening by remember(server.id) { mutableStateOf(false) }
    var document by remember(server.id) { mutableStateOf<Document?>(null) }
    var picture by remember(server.id) { mutableStateOf<PictureView?>(null) }
    var message by remember(server.id) { mutableStateOf<String?>(null) }
    var searchOpen by remember(server.id) { mutableStateOf(false) }
    var query by remember(server.id) { mutableStateOf("") }
    var hits by remember(server.id) { mutableStateOf<List<FileEntry>?>(null) }
    var menuFor by remember(server.id) { mutableStateOf<FileEntry?>(null) }
    var renaming by remember(server.id) { mutableStateOf<FileEntry?>(null) }
    var deleting by remember(server.id) { mutableStateOf<FileEntry?>(null) }
    var creating by remember(server.id) { mutableStateOf(false) }
    var makingFolder by remember(server.id) { mutableStateOf(false) }
    var copying by remember(server.id) { mutableStateOf<Pair<FileEntry, Boolean>?>(null) }
    var comparing by remember(server.id) { mutableStateOf<FileEntry?>(null) }
    var compared by remember(server.id) { mutableStateOf<Comparison?>(null) }
    var pdf by remember(server.id) { mutableStateOf<Pair<String, ByteArray>?>(null) }

    fun load(at: String) {
        folder = at
        entries = null
        error = null
        hits = null
        scope.launch {
            try {
                val listed = withContext(Dispatchers.IO) { connection.listFolder(at) }
                if (folder == at) entries = listed
            } catch (failed: Exception) {
                if (folder == at) error = failed.message ?: "Couldn’t open this folder."
            }
        }
    }

    fun reopen(path: String) {
        scope.launch {
            opening = true
            try {
                when (val result = withContext(Dispatchers.IO) { connection.openFile(path) }) {
                    is Opened.Text -> document = Document(path, nameOf(path), result.text, result.version)
                    else -> message = "The file changed. Try opening it again."
                }
            } catch (failed: Exception) {
                message = failed.message ?: "Couldn’t open this file."
            } finally {
                opening = false
            }
        }
    }

    LaunchedEffect(server.id) {
        try {
            val at = withContext(Dispatchers.IO) { connection.homeFolder() }
            home = at
            load(at)
        } catch (failed: Exception) {
            error = failed.message ?: "Couldn’t find the home folder."
        }
    }

    /** Runs a change to the folder, says why it didn't happen, and reads the folder again. */
    fun change(taken: String, what: () -> Boolean) {
        scope.launch {
            try {
                if (withContext(Dispatchers.IO) { what() }) load(folder) else message = taken
            } catch (failed: Exception) {
                message = failed.message ?: "The server didn’t do that."
            }
        }
    }

    fun open(entry: FileEntry) {
        if (entry.folder) return load(entry.path)
        if (entry.name.endsWith(".pdf", ignoreCase = true)) {
            scope.launch {
                opening = true
                try {
                    pdf = entry.name to withContext(Dispatchers.IO) { connection.readDocument(entry.path) }
                } catch (failed: Exception) {
                    message = failed.message ?: "Couldn’t open ${entry.name}."
                } finally {
                    opening = false
                }
            }
            return
        }
        scope.launch {
            opening = true
            try {
                when (val result = withContext(Dispatchers.IO) { connection.openFile(entry.path) }) {
                    is Opened.Text -> document = Document(entry.path, entry.name, result.text, result.version)

                    is Opened.Picture -> picture = PictureView(entry.name, result.bytes)

                    is Opened.TooLarge ->
                        message =
                            "${entry.name} is ${sizeText(result.size.toLong())}. Files over 2 MiB can’t be opened here."

                    is Opened.Binary -> message = "${entry.name} is a binary file, so it can’t be shown or edited here."

                    is Opened.Folder -> load(entry.path)

                    is Opened.Special -> message = "${entry.name} isn’t a regular file, so it can’t be opened."

                    is Opened.Missing -> {
                        message = "${entry.name} is no longer there."
                        load(folder)
                    }
                }
            } catch (failed: Exception) {
                message = failed.message ?: "Couldn’t open ${entry.name}."
            } finally {
                opening = false
            }
        }
    }

    fun search() {
        val term = query.trim()
        if (term.isEmpty()) {
            message = "Type a name to find."
            return
        }
        scope.launch {
            try {
                hits = withContext(Dispatchers.IO) { connection.findFiles(folder, term) }
            } catch (failed: Exception) {
                message = failed.message ?: "Couldn’t search this folder."
            }
        }
    }

    val current = document
    val viewing = picture
    val paper = pdf
    val difference = compared
    val covered = current != null || viewing != null || paper != null || difference != null
    LaunchedEffect(covered) { onFull(covered) }
    when {
        paper != null -> PdfScreen(paper.first, paper.second, onClose = { pdf = null })

        difference != null -> CompareScreen(difference, onClose = { compared = null })

        current != null -> Editor(
            connection = connection,
            document = current,
            onClose = { document = null },
            onReload = { reopen(current.path) }
        )

        viewing != null -> PictureScreen(viewing, onClose = { picture = null })

        else -> {
            BackHandler(enabled = folder.isNotEmpty() && folder != "/") {
                if (hits != null) {
                    hits = null
                } else {
                    load(parentPath(folder))
                }
            }
            Column(Modifier.fillMaxSize()) {
                Row(
                    Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(top = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    if (folder.isNotEmpty()) {
                        crumbsOf(folder).forEachIndexed { index, (label, path) ->
                            if (index > 0) Text("›", Modifier.padding(horizontal = 2.dp), style = Type.body, color = colors.mutedForeground)
                            Box(
                                Modifier.heightIn(min = 48.dp).clickable { load(path) }.padding(horizontal = 8.dp),
                                contentAlignment = Alignment.Center
                            ) { Text(label, style = Type.label, color = colors.foreground, maxLines = 1) }
                        }
                    }
                }
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.End) {
                    IconAction(Lucide.Search, "Find by name", { searchOpen = !searchOpen })
                    IconAction(Lucide.FilePlus, "New file", { creating = true })
                    IconAction(Lucide.FolderPlus, "New folder", { makingFolder = true })
                }
                if (searchOpen) {
                    Row(
                        Modifier.fillMaxWidth().padding(bottom = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Field(query, {
                            query = it
                        }, "Name contains", Modifier.weight(1f), options = KeyboardOptions(imeAction = ImeAction.Search))
                        ActionButton("Find", ::search, kind = ButtonKind.Secondary)
                    }
                }
                val shown = hits
                if (shown != null) {
                    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            if (shown.isEmpty()) "Nothing named “${query.trim()}” in this folder." else "${shown.size} found for “${query.trim()}”.",
                            Modifier.weight(1f),
                            style = Type.small,
                            color = colors.mutedForeground
                        )
                        ActionButton("Show folder", { hits = null }, kind = ButtonKind.Outline)
                    }
                }
                error?.let { Notice(it, retry = { load(folder) }) }
                when {
                    opening -> Loading("Opening…")

                    shown == null && entries == null && error == null -> Loading("Loading…")

                    else -> {
                        val list = shown ?: entries.orEmpty()
                        if (list.isEmpty() && error == null) {
                            Empty(if (shown != null) "No matches" else "This folder is empty")
                        } else if (list.isNotEmpty()) {
                            LazyColumn(
                                Modifier.weight(
                                    1f
                                ).fillMaxWidth().clip(
                                    RoundedCornerShape(16.dp)
                                ).background(colors.card).border(1.dp, colors.border, RoundedCornerShape(16.dp))
                            ) {
                                itemsIndexed(list, key = { _, entry -> entry.path }) { index, entry ->
                                    ListRow(
                                        title = entry.name,
                                        subtitle = if (shown != null) entry.path else entryDetail(entry),
                                        icon = if (entry.folder) Lucide.Folder else Lucide.File,
                                        divider = index > 0,
                                        onClick = { open(entry) },
                                        trailing = {
                                            IconAction(Lucide.EllipsisVertical, "Actions for ${entry.name}", { menuFor = entry })
                                        }
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    menuFor?.let { entry ->
        Sheet(onDismiss = { menuFor = null }) {
            Text(entry.name, style = Type.headline, color = colors.foreground, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(entry.path, style = Type.small, color = colors.mutedForeground)
            ActionButton("Rename", {
                menuFor = null
                renaming = entry
            }, Modifier.fillMaxWidth(), ButtonKind.Secondary)
            ActionButton("Copy to…", {
                menuFor = null
                copying = entry to false
            }, Modifier.fillMaxWidth(), ButtonKind.Secondary)
            ActionButton("Move to…", {
                menuFor = null
                copying = entry to true
            }, Modifier.fillMaxWidth(), ButtonKind.Secondary)
            if (!entry.folder) {
                ActionButton("Compare with…", {
                    menuFor = null
                    comparing = entry
                }, Modifier.fillMaxWidth(), ButtonKind.Secondary)
            }
            ActionButton("Delete", {
                menuFor = null
                deleting = entry
            }, Modifier.fillMaxWidth(), ButtonKind.Destructive)
            ActionButton("Cancel", { menuFor = null }, Modifier.fillMaxWidth(), ButtonKind.Outline)
        }
    }

    renaming?.let { entry ->
        var name by remember(entry.path) { mutableStateOf(entry.name) }
        val problem = nameProblem(name)
        Sheet(onDismiss = { renaming = null }) {
            Text("Rename ${entry.name}", style = Type.headline, color = colors.foreground)
            Field(name, { name = it }, "New name")
            problem?.let { Text(it, style = Type.small, color = colors.destructive) }
            ActionButton("Rename", {
                renaming = null
                scope.launch {
                    try {
                        val moved =
                            withContext(Dispatchers.IO) {
                                connection.renameFile(entry.path, childPath(parentPath(entry.path), name.trim()))
                            }
                        if (moved) load(folder) else message = "Something with that name is already there."
                    } catch (failed: Exception) {
                        message = failed.message ?: "Couldn’t rename ${entry.name}."
                    }
                }
            }, Modifier.fillMaxWidth(), enabled = problem == null && name.trim() != entry.name)
            ActionButton("Cancel", { renaming = null }, Modifier.fillMaxWidth(), ButtonKind.Outline)
        }
    }

    deleting?.let { entry ->
        Confirm(
            title = "Delete ${entry.name}?",
            detail = if (entry.folder) "Only an empty folder is deleted. This can’t be undone." else "This can’t be undone.",
            action = "Delete",
            onDismiss = { deleting = null }
        ) {
            scope.launch {
                try {
                    withContext(Dispatchers.IO) { connection.deleteFile(entry.path) }
                    load(folder)
                } catch (failed: Exception) {
                    message = failed.message ?: "Couldn’t delete ${entry.name}."
                }
            }
        }
    }

    if (creating) {
        var name by remember { mutableStateOf("") }
        val problem = nameProblem(name)
        Sheet(onDismiss = { creating = false }) {
            Text("New file", style = Type.headline, color = colors.foreground)
            Text("In $folder", style = Type.small, color = colors.mutedForeground)
            Field(name, { name = it }, "File name")
            problem?.let { Text(it, style = Type.small, color = colors.destructive) }
            ActionButton("Create file", {
                creating = false
                val path = childPath(folder, name.trim())
                scope.launch {
                    try {
                        val made = withContext(Dispatchers.IO) { connection.createFile(path) }
                        if (made) {
                            load(folder)
                            reopen(path)
                        } else {
                            message = "Something with that name is already there."
                        }
                    } catch (failed: Exception) {
                        message = failed.message ?: "Couldn’t create the file."
                    }
                }
            }, Modifier.fillMaxWidth(), enabled = problem == null)
            ActionButton("Cancel", { creating = false }, Modifier.fillMaxWidth(), ButtonKind.Outline)
        }
    }

    if (makingFolder) {
        PathSheet("New folder in $folder", "Folder name", "", "Create folder", ::nameProblem, { makingFolder = false }) { name ->
            change("Something with that name is already there.") { connection.createFolder(childPath(folder, name)) }
        }
    }

    copying?.let { (entry, move) ->
        PathSheet(if (move) "Move ${entry.name}" else "Copy ${entry.name}", "To this path", entry.path, if (move) "Move" else "Copy", {
            pathProblem(it)
        }, {
            copying =
                null
        }) { to ->
            change("Something is already at that path.") {
                if (move) connection.renameFile(entry.path, to) else connection.copyFile(entry.path, to)
            }
        }
    }

    comparing?.let { entry ->
        PathSheet("Compare ${entry.name}", "With the file at", entry.path, "Compare", { pathProblem(it) }, { comparing = null }) { other ->
            scope.launch {
                try {
                    val (old, new) = withContext(Dispatchers.IO) { listOf(entry.path, other).map { connection.openFile(it) } }
                    if (old is Opened.Text && new is Opened.Text) {
                        compared = Comparison(entry.path, other, old.text, new.text)
                    } else {
                        message = "Only two text files can be compared."
                    }
                } catch (failed: Exception) {
                    message = failed.message ?: "Couldn’t read them."
                }
            }
        }
    }

    message?.let { text ->
        Sheet(onDismiss = { message = null }) {
            Text(text, style = Type.body, color = colors.foreground)
            ActionButton("OK", { message = null }, Modifier.fillMaxWidth(), ButtonKind.Secondary)
        }
    }
}

private fun pathProblem(path: String) = if (path.startsWith("/")) null else "Give the whole path, from /."

@Composable
private fun PathSheet(
    title: String,
    label: String,
    start: String,
    action: String,
    problem: (String) -> String?,
    onDismiss: () -> Unit,
    run: (String) -> Unit
) {
    var text by remember { mutableStateOf(start) }
    val wrong = problem(text)
    Sheet(onDismiss = onDismiss) {
        Text(title, style = Type.headline, color = colors.foreground, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Field(text, { text = it }, label)
        wrong?.let { Text(it, style = Type.small, color = colors.destructive) }
        ActionButton(action, {
            onDismiss()
            run(text.trim())
        }, Modifier.fillMaxWidth(), enabled = wrong == null && text.trim() != start)
        ActionButton("Cancel", onDismiss, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}

/** The title bar of the editor and the picture view: a Back arrow, the name, and actions. */
@Composable
internal fun SubBar(title: String, onBack: () -> Unit, actions: @Composable () -> Unit = {}) {
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 4.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconAction(Lucide.ArrowLeft, "Back", onBack)
        Text(
            title,
            Modifier.weight(1f).padding(start = 4.dp),
            style = Type.headline,
            color = colors.foreground,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        actions()
    }
}

/** Why a name can't be used, or null when it can. */
internal fun nameProblem(name: String): String? {
    val trimmed = name.trim()
    return when {
        trimmed.isEmpty() -> "Give it a name."
        trimmed == "." || trimmed == ".." -> "That name isn’t allowed."
        trimmed.contains('/') || trimmed.contains('\u0000') -> "A name can’t contain a slash."
        else -> null
    }
}

/** The path, with each folder above it, from the top down. */
internal fun crumbsOf(path: String): List<Pair<String, String>> {
    val out = mutableListOf("/" to "/")
    var built = ""
    for (part in path.split('/').filter { it.isNotEmpty() }) {
        built += "/$part"
        out += part to built
    }
    return out
}

internal fun childPath(folder: String, name: String) = if (folder.endsWith("/")) folder + name else "$folder/$name"

internal fun parentPath(path: String): String {
    val at = path.trimEnd('/').lastIndexOf('/')
    return if (at <= 0) "/" else path.substring(0, at)
}

private fun nameOf(path: String) = path.trimEnd('/').substringAfterLast('/')

private fun entryDetail(entry: FileEntry): String {
    if (entry.folder) return "Folder · " + dateText(entry.modified)
    return sizeText(entry.size.toLong()) + " · " + dateText(entry.modified)
}

internal fun sizeText(bytes: Long): String = when {
    bytes < 1024 -> "$bytes B"
    bytes < 1024L * 1024 -> String.format(Locale.getDefault(), "%.1f KB", bytes / 1024.0)
    else -> String.format(Locale.getDefault(), "%.1f MB", bytes / (1024.0 * 1024.0))
}

private fun dateText(seconds: Long): String = SimpleDateFormat("d MMM yyyy, HH:mm", Locale.getDefault()).format(Date(seconds * 1000))
