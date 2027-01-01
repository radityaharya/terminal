package app.terminal.phone.terminal

import org.junit.Assert.assertEquals
import org.junit.Test

class TranscriptTest {
    @Test
    fun `characters that arrive in pieces stay whole`() {
        val transcript = Transcript(10)
        for (byte in "héllo 世界 🚀\n".toByteArray()) transcript.add(byteArrayOf(byte))
        assertEquals(listOf("héllo 世界 🚀"), transcript.find("世界"))
    }

    @Test
    fun `colours and overwritten text are left out`() {
        val transcript = Transcript(10)
        transcript.add("10%\r\u001b[32m100%\u001b[0m done\r\n$ ".toByteArray())
        assertEquals(listOf("100% done"), transcript.find("done"))
        assertEquals("$", transcript.glance)
    }
}
