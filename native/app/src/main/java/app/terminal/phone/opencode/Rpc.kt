package app.terminal.phone.opencode

import org.json.JSONObject

/** The error an agent answered with, or the reason nothing can be asked any more (code 0). */
class AcpError(message: String, val code: Int, val data: JSONObject? = null) : Exception(message)

/** Cuts what a program prints into whole lines. The part after the last newline waits for the next output. */
class LineSplitter {
    private var partial = ByteArray(0)

    /** The complete lines so far, each decoded as UTF-8. A line is only decoded once it has ended. */
    fun feed(data: ByteArray): List<String> {
        val all = partial + data
        val lines = ArrayList<String>()
        var start = 0
        for (index in all.indices) {
            if (all[index] == NEWLINE) {
                lines.add(String(all, start, index - start, Charsets.UTF_8))
                start = index + 1
            }
        }
        partial = all.copyOfRange(start, all.size)
        return lines
    }

    private companion object {
        const val NEWLINE: Byte = 10
    }
}

/**
 * JSON-RPC 2.0 as the Agent Client Protocol speaks it: one message a line, each way. It knows no particular
 * agent and no screen. `send` takes one message without its line break; what the other side says comes back
 * through [onLine], and what it asks or tells us goes to [Events].
 */
class Rpc(private val send: (String) -> Unit, private val events: Events) {
    interface Events {
        /** A `session/update` notification, as its `update` object. */
        fun update(update: JSONObject)

        /** A request of the agent's that waits for [reply], with the `id` it came with. */
        fun asked(id: Any, method: String, params: JSONObject)
    }

    private var next = 0
    private val waiting = HashMap<Int, (Result<JSONObject>) -> Unit>()
    private var over: AcpError? = null

    /** Sends a request. `done` is called once, with the result or with the error. */
    fun ask(method: String, params: JSONObject, done: (Result<JSONObject>) -> Unit) {
        val failure = over
        if (failure != null) {
            done(Result.failure(failure))
            return
        }
        val id = ++next
        waiting[id] = done
        write(JSONObject().put("jsonrpc", "2.0").put("id", id).put("method", method).put("params", params))
    }

    /** Sends a notification. Nothing comes back for it. */
    fun tell(method: String, params: JSONObject) {
        if (over == null) write(JSONObject().put("jsonrpc", "2.0").put("method", method).put("params", params))
    }

    /** Answers a request of the agent's, by the `id` it came with. */
    fun reply(id: Any, result: JSONObject) {
        if (over == null) write(JSONObject().put("jsonrpc", "2.0").put("id", id).put("result", result))
    }

    /** Takes one line from the other side. Lines that are not messages are ignored. */
    fun onLine(line: String) {
        val message = try {
            JSONObject(line)
        } catch (failed: Exception) {
            return
        }
        if (over != null) return
        val method = message.optString("method")
        val id = message.opt("id")?.takeUnless { it == JSONObject.NULL }
        val params = message.optJSONObject("params") ?: JSONObject()
        if (method.isNotEmpty()) {
            if (id == null) {
                if (method == "session/update") events.update(params.optJSONObject("update") ?: JSONObject())
            } else {
                when {
                    method == "session/request_permission" -> events.asked(id, method, params)

                    method == "elicitation/create" && params.optString("mode") != "form" -> reply(id, JSONObject().put("action", "decline"))

                    method == "elicitation/create" -> events.asked(id, method, params)

                    else -> write(
                        JSONObject().put(
                            "jsonrpc",
                            "2.0"
                        ).put("id", id).put("error", JSONObject().put("code", -32601).put("message", "Method not found"))
                    )
                }
            }
            return
        }
        val done = (id as? Number)?.let { waiting.remove(it.toInt()) } ?: return
        val error = message.optJSONObject("error")
        if (error == null) {
            done(Result.success(message.optJSONObject("result") ?: JSONObject()))
        } else {
            val refused = AcpError(error.optString("message", "The agent refused this."), error.optInt("code"), error.optJSONObject("data"))
            done(Result.failure(refused))
        }
    }

    /** The other side is gone. Nothing waits for it any more, and nothing more is sent. */
    fun end(reason: String) {
        if (over != null) return
        val error = AcpError(reason, 0)
        over = error
        val pending = waiting.values.toList()
        waiting.clear()
        for (done in pending) done(Result.failure(error))
    }

    private fun write(message: JSONObject) {
        try {
            send(message.toString())
        } catch (failed: Exception) {
            end("The agent can’t be reached.")
        }
    }
}
