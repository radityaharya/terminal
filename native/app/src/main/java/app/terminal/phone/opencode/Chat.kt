package app.terminal.phone.opencode

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONArray
import org.json.JSONObject

/** Where a conversation is: starting, ready for a message, or over, with [AcpChat.problem] said. */
enum class Phase { Starting, Ready, Ended }

/** What the person can do about a [Problem]. */
enum class Fix { Install, Login, Again, Reconnect }

class Problem(val text: String, val detail: String?, val fix: Fix?)

/** A conversation the agent kept in this folder. */
class Earlier(val session: String, val title: String)

private val UNTITLED = Regex("^New session - \\d{4}-")

/** Whether an OpenCode of this `version` is older than `major.minor`. */
fun isTooOld(version: String, major: Int, minor: Int): Boolean {
    val parts = version.split(".").map { it.toIntOrNull() ?: 0 }
    val a = parts.getOrElse(0) { 0 }
    val b = parts.getOrElse(1) { 0 }
    return a < major || (a == major && b < minor)
}

/**
 * One conversation with OpenCode over the Agent Client Protocol. It keeps what is on screen and says what to
 * ask next. Lines go out through the `send` given to [start], and lines that come back are given to [onLine]:
 * it never touches a terminal itself. Used on the main thread only.
 */
class AcpChat(
    /** The machine it works on, as the person knows it. */
    val machine: String,
    /** The folder on that machine that it works in. */
    val folder: String,
    /** The home folder of that machine, shown as `~`. */
    val home: String,
    /** This app's version, told to OpenCode. */
    private val version: String
) {
    var phase by mutableStateOf(Phase.Starting)
        private set
    var problem by mutableStateOf<Problem?>(null)
        private set
    var running by mutableStateOf(false)
        private set

    /** What a retry of the model call waits for. */
    var retrying by mutableStateOf<String?>(null)
        private set
    var title by mutableStateOf("")
        private set
    var options by mutableStateOf<List<ConfigOption>>(emptyList())
        private set
    var earlier by mutableStateOf<List<Earlier>>(emptyList())
        private set

    /** What the person is typing. */
    var draft by mutableStateOf("")

    val items = mutableStateListOf<Item>()
    val requests = mutableStateListOf<Request>()

    private var sessionId = ""
    private var rpc: Rpc? = null
    private var closeLink: (() -> Unit)? = null

    /** Counts the programs started: what an earlier one says is ignored. */
    private var epoch = 0
    private var counter = 0
    private val tools = HashMap<String, ToolItem>()
    private var streaming: MessageItem? = null
    private var streamingKey = ""

    /** Gets ready to be started again, after the program ended. */
    fun reopen() {
        if (phase != Phase.Ended) return
        phase = Phase.Starting
        problem = null
        running = false
        retrying = null
    }

    /**
     * Begins with a program: `send` writes one line to it and `close` ends it. Asks it what it can do, then opens
     * the session, or resumes the one already there.
     */
    fun start(send: (String) -> Unit, close: () -> Unit) {
        if (phase != Phase.Starting) return close()
        epoch++
        val mine = epoch
        requests.clear()
        closeLink = close
        val client = Rpc(
            send,
            object : Rpc.Events {
                override fun update(update: JSONObject) {
                    if (mine == epoch) handleUpdate(update)
                }

                override fun asked(id: Any, method: String, params: JSONObject) {
                    if (mine == epoch) handleRequest(id, method, params)
                }
            }
        )
        rpc = client
        val hello = JSONObject()
            .put("protocolVersion", 1)
            .put(
                "clientCapabilities",
                JSONObject().put("elicitation", JSONObject().put("form", JSONObject())).put("auth", JSONObject().put("terminal", true))
            )
            .put("clientInfo", JSONObject().put("name", "terminal").put("version", version))
        client.ask("initialize", hello) { result ->
            if (mine != epoch) return@ask
            result.onSuccess { answer -> afterInitialize(client, mine, answer) }.onFailure { error -> fail(error) }
        }
    }

    /** A line the program printed. */
    fun onLine(line: String) {
        rpc?.onLine(line)
    }

    /** The program ended, with the code it gave, or none when the connection to the machine was lost. */
    fun processEnded(code: Int?) {
        if (phase == Phase.Ended) return
        val wasRunning = running
        val found = when {
            code == null -> Problem(
                if (wasRunning) "The connection to $machine was lost. The last command may have finished, stopped or still be running." else "The connection to $machine was lost.",
                null,
                Fix.Reconnect
            )

            code == 127 && phase == Phase.Starting -> Problem("OpenCode isn’t installed on $machine.", null, Fix.Install)

            else -> Problem(
                if (wasRunning) "OpenCode stopped. It may not have finished what it was doing." else "OpenCode stopped.",
                if (code == 0) null else "Exit code $code.",
                Fix.Again
            )
        }
        endWith(found)
    }

    /** Sends what the person wrote. False when nothing was sent: it was empty, or a turn is still going. */
    fun send(text: String): Boolean {
        val message = text.trim()
        val client = rpc
        if (message.isEmpty() || running || phase != Phase.Ready || client == null) return false
        val mine = epoch
        running = true
        retrying = null
        earlier = emptyList()
        if (draft == text) draft = ""
        if (title.isEmpty()) title = message.lineSequence().first()
        streaming = null
        streamingKey = ""
        items.add(MessageItem(nextId(), mine = true).also { it.text = message })
        val prompt = JSONArray().put(JSONObject().put("type", "text").put("text", message))
        client.ask("session/prompt", JSONObject().put("sessionId", sessionId).put("prompt", prompt)) { result ->
            if (mine != epoch || phase == Phase.Ended) return@ask
            result.onSuccess { done -> finished(done.optString("stopReason")) }.onFailure { error -> promptFailed(error) }
        }
        return true
    }

    /** Asks the agent to stop the turn that runs. Its unfinished calls are marked as stopped. */
    fun stop() {
        val client = rpc
        if (!running || client == null || phase != Phase.Ready) return
        client.tell("session/cancel", JSONObject().put("sessionId", sessionId))
        endingTools("stopped") { true }
        withdraw()
    }

    /** Starts a conversation of its own in this folder. The one before is still among the earlier ones. */
    fun newConversation() {
        val client = rpc ?: return
        if (running || phase != Phase.Ready) return
        val mine = epoch
        client.ask("session/new", newSessionParams()) { result ->
            if (mine != epoch) return@ask
            result.onSuccess { made ->
                sessionId = made.optString("sessionId")
                options = optionsOf(made.optJSONArray("configOptions"))
                items.clear()
                tools.clear()
                streaming = null
                streamingKey = ""
                title = ""
                listEarlier(client, mine)
            }.onFailure { error -> items.add(NoteItem(nextId(), error.message.orEmpty(), failed = true)) }
        }
    }

    /** Takes up an earlier conversation with all that was said in it. */
    fun resume(pick: Earlier) {
        val client = rpc ?: return
        if (running || phase != Phase.Ready || items.isNotEmpty()) return
        val mine = epoch
        val previous = sessionId
        sessionId = pick.session
        running = true
        title = pick.title
        val params = JSONObject().put("sessionId", pick.session).put("cwd", folder).put("mcpServers", JSONArray())
        client.ask("session/load", params) { result ->
            if (mine != epoch) return@ask
            running = false
            result.onSuccess { loaded ->
                earlier = emptyList()
                options = optionsOf(loaded.optJSONArray("configOptions"))
            }.onFailure { error ->
                sessionId = previous
                items.clear()
                title = ""
                items.add(NoteItem(nextId(), error.message.orEmpty(), failed = true))
            }
        }
    }

    /** Changes one of the agent's settings: its model, its effort or its mode. */
    fun setOption(option: String, value: String) {
        val client = rpc ?: return
        val mine = epoch
        val params = JSONObject().put("sessionId", sessionId).put("configId", option).put("value", value)
        client.ask("session/set_config_option", params) { result ->
            if (mine != epoch) return@ask
            result.onSuccess { set -> options = optionsOf(set.optJSONArray("configOptions")) }
                .onFailure { error -> items.add(NoteItem(nextId(), error.message.orEmpty(), failed = true)) }
        }
    }

    /** The person's choice among what the agent offered. Refusing ends the tool call it was about. */
    fun choose(request: Int, option: String) {
        val asked = requests.find { it.id == request } as? PermissionRequest ?: return
        if (asked.options.find { it.id == option }?.kind?.startsWith("reject") == true) {
            endingTools("refused") { it.call == asked.tool.call }
        }
        answer(request, JSONObject().put("outcome", JSONObject().put("outcome", "selected").put("optionId", option)))
    }

    /** The answers to a question, or null when the person doesn't answer it. */
    fun reply(request: Int, values: Map<String, Any>?) {
        if (values == null || values.isEmpty()) {
            endingTools("refused") { it.title == "question" }
            answer(request, JSONObject().put("action", "decline"))
            return
        }
        val content = JSONObject()
        for ((key, value) in values) content.put(key, if (value is List<*>) JSONArray(value) else value)
        answer(request, JSONObject().put("action", "accept").put("content", content))
    }

    private fun afterInitialize(client: Rpc, mine: Int, hello: JSONObject) {
        val agentVersion = hello.optJSONObject("agentInfo")?.optString("version").orEmpty()
        if (isTooOld(agentVersion, 2, 6)) {
            endWith(Problem("This OpenCode on $machine is too old: $agentVersion. Update it: opencode upgrade", null, Fix.Again))
            return
        }
        if (sessionId.isNotEmpty()) {
            val params = JSONObject().put("sessionId", sessionId).put("cwd", folder).put("mcpServers", JSONArray())
            client.ask("session/resume", params) { result ->
                if (mine != epoch) return@ask
                result.onSuccess { resumed ->
                    options = optionsOf(resumed.optJSONArray("configOptions"))
                    ready()
                }.onFailure { error -> fail(error) }
            }
        } else {
            client.ask("session/new", newSessionParams()) { result ->
                if (mine != epoch) return@ask
                result.onSuccess { made ->
                    sessionId = made.optString("sessionId")
                    options = optionsOf(made.optJSONArray("configOptions"))
                    listEarlier(client, mine)
                    ready()
                }.onFailure { error -> fail(error) }
            }
        }
    }

    private fun newSessionParams(): JSONObject = JSONObject().put("cwd", folder).put("mcpServers", JSONArray())

    private fun listEarlier(client: Rpc, mine: Int) {
        client.ask("session/list", JSONObject().put("cwd", folder)) { result ->
            if (mine != epoch) return@ask
            // Only an offer: without the list there are none.
            result.onSuccess { found ->
                earlier = objectsOf(found.optJSONArray("sessions"))
                    .filter {
                        it.optString("sessionId") != sessionId && it.optString("title").isNotEmpty() &&
                            !UNTITLED.containsMatchIn(it.optString("title"))
                    }
                    .map { Earlier(it.optString("sessionId"), it.optString("title")) }
            }
        }
    }

    private fun ready() {
        if (phase == Phase.Starting) phase = Phase.Ready
    }

    private fun finished(reason: String) {
        streaming = null
        when (reason) {
            "cancelled" -> items.add(StoppedItem(nextId()))

            "max_tokens", "max_turn_requests" -> items.add(
                NoteItem(nextId(), "It stopped at its limit. Send a message to go on.", failed = true)
            )

            "refusal" -> items.add(NoteItem(nextId(), "The model refused to answer this.", failed = true))
        }
        turnOver()
    }

    private fun promptFailed(error: Throwable) {
        if (error is AcpError && error.code == -32000) {
            fail(error)
            return
        }
        items.add(NoteItem(nextId(), error.message ?: "The turn failed.", failed = true))
        turnOver()
    }

    private fun turnOver() {
        withdraw()
        running = false
        retrying = null
    }

    private fun fail(error: Throwable) {
        endWith(explained(error))
    }

    private fun explained(error: Throwable): Problem {
        val message = error.message.orEmpty()
        return when {
            error is AcpError && error.code == -32000 -> Problem("OpenCode needs a login on $machine.", null, Fix.Login)

            error is AcpError && error.data?.optString("errorName") == "CatalogNotReady" ->
                Problem("No model is available on $machine. Log in, or add one in OpenCode’s settings.", null, Fix.Login)

            else -> Problem("OpenCode couldn’t start.", message.ifEmpty { null }, Fix.Again)
        }
    }

    private fun endWith(found: Problem) {
        if (phase == Phase.Ended) return
        phase = Phase.Ended
        problem = found
        running = false
        retrying = null
        withdraw()
        rpc?.end(found.text)
        rpc = null
        val close = closeLink
        closeLink = null
        close?.invoke()
    }

    /** Every request still open is answered as given up. */
    private fun withdraw() {
        val pending = requests.toList()
        requests.clear()
        for (request in pending) {
            val result = when (request) {
                is PermissionRequest -> JSONObject().put("outcome", JSONObject().put("outcome", "cancelled"))
                is QuestionRequest -> JSONObject().put("action", "cancel")
            }
            rpc?.reply(request.rpcId, result)
        }
    }

    private fun answer(request: Int, result: JSONObject) {
        val asked = requests.find { it.id == request } ?: return
        requests.remove(asked)
        rpc?.reply(asked.rpcId, result)
    }

    private fun endingTools(why: String, which: (ToolItem) -> Boolean) {
        for (item in items) {
            if (item is ToolItem && item.unfinished && item.ended == null && which(item)) item.ended = why
        }
    }

    private fun handleUpdate(update: JSONObject) {
        when (update.optString("sessionUpdate")) {
            "agent_message_chunk", "user_message_chunk" -> addChunk(update)
            "tool_call", "tool_call_update" -> toolChanged(update)
            "plan" -> planChanged(update)
            "config_option_update" -> options = optionsOf(update.optJSONArray("configOptions"))
            "session_info_update" -> infoChanged(update)
        }
    }

    private fun addChunk(update: JSONObject) {
        val content = update.optJSONObject("content") ?: return
        if (content.optString("type") != "text") return
        val mine = update.optString("sessionUpdate") == "user_message_chunk"
        val key = (if (mine) "user " else "reply ") + update.optString("messageId")
        retrying = null
        val current = streaming?.takeIf { key == streamingKey } ?: MessageItem(nextId(), mine).also {
            items.add(it)
            streaming = it
            streamingKey = key
        }
        current.text += content.optString("text")
    }

    private fun toolChanged(update: JSONObject) {
        val call = update.optString("toolCallId")
        if (call.isEmpty()) return
        streaming = null
        streamingKey = ""
        val known = tools[call] ?: ToolItem(nextId(), call).also {
            tools[call] = it
            items.add(it)
        }
        known.absorb(update)
    }

    private fun planChanged(update: JSONObject) {
        val entries = objectsOf(update.optJSONArray("entries")).map { PlanEntry(it.optString("content"), it.optString("status")) }
        val last = items.lastOrNull { it is PlanItem || (it is MessageItem && it.mine) }
        if (last is PlanItem) {
            last.entries = entries
        } else {
            items.add(PlanItem(nextId()).also { it.entries = entries })
        }
    }

    private fun infoChanged(update: JSONObject) {
        val newTitle = update.optString("title")
        if (newTitle.isNotEmpty()) title = newTitle
        val meta = update.optJSONObject("_meta") ?: return
        if (!meta.has("opencode/retry")) return
        val value = meta.opt("opencode/retry")
        retrying = if (value == null || value == JSONObject.NULL || value == false) {
            null
        } else {
            (value as? JSONObject)?.optJSONObject("error")?.optString("message")?.takeIf { it.isNotEmpty() } ?: "The model didn’t answer."
        }
    }

    private fun handleRequest(rpcId: Any, method: String, params: JSONObject) {
        val id = nextId()
        if (method == "elicitation/create") {
            requests.add(QuestionRequest(id, rpcId, params.optString("message"), fieldsOf(params.optJSONObject("requestedSchema"))))
            return
        }
        val call = params.optJSONObject("toolCall") ?: JSONObject()
        val callId = call.optString("toolCallId")
        val tool = (tools[callId]?.copyOf() ?: ToolItem(0, callId)).also { it.absorb(call) }
        val choices = objectsOf(params.optJSONArray("options")).map {
            PermissionOption(it.optString("optionId"), it.optString("name"), it.optString("kind"))
        }
        requests.add(PermissionRequest(id, rpcId, tool, choices))
    }

    private fun nextId(): Int = ++counter
}
