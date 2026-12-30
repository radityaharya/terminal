package app.terminal.phone.files

import androidx.compose.ui.graphics.vector.ImageVector
import com.composables.icons.lucide.Database
import com.composables.icons.lucide.File
import com.composables.icons.lucide.FileArchive
import com.composables.icons.lucide.FileCode
import com.composables.icons.lucide.FileCog
import com.composables.icons.lucide.FileImage
import com.composables.icons.lucide.FileKey
import com.composables.icons.lucide.FileMusic
import com.composables.icons.lucide.FileTerminal
import com.composables.icons.lucide.FileText
import com.composables.icons.lucide.FileVideo
import com.composables.icons.lucide.Folder
import com.composables.icons.lucide.Lucide
import uniffi.terminal_core.FileEntry

private val KINDS: List<Pair<Set<String>, ImageVector>> by lazy {
    listOf(
        setOf("png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "heic") to Lucide.FileImage,
        setOf("zip", "tar", "gz", "tgz", "bz2", "xz", "zst", "7z", "rar", "deb", "rpm") to Lucide.FileArchive,
        setOf("rs", "kt", "java", "js", "jsx", "ts", "tsx", "go", "c", "h", "cpp", "hpp", "cs", "swift", "py", "rb", "php") to
            Lucide.FileCode,
        setOf("html", "css", "sql", "lua", "dart", "ex", "zig") to Lucide.FileCode,
        setOf("sh", "bash", "zsh", "fish") to Lucide.FileTerminal,
        setOf("json", "toml", "yaml", "yml", "conf", "ini", "env", "xml", "lock", "service", "cfg") to Lucide.FileCog,
        setOf("md", "markdown", "txt", "log", "pdf", "rst", "csv") to Lucide.FileText,
        setOf("pem", "key", "pub", "crt", "cer", "p12", "gpg", "asc") to Lucide.FileKey,
        setOf("db", "sqlite", "sqlite3", "dump") to Lucide.Database,
        setOf("mp4", "mkv", "mov", "webm", "avi") to Lucide.FileVideo,
        setOf("mp3", "flac", "ogg", "wav", "m4a") to Lucide.FileMusic
    )
}

/** The icon of an entry, by its kind. */
internal fun iconOf(entry: FileEntry): ImageVector {
    if (entry.folder) return Lucide.Folder
    val extension = entry.name.substringAfterLast('.', "").lowercase()
    return KINDS.firstOrNull { extension in it.first }?.second ?: Lucide.File
}
