package app.terminal.phone

import app.terminal.phone.opencode.AcpChat
import app.terminal.phone.opencode.Fix
import app.terminal.phone.opencode.LineSplitter
import app.terminal.phone.opencode.MessageItem
import app.terminal.phone.opencode.PermissionRequest
import app.terminal.phone.opencode.Phase
import app.terminal.phone.opencode.QuestionRequest
import app.terminal.phone.opencode.StoppedItem
import app.terminal.phone.opencode.ToolItem
import app.terminal.phone.opencode.countsText
import app.terminal.phone.opencode.words
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A stand-in for the program: what the chat writes is kept, and its answers are fed back with onLine. */
private class FakeProgram {
    val sent = ArrayList<JSONObject>()
    var closes = 0
    val chat = AcpChat(machine = "box", folder = "/work/app", home = "/home/me", version = "test")

    init {
        chat.start(send = { line -> sent.add(JSONObject(line)) }, close = { closes++ })
    }

    fun sentWith(method: String): JSONObject = sent.last { it.optString("method") == method }

    fun respond(to: JSONObject, result: JSONObject) {
        chat.onLine(JSONObject().put("jsonrpc", "2.0").put("id", to.get("id")).put("result", result).toString())
    }

    fun errorFor(to: JSONObject, code: Int, message: String) {
        chat.onLine(
            JSONObject().put(
                "jsonrpc",
                "2.0"
            ).put("id", to.get("id")).put("error", JSONObject().put("code", code).put("message", message)).toString()
        )
    }

    fun update(update: JSONObject) {
        chat.onLine(
            JSONObject().put(
                "jsonrpc",
                "2.0"
            ).put("method", "session/update").put("params", JSONObject().put("sessionId", "s1").put("update", update)).toString()
        )
    }

    fun request(id: Int, method: String, params: JSONObject) {
        chat.onLine(JSONObject().put("jsonrpc", "2.0").put("id", id).put("method", method).put("params", params).toString())
    }

    /** Answers the handshake, so the chat is ready for a message. */
    fun ready(): FakeProgram {
        respond(sentWith("initialize"), JSONObject().put("agentInfo", JSONObject().put("version", "2.7.0")))
        respond(sentWith("session/new"), JSONObject().put("sessionId", "s1"))
        return this
    }
}

class AcpTest {
    @Test
    fun lineSplitterWaitsForTheEndOfEachLineAndDecodesWholeLinesOnly() {
        val splitter = LineSplitter()
        assertEquals(listOf("ab"), splitter.feed("ab\ncd".toByteArray()))
        assertEquals(listOf("cdef"), splitter.feed("ef\n".toByteArray()))
        // “é” is two bytes, and the line only decodes once it has ended.
        val bytes = "é\n".toByteArray()
        assertEquals(emptyList<String>(), splitter.feed(bytes.copyOfRange(0, 1)))
        assertEquals(listOf("é"), splitter.feed(bytes.copyOfRange(1, bytes.size)))
    }

    @Test
    fun handshakeOpensASessionAndReadsItsSettings() {
        val program = FakeProgram()
        val initialize = program.sentWith("initialize")
        assertEquals(1, initialize.getJSONObject("params").getInt("protocolVersion"))
        assertEquals(Phase.Starting, program.chat.phase)
        program.respond(initialize, JSONObject().put("agentInfo", JSONObject().put("version", "2.7.0")))
        val created = program.sentWith("session/new")
        assertEquals("/work/app", created.getJSONObject("params").getString("cwd"))
        val model = JSONObject()
            .put("type", "select").put("id", "model").put("name", "Model").put("category", "model").put("currentValue", "opencode/a")
            .put(
                "options",
                JSONArray().put(
                    JSONObject().put("value", "opencode/a").put("name", "A")
                ).put(JSONObject().put("value", "x/b").put("name", "B"))
            )
        program.respond(created, JSONObject().put("sessionId", "s1").put("configOptions", JSONArray().put(model)))
        assertEquals(Phase.Ready, program.chat.phase)
        val option = program.chat.options.single()
        assertEquals("opencode/a", option.value)
        assertEquals(listOf("A", "B"), option.choices.map { it.label })
    }

    @Test
    fun anOldProgramIsRefusedAndItsProcessClosed() {
        val program = FakeProgram()
        program.respond(program.sentWith("initialize"), JSONObject().put("agentInfo", JSONObject().put("version", "2.5.9")))
        assertEquals(Phase.Ended, program.chat.phase)
        assertTrue(program.chat.problem!!.text.contains("too old"))
        assertEquals(Fix.Again, program.chat.problem!!.fix)
        assertEquals(1, program.closes)
    }

    @Test
    fun aTurnStreamsItsToolsAndTheAnswerToAPermissionGoesBack() {
        val program = FakeProgram().ready()
        assertTrue(program.chat.send("fix it"))
        assertTrue(program.chat.running)
        val prompt = program.sentWith("session/prompt")
        assertEquals("fix it", prompt.getJSONObject("params").getJSONArray("prompt").getJSONObject(0).getString("text"))

        program.update(
            JSONObject().put(
                "sessionUpdate",
                "agent_message_chunk"
            ).put("messageId", "m1").put("content", JSONObject().put("type", "text").put("text", "Look"))
        )
        program.update(
            JSONObject().put(
                "sessionUpdate",
                "agent_message_chunk"
            ).put("messageId", "m1").put("content", JSONObject().put("type", "text").put("text", "ing"))
        )
        val reply = program.chat.items.filterIsInstance<MessageItem>().last { !it.mine }
        assertEquals("Looking", reply.text)

        program.update(
            JSONObject().put(
                "sessionUpdate",
                "tool_call"
            ).put("toolCallId", "t1").put("kind", "edit").put("title", "Edit a.txt").put("status", "in_progress")
                .put("rawInput", JSONObject().put("filePath", "/work/app/a.txt"))
        )
        val options = JSONArray()
            .put(JSONObject().put("optionId", "once").put("name", "Allow").put("kind", "allow_once"))
            .put(JSONObject().put("optionId", "no").put("name", "No").put("kind", "reject_once"))
        program.request(
            90,
            "session/request_permission",
            JSONObject().put(
                "sessionId",
                "s1"
            ).put("toolCall", JSONObject().put("toolCallId", "t1").put("title", "Edit a.txt")).put("options", options)
        )
        val asked = program.chat.requests.single() as PermissionRequest
        assertEquals("Edit", asked.tool.words("/work/app", "/home/me").verb)

        program.chat.choose(asked.id, "no")
        val answer = program.sent.last()
        assertEquals(90, answer.getInt("id"))
        assertEquals("selected", answer.getJSONObject("result").getJSONObject("outcome").getString("outcome"))
        assertTrue(program.chat.requests.isEmpty())
        val tool = program.chat.items.filterIsInstance<ToolItem>().single()
        assertEquals("refused", tool.ended)

        program.respond(prompt, JSONObject().put("stopReason", "end_turn"))
        assertFalse(program.chat.running)
    }

    @Test
    fun aQuestionIsAnsweredWithItsForm() {
        val program = FakeProgram().ready()
        val pick = JSONObject()
            .put("title", "Pick")
            .put(
                "oneOf",
                JSONArray().put(JSONObject().put("const", "a").put("title", "A")).put(JSONObject().put("const", "b").put("title", "B"))
            )
        val schema = JSONObject().put("properties", JSONObject().put("pick", pick).put("pick_custom", JSONObject().put("title", "Own")))
        program.request(91, "elicitation/create", JSONObject().put("mode", "form").put("message", "Which?").put("requestedSchema", schema))
        val question = program.chat.requests.single() as QuestionRequest
        val field = question.fields.single()
        assertEquals("one", field.type)
        assertEquals("pick_custom", field.custom)

        program.chat.reply(question.id, mapOf("pick" to "a"))
        val answer = program.sent.last()
        assertEquals(91, answer.getInt("id"))
        assertEquals("accept", answer.getJSONObject("result").getString("action"))
        assertEquals("a", answer.getJSONObject("result").getJSONObject("content").getString("pick"))
    }

    @Test
    fun aQuestionNotAnsweredIsDeclinedAndNonFormRequestsAreDeclined() {
        val program = FakeProgram().ready()
        program.request(92, "elicitation/create", JSONObject().put("mode", "url"))
        assertEquals("decline", program.sent.last().getJSONObject("result").getString("action"))
        assertTrue(program.chat.requests.isEmpty())

        program.request(93, "fs/write", JSONObject())
        val refused = program.sent.last()
        assertEquals(93, refused.getInt("id"))
        assertEquals(-32601, refused.getJSONObject("error").getInt("code"))
    }

    @Test
    fun stopCancelsTheTurnAndLeavesAStoppedMark() {
        val program = FakeProgram().ready()
        program.chat.send("hi")
        program.chat.stop()
        assertEquals("session/cancel", program.sent.last().getString("method"))
        program.respond(program.sentWith("session/prompt"), JSONObject().put("stopReason", "cancelled"))
        assertTrue(program.chat.items.last() is StoppedItem)
        assertFalse(program.chat.running)
    }

    @Test
    fun aLoginErrorEndsTheConversationWithALoginFix() {
        val program = FakeProgram().ready()
        program.chat.send("hi")
        program.errorFor(program.sentWith("session/prompt"), -32000, "auth required")
        assertEquals(Phase.Ended, program.chat.phase)
        assertEquals(Fix.Login, program.chat.problem!!.fix)
        assertEquals(1, program.closes)
    }

    @Test
    fun aProgramThatIsNotInstalledIsSaidSo() {
        val program = FakeProgram()
        program.chat.processEnded(127)
        assertEquals(Phase.Ended, program.chat.phase)
        assertEquals(Fix.Install, program.chat.problem!!.fix)
    }

    @Test
    fun linesThatAreNotMessagesAreIgnored() {
        val program = FakeProgram()
        program.chat.onLine("not json")
        program.chat.onLine("")
        program.chat.onLine("[1, 2]")
        assertEquals(Phase.Starting, program.chat.phase)
        assertTrue(program.chat.items.isEmpty())
    }

    @Test
    fun aCommandIsWordedAsTheDesktopWordsIt() {
        val tool = ToolItem(1, "c1")
        tool.absorb(JSONObject().put("kind", "execute").put("title", "bash").put("rawInput", JSONObject().put("command", "ls -la")))
        val words = tool.words("/work/app", "/home/me")
        assertEquals("Run", words.verb)
        assertEquals("ls -la", words.what)
        assertFalse(words.outside)
    }

    @Test
    fun diffsCountTheLinesThatChanged() {
        val tool = ToolItem(1, "e1")
        val content = JSONArray().put(JSONObject().put("type", "diff").put("path", "a").put("oldText", "x\ny\n").put("newText", "x\nz\n"))
        tool.absorb(JSONObject().put("kind", "edit").put("content", content))
        assertEquals("+1 -1", tool.countsText())
        assertNotNull(tool.diffs.single())
    }
}
