package app.terminal.phone.connection

import org.junit.Assert.assertEquals
import org.junit.Test

class KeepAliveTest {
    @Test
    fun `the notification counts what is open`() {
        assertEquals("1 terminal open", KeepAlive.describe(1, 0))
        assertEquals("2 ports open", KeepAlive.describe(0, 2))
        assertEquals("2 terminals and 1 port open", KeepAlive.describe(2, 1))
    }
}
