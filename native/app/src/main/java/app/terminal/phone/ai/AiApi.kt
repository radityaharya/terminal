package app.terminal.phone.ai

import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import org.json.JSONArray
import org.json.JSONObject

/** Something the person should read. It never contains the key. */
class AiFailure(message: String) : Exception(message)

/** A server address without its trailing slash, the model, and the key if there is one. */
class AiConfig(val base: String, val model: String, val key: String?)

/** One tool call the model asked for, with its arguments as the model wrote them. */
class Call(val id: String, val name: String, val arguments: String) {
    fun toJson(): JSONObject = JSONObject()
        .put("id", id)
        .put("type", "function")
        .put("function", JSONObject().put("name", name).put("arguments", arguments))
}

/** What a reply sends while it streams: text as it comes, then the tool calls once it has ended. */
sealed interface Piece {
    class Text(val text: String) : Piece
    class Turn(val calls: List<Call>) : Piece
}

/** OpenAI-compatible chat and model list, over HttpURLConnection. Blocking calls go off the main thread. */
object AiApi {
    private const val MODELS_READ_MS = 20_000
    private const val CHAT_READ_MS = 120_000
    private const val CONNECT_MS = 15_000

    /** What is wrong with a server address, for the person; null when it can be used. Plain http is only for this device. */
    fun problem(raw: String): String? {
        val uri = try {
            URI(raw.trim())
        } catch (e: Exception) {
            return "That isn’t a web address."
        }
        val host = uri.host
        if (host.isNullOrEmpty()) return "The address needs a host name, like https://example.com/v1."
        if (uri.rawUserInfo != null) return "Leave the user name and password out of the address."
        return when (uri.scheme?.lowercase()) {
            "https" -> null
            "http" -> if (isThisDevice(host)) null else "Use https://. Plain http is only allowed for localhost."
            else -> "The address must start with https://."
        }
    }

    private fun isThisDevice(host: String) = host == "localhost" || host == "[::1]" || host == "::1" || host.startsWith("127.")

    fun base(raw: String): String = raw.trim().trimEnd('/')

    /** The one tool: a command on the server. Every command is shown to the person first. */
    fun tools(): JSONArray = JSONArray().put(
        JSONObject()
            .put("type", "function")
            .put(
                "function",
                JSONObject()
                    .put("name", "run_command")
                    .put(
                        "description",
                        "Runs one shell command on the server and returns its output. The person sees the command and must allow it first; a refusal comes back as the result."
                    )
                    .put(
                        "parameters",
                        JSONObject()
                            .put("type", "object")
                            .put(
                                "properties",
                                JSONObject().put(
                                    "command",
                                    JSONObject().put("type", "string").put("description", "The command, exactly as it should be typed")
                                )
                            )
                            .put("required", JSONArray().put("command"))
                    )
            )
    )

    /** The model ids the server lists, sorted. Blocks. */
    fun models(config: AiConfig): List<String> {
        val conn = open(config, "models", "GET", MODELS_READ_MS)
        try {
            val status = conn.responseCode
            if (status !in 200..299) throw AiFailure(explain(status, conn, config.model))
            val body = try {
                JSONObject(readCapped(conn.inputStream, 1_000_000))
            } catch (e: Exception) {
                throw AiFailure("The server’s model list isn’t readable.")
            }
            val list = body.optJSONArray("data") ?: body.optJSONArray("models") ?: return emptyList()
            return (0 until list.length())
                .mapNotNull { index -> list.optJSONObject(index)?.let { item -> item.optString("id").ifEmpty { item.optString("name") } } }
                .filter { it.isNotEmpty() }
                .distinct()
                .sorted()
        } finally {
            conn.disconnect()
        }
    }

    /**
     * One reply, streamed. Text comes as it arrives; the tool calls come last, once the reply has ended.
     * `onOpen` gets the connection, so that Stop can close it.
     */
    fun stream(config: AiConfig, messages: JSONArray, tools: JSONArray, onOpen: (HttpURLConnection) -> Unit): Flow<Piece> = flow {
        val conn = open(config, "chat/completions", "POST", CHAT_READ_MS)
        onOpen(conn)
        try {
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json")
            conn.setRequestProperty("Accept", "text/event-stream")
            val body = JSONObject()
                .put("model", config.model)
                .put("messages", messages)
                .put("tools", tools)
                .put("stream", true)
            conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val status = conn.responseCode
            if (status !in 200..299) throw AiFailure(explain(status, conn, config.model))
            val builders = HashMap<Int, Builder>()
            conn.inputStream.bufferedReader(Charsets.UTF_8).use { reader ->
                val data = StringBuilder()
                while (true) {
                    val line = reader.readLine()
                    if (line == null || line.isEmpty()) {
                        if (data.isNotEmpty()) {
                            val payload = data.toString().trimEnd('\n')
                            data.setLength(0)
                            if (payload == "[DONE]") break
                            val text = readChunk(payload, builders)
                            if (text.isNotEmpty()) emit(Piece.Text(text))
                        }
                        if (line == null) break
                        continue
                    }
                    if (line.startsWith("data:")) data.append(line.substring(5).removePrefix(" ")).append('\n')
                }
            }
            val calls = builders.toSortedMap().map { (index, builder) ->
                Call(builder.id.ifEmpty { "call_$index" }, builder.name, builder.args.toString())
            }
            emit(Piece.Turn(calls))
        } finally {
            conn.disconnect()
        }
    }.flowOn(Dispatchers.IO)

    private class Builder {
        var id = ""
        var name = ""
        val args = StringBuilder()
    }

    /** Reads one streamed chunk: adds its tool-call pieces to `builders` and returns its text. */
    private fun readChunk(payload: String, builders: MutableMap<Int, Builder>): String {
        val chunk = try {
            JSONObject(payload)
        } catch (e: Exception) {
            throw AiFailure("The server sent something that isn’t a chat reply.")
        }
        chunk.optJSONObject("error")?.let { throw AiFailure(it.optString("message").ifEmpty { "The server reported an error." }) }
        val delta = chunk.optJSONArray("choices")?.optJSONObject(0)?.optJSONObject("delta") ?: return ""
        val calls = delta.optJSONArray("tool_calls")
        if (calls != null) {
            for (at in 0 until calls.length()) {
                val call = calls.optJSONObject(at) ?: continue
                val builder = builders.getOrPut(call.optInt("index", at)) { Builder() }
                call.optString("id").takeIf { it.isNotEmpty() }?.let { builder.id = it }
                val function = call.optJSONObject("function") ?: continue
                if (builder.name.isEmpty()) builder.name = function.optString("name")
                builder.args.append(function.optString("arguments"))
            }
        }
        val content = delta.opt("content")
        return if (content is String) content else ""
    }

    private fun open(config: AiConfig, path: String, method: String, readMs: Int): HttpURLConnection {
        val conn = URL("${config.base}/$path").openConnection() as HttpURLConnection
        conn.requestMethod = method
        conn.connectTimeout = CONNECT_MS
        conn.readTimeout = readMs
        conn.instanceFollowRedirects = false
        conn.useCaches = false
        // The key goes only on a request whose address passed `problem`.
        config.key?.let { conn.setRequestProperty("Authorization", "Bearer $it") }
        return conn
    }

    /** What a failed status means for the person. The server’s own words are used only to tell tool trouble apart. */
    private fun explain(status: Int, conn: HttpURLConnection, model: String): String {
        val body = conn.errorStream?.let { readCapped(it, 4_000) }.orEmpty()
        val message = try {
            JSONObject(body).optJSONObject("error")?.optString("message").orEmpty()
        } catch (e: Exception) {
            ""
        }
        return when {
            (status == 400 || status == 404 || status == 422) &&
                Regex("\\btools?\\b|function.?call|tool_choice", RegexOption.IGNORE_CASE).containsMatchIn(message) ->
                "$model can’t use tools, so it can’t work here. Choose another model in AI settings."

            status == 401 || status == 403 -> "The server refused the key. Check it in AI settings."

            status == 404 -> "The server doesn’t know this address or model. Check both in AI settings."

            status == 429 -> "The server is limiting requests. Wait a little and try again."

            else -> "The server answered with an error ($status)."
        }
    }

    private fun readCapped(stream: InputStream, max: Int): String {
        stream.use { input ->
            val buffer = ByteArray(max)
            var size = 0
            while (size < max) {
                val count = input.read(buffer, size, max - size)
                if (count < 0) break
                size += count
            }
            return String(buffer, 0, size, Charsets.UTF_8)
        }
    }
}
