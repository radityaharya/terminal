package app.terminal.phone.opencode

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.terminal.phone.files.difference
import org.json.JSONArray
import org.json.JSONObject

private const val MAX_OUTPUT = 16_000
private val STATUSES = setOf("pending", "in_progress", "completed", "failed")
private val VERBS = mapOf(
    "read" to "Read",
    "edit" to "Edit",
    "delete" to "Delete",
    "move" to "Move",
    "search" to "Search",
    "execute" to "Run",
    "fetch" to "Fetch"
)

/** One thing in the conversation, in the order it happened. */
sealed class Item {
    abstract val id: Int
}

/** A message: the person's (`mine`) or the agent's. Its text grows while it streams. */
class MessageItem(override val id: Int, val mine: Boolean) : Item() {
    var text by mutableStateOf("")
}

/** The agent's plan, with how far each step is. */
class PlanItem(override val id: Int) : Item() {
    var entries by mutableStateOf<List<PlanEntry>>(emptyList())
}

/** Something to tell the person. `failed` says it went wrong. */
class NoteItem(override val id: Int, val text: String, val failed: Boolean) : Item()

class StoppedItem(override val id: Int) : Item()

/** A tool call of the agent. It is updated in place as the agent reports on it. */
class ToolItem(override val id: Int, val call: String) : Item() {
    var kind by mutableStateOf("other")
    var title by mutableStateOf("")
    var status by mutableStateOf("pending")
    var input by mutableStateOf(JSONObject())
    var paths by mutableStateOf<List<String>>(emptyList())
    var output by mutableStateOf("")
    var diffs by mutableStateOf<List<FileDiff>>(emptyList())
    var exit by mutableStateOf<Int?>(null)

    /** Why it didn't finish, when that was the person's doing: "refused" or "stopped". */
    var ended by mutableStateOf<String?>(null)

    val unfinished: Boolean
        get() = status == "pending" || status == "in_progress"

    /** Lays what the agent says now over what it said before. */
    fun absorb(update: JSONObject) {
        update.optString("kind").takeIf { it.isNotEmpty() }?.let { kind = it }
        update.optString("title").takeIf { it.isNotEmpty() }?.let { title = it }
        update.optString("status").takeIf { it in STATUSES }?.let { status = it }
        update.optJSONObject("rawInput")?.takeIf { it.length() > 0 }?.let { input = it }
        val found = objectsOf(update.optJSONArray("locations")).map { it.optString("path") }.filter { it.isNotEmpty() }
        if (found.isNotEmpty()) paths = found
        val content = update.optJSONArray("content")
        if (content != null) {
            val parts = objectsOf(content)
            val texts = parts.mapNotNull { it.optJSONObject("content")?.optString("text")?.takeIf { text -> text.isNotEmpty() } }
            output = shortened(texts.joinToString("\n"))
            diffs = parts
                .filter { it.optString("type") == "diff" && it.optString("path").isNotEmpty() }
                .map { FileDiff(it.optString("path"), it.optString("oldText"), it.optString("newText")) }
        }
        val code = update.optJSONObject("rawOutput")?.optJSONObject("metadata")?.opt("exit")
        if (code is Number) exit = code.toInt()
    }

    /** How the call is now, as a copy: for a request that asks about it, without changing this one. */
    fun copyOf(): ToolItem {
        val copy = ToolItem(id, call)
        copy.kind = kind
        copy.title = title
        copy.status = status
        copy.input = input
        copy.paths = paths
        copy.output = output
        copy.diffs = diffs
        copy.exit = exit
        copy.ended = ended
        return copy
    }
}

/** What a request of the agent waits for. The person's answer goes back under [rpcId]. */
sealed class Request {
    abstract val id: Int
    abstract val rpcId: Any
}

/** Whether to let a tool call run, with the choices the agent offered. */
class PermissionRequest(override val id: Int, override val rpcId: Any, val tool: ToolItem, val options: List<PermissionOption>) : Request()

/** A question with a form of answers. */
class QuestionRequest(override val id: Int, override val rpcId: Any, val message: String, val fields: List<FormField>) : Request()

class PermissionOption(val id: String, val name: String, val kind: String)

/** One answer the agent asks for. `type` is "one", "many", "text" or "yes". `custom` is the field for an answer of one's own. */
class FormField(val key: String, val title: String, val detail: String, val type: String, val choices: List<Choice>, val custom: String?)

class Choice(val value: String, val label: String, val detail: String)

/** A setting of the agent: its model, effort or mode, and the value now chosen. */
class ConfigOption(val id: String, val name: String, val category: String, val value: String, val choices: List<Choice>)

class PlanEntry(val content: String, val status: String)

/** The text of one file before and after a change. */
class FileDiff(val path: String, val before: String, val after: String)

/** How a tool call is put into words: what it does, on what, and whether that is outside the folder. */
class Words(val verb: String, val what: String, val outside: Boolean)

/** The words for this call, as the desktop puts them. */
fun ToolItem.words(folder: String, home: String): Words {
    val paths = (this.paths + diffs.map { it.path }).distinct()
    fun word(key: String): String = input.optString(key)
    if (title == "question") return Words("Ask you", "", false)
    val command = if (kind == "execute") word("command") else ""
    val path = word("path").ifEmpty { word("filePath") }
    // A command's location is only the folder it runs in.
    val named: List<String> = when {
        kind == "execute" -> emptyList()
        paths.isNotEmpty() -> paths
        path.isNotEmpty() -> listOf(path)
        else -> emptyList()
    }
    val what = command
        .ifEmpty { named.joinToString(", ") { atHome(relativeTo(it, folder), home) } }
        .ifEmpty { word("pattern") }
        .ifEmpty { word("url") }
        .ifEmpty { word("query") }
        .ifEmpty { word("description") }
        .ifEmpty { title }
    val outside = paths.any { it.startsWith("/") && !inside(it, folder) }
    val verb = VERBS[kind] ?: if (title == what) "Use" else title.ifEmpty { "Use" }
    return Words(verb, what, outside)
}

/** Whether `path` is `folder` or somewhere in it. */
fun inside(path: String, folder: String): Boolean = path == folder || path.startsWith(if (folder.endsWith("/")) folder else "$folder/")

/** `path` as `~/…` when it is in the home folder. */
fun atHome(path: String, home: String): String = if (home.isNotEmpty() && inside(path, home)) "~" + path.substring(home.length) else path

private fun relativeTo(path: String, folder: String): String =
    if (path != folder && inside(path, folder)) path.substring(folder.length).removePrefix("/") else path

/** The number of added and removed lines of a call's changes, as "+2 -1". */
fun ToolItem.countsText(): String {
    var added = 0
    var removed = 0
    for (diff in diffs) {
        val lines = difference(linesOf(diff.before), linesOf(diff.after)) ?: continue
        added += lines.count { it.first == '+' }
        removed += lines.count { it.first == '-' }
    }
    return "+$added -$removed"
}

/** The lines of a text, without the line break that ends the last one. */
fun linesOf(text: String): List<String> = if (text.isEmpty()) emptyList() else text.removeSuffix("\n").split("\n")

/** The settings the agent offers, with the value each has now. */
fun optionsOf(array: JSONArray?): List<ConfigOption> = objectsOf(array)
    .filter { it.optString("type") == "select" && it.optString("id").isNotEmpty() }
    .map { option ->
        // Some come in groups, one level down.
        val choices = objectsOf(option.optJSONArray("options")).flatMap { choice ->
            val nested = choice.optJSONArray("options")
            if (nested != null) objectsOf(nested).map(::choiceOf) else listOf(choiceOf(choice))
        }
        ConfigOption(
            option.optString("id"),
            option.optString("name"),
            option.optString("category"),
            option.optString("currentValue"),
            choices
        )
    }

private fun choiceOf(option: JSONObject): Choice {
    val value = option.optString("value")
    return Choice(value, option.optString("name").ifEmpty { value }, "")
}

/** The fields of a question's form. An answer of one's own goes with its choice and isn't a field of its own. */
fun fieldsOf(schema: JSONObject?): List<FormField> {
    val properties = schema?.optJSONObject("properties") ?: return emptyList()
    val names = properties.keys().asSequence().map { it.toString() }.toList()
    val present = names.toSet()
    return names
        .filter { !(it.endsWith("_custom") && present.contains(it.removeSuffix("_custom"))) }
        .map { key ->
            val property = properties.optJSONObject(key) ?: JSONObject()
            val many = property.optString("type") == "array"
            val source = if (many) (property.optJSONObject("items") ?: JSONObject()) else property
            val described = objectsOf(source.optJSONArray("oneOf") ?: source.optJSONArray("anyOf"))
            val choices = if (described.isNotEmpty()) {
                described.map {
                    Choice(it.optString("const"), it.optString("title").ifEmpty { it.optString("const") }, it.optString("description"))
                }
            } else {
                stringsOf(source.optJSONArray("enum")).map { Choice(it, it, "") }
            }
            val type = when {
                many -> "many"
                choices.isNotEmpty() -> "one"
                property.optString("type") == "boolean" -> "yes"
                else -> "text"
            }
            val custom = "${key}_custom".takeIf { present.contains(it) }
            FormField(key, property.optString("title"), property.optString("description"), type, choices, custom)
        }
}

/** The objects of a JSON array, skipping anything else. */
fun objectsOf(array: JSONArray?): List<JSONObject> {
    if (array == null) return emptyList()
    return (0 until array.length()).mapNotNull { array.optJSONObject(it) }
}

private fun stringsOf(array: JSONArray?): List<String> {
    if (array == null) return emptyList()
    return (0 until array.length()).map { array.optString(it) }
}

private fun shortened(text: String): String =
    if (text.length <= MAX_OUTPUT) text else "${text.take(MAX_OUTPUT / 2)}\n…\n${text.takeLast(MAX_OUTPUT / 2)}"
