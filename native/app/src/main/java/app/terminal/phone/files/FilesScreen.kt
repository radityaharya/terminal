package app.terminal.phone.files

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.terminal.phone.Nav
import app.terminal.phone.graphViewModel
import app.terminal.phone.servers.Saved
import java.io.IOException
import java.io.OutputStream

private const val ANY = "application/octet-stream"

/** Folders on the server: browse, open, find, change, and move files to and from the phone. */
@Composable
fun FilesScreen(server: Saved, nav: Nav) {
    val context = LocalContext.current.applicationContext
    val model = graphViewModel(key = "files-${server.id}") { graph ->
        FilesViewModel(
            server = server.title,
            connect = { graph.connections.get(server) },
            memory = FilesMemory(context.getSharedPreferences("files", Context.MODE_PRIVATE)),
            copy = graph::copy
        )
    }
    val state by model.state.collectAsStateWithLifecycle()
    val viewer by model.viewer.open.collectAsStateWithLifecycle()
    // Also after coming back from a terminal, where files may have changed.
    LaunchedEffect(model) { model.refresh() }

    var downloading by remember { mutableStateOf<FilesEvent.Download?>(null) }
    val saveOne = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument(ANY)) { uri ->
        val entries = downloading?.entries.orEmpty()
        if (uri != null) model.transfers.download(entries) { context.writeTo(uri) }
    }
    val saveMany = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { tree ->
        val entries = downloading?.entries.orEmpty()
        if (tree != null) model.transfers.download(entries) { name -> context.writeTo(context.createIn(tree, name)) }
    }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        model.transfers.upload(uris.map { context.localFile(it) })
    }

    val covering = viewer
    if (covering != null) {
        ViewerScreen(covering, model)
        return
    }
    BackHandler(enabled = state.canGoUp || state.selected.isNotEmpty() || state.search != null || state.picking != null) {
        model.on(FilesEvent.Back)
    }
    FilesContent(
        state = state,
        listState = model.scrollOf(state.folder),
        onLeave = nav::back,
        onEvent = { event ->
            when (event) {
                is FilesEvent.Download -> {
                    downloading = event
                    val files = event.entries.filterNot { it.folder }
                    when (files.size) {
                        0 -> Unit
                        1 -> saveOne.launch(files.first().name)
                        else -> saveMany.launch(null)
                    }
                    model.on(FilesEvent.Show(null))
                }

                FilesEvent.Upload -> {
                    model.on(FilesEvent.Show(null))
                    pick.launch(arrayOf("*/*"))
                }

                is FilesEvent.Replace -> model.transfers.answer(event.replace)

                else -> model.on(event)
            }
        }
    )
}

private fun Context.writeTo(uri: Uri): OutputStream = contentResolver.openOutputStream(uri, "wt") ?: throw IOException("No file")

private fun Context.createIn(tree: Uri, name: String): Uri {
    val folder = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
    return DocumentsContract.createDocument(contentResolver, folder, ANY, name) ?: throw IOException("No file")
}

private fun Context.localFile(uri: Uri): LocalFile {
    var name = uri.lastPathSegment?.substringAfterLast('/') ?: "file"
    var size: Long? = null
    contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
        if (it.moveToFirst()) {
            it.getString(0)?.let { shown -> name = shown.substringAfterLast('/') }
            if (!it.isNull(1)) size = it.getLong(1)
        }
    }
    return LocalFile(name, size) { contentResolver.openInputStream(uri) ?: throw IOException("No file") }
}
