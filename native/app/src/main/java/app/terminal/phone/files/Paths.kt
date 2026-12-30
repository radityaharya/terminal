package app.terminal.phone.files

/** The path, with each folder above it, from the top down, as label and path. */
internal fun crumbsOf(path: String): List<Pair<String, String>> {
    var built = ""
    val parts = path.split('/').filter { it.isNotEmpty() }.map { part ->
        built += "/$part"
        part to built
    }
    return listOf("/" to "/") + parts
}

internal fun childPath(folder: String, name: String) = if (folder.endsWith("/")) folder + name else "$folder/$name"

internal fun parentPath(path: String): String {
    val at = path.trimEnd('/').lastIndexOf('/')
    return if (at <= 0) "/" else path.substring(0, at)
}

internal fun nameOf(path: String) = path.trimEnd('/').substringAfterLast('/').ifEmpty { "/" }

/** The whole path for what was typed or pasted: `~` is the home folder, the rest starts at `folder`. */
internal fun resolvePath(typed: String, folder: String, home: String): String {
    val text = typed.trim()
    val whole = when {
        text == "~" -> home
        text.startsWith("~/") -> childPath(home, text.removePrefix("~/"))
        text.startsWith("/") -> text
        else -> childPath(folder, text)
    }
    val kept = ArrayDeque<String>()
    for (part in whole.split('/')) {
        when (part) {
            "", "." -> Unit
            ".." -> kept.removeLastOrNull()
            else -> kept.addLast(part)
        }
    }
    return "/" + kept.joinToString("/")
}

/** Why a name can’t be used, or null when it can. */
internal fun nameProblem(name: String): String? {
    val trimmed = name.trim()
    return when {
        trimmed.isEmpty() -> "Give it a name."
        trimmed == "." || trimmed == ".." -> "That name isn’t allowed."
        trimmed.contains('/') || trimmed.contains('\u0000') -> "A name can’t contain a slash."
        else -> null
    }
}

/** Where the part of a name before its extension ends, which is what a rename starts with selected. */
internal fun stemEnd(name: String, folder: Boolean): Int {
    val dot = name.lastIndexOf('.')
    return if (folder || dot <= 0) name.length else dot
}

/** A name for a copy that nothing in `taken` has: “notes copy.txt”, then “notes copy 2.txt”. */
internal fun copyName(name: String, folder: Boolean, taken: Set<String>): String {
    val end = stemEnd(name, folder)
    val stem = name.substring(0, end)
    val extension = name.substring(end)
    return generateSequence(1) { it + 1 }
        .map { if (it == 1) "$stem copy$extension" else "$stem copy $it$extension" }
        .first { it !in taken }
}

/** One word of a shell command, whatever is in it. */
internal fun shellQuote(word: String) = "'" + word.replace("'", "'\\''") + "'"

/** A name as it is shown: without the hidden characters that turn text around and disguise a file. */
internal fun shownName(name: String) = name.replace(Regex("[\\p{Cc}\\u202A-\\u202E\\u2066-\\u2069]"), "")
