package app.terminal.phone.servers

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SshTargetTest {
    private fun target(user: String, host: String, port: Int? = null, explicit: Boolean = false) = SshTarget(user, host, port, explicit)

    @Test
    fun addresses() {
        assertEquals(target("root", "example.com"), parseSshTarget(" root@example.com "))
        assertEquals(target("root", "192.0.2.1", 2222), parseSshTarget("root@192.0.2.1:2222"))
        assertEquals(target("", "example.com"), parseSshTarget("example.com"))
        assertEquals(target("", "example.com", 22), parseSshTarget("example.com:22"))
        assertEquals(target("me@corp.example", "host"), parseSshTarget("me@corp.example@host"))
    }

    @Test
    fun ipv6() {
        assertEquals(target("root", "2001:db8::1", 22), parseSshTarget("root@[2001:db8::1]:22"))
        assertEquals(target("root", "::1"), parseSshTarget("root@[::1]"))
        assertEquals(target("root", "fe80::1%wlan0"), parseSshTarget("root@fe80::1%wlan0"))
        assertNull(parseSshTarget("root@[::1"))
        assertNull(parseSshTarget("root@[::1]x"))
        assertNull(parseSshTarget("root@[::1]22"))
    }

    @Test
    fun commands() {
        val expected = target("me", "example.com", 2222, explicit = true)
        assertEquals(expected, parseSshTarget("ssh me@example.com -p 2222"))
        assertEquals(expected, parseSshTarget("ssh -p 2222 me@example.com"))
        assertEquals(expected, parseSshTarget("$ ssh -p2222 -v -i ~/.ssh/id me@example.com"))
        assertEquals(expected, parseSshTarget("ssh -l me -p 2222 example.com"))
        assertEquals(expected, parseSshTarget("ssh://me@example.com:2222/"))
        assertEquals(target("me", "example.com", 2200), parseSshTarget("me@example.com -p 2200"))
    }

    @Test
    fun not_addresses() {
        for (text in listOf(
            "", "ssh", "two words", "ssh me@host uptime", "@host", "me@", "me:secret@host", "me@host:0", "me@host:70000",
            "me@host:abc", "ssh -p x me@host", "ssh me@host -p", "me@-oProxyCommand=x", "http://example.com"
        )) {
            assertNull(text, parseSshTarget(text))
        }
    }

    @Test
    fun command_to_copy() {
        assertEquals("ssh root@example.com", sshCommand(Saved(host = "example.com", user = "root", port = 22), emptyList()))
        assertEquals("ssh root@::1 -p 2222", sshCommand(Saved(host = "::1", user = "root", port = 2222), emptyList()))
        assertEquals("ssh 'a b@host'", sshCommand(Saved(host = "host", user = "a b"), emptyList()))
        val jumps = listOf(Saved(host = "::2", user = "j", port = 2200), Saved(host = "far"))
        assertEquals("ssh -J j@[::2]:2200,far me@host", sshCommand(Saved(host = "host", user = "me"), jumps))
    }

    @Test
    fun edit_form_splits_a_paste_but_not_typing() {
        assertEquals(HostForm("example.com", "me", "2222"), HostForm().withAddress("ssh me@example.com -p 2222"))
        assertEquals(HostForm("root@h"), HostForm("root@").withAddress("root@h"))
        assertEquals(HostForm("h", "root"), HostForm("root@h").split())
        assertNull(HostForm("me@example.com").missing(mayLackUser = false))
        assertEquals("Needs a user, such as root.", HostForm("example.com").missing(mayLackUser = false))
    }

    @Test
    fun ipv6_address_keeps_its_port_apart() {
        assertEquals("root@[::1]:2222", Saved(host = "::1", user = "root", port = 2222).address)
    }
}
