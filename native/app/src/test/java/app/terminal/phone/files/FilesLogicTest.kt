package app.terminal.phone.files

import org.junit.Assert.assertEquals
import org.junit.Test

class FilesLogicTest {
    @Test
    fun typedPathsAreResolved() {
        assertEquals("/etc", resolvePath(" /etc/ ", "/home/a", "/home/a"))
        assertEquals("/home/a/x", resolvePath("~/x", "/tmp", "/home/a"))
        assertEquals("/home/a", resolvePath("~", "/tmp", "/home/a"))
        assertEquals("/srv/b", resolvePath("../b", "/srv/a", "/home/a"))
        assertEquals("/", resolvePath("../../..", "/srv/a", "/home/a"))
    }

    @Test
    fun copiesGetFreeNames() {
        assertEquals("a copy.txt", copyName("a.txt", false, setOf("a.txt")))
        assertEquals("a copy 2.txt", copyName("a.txt", false, setOf("a.txt", "a copy.txt")))
        assertEquals(".env copy", copyName(".env", false, setOf(".env")))
        assertEquals("v1.2 copy", copyName("v1.2", true, setOf("v1.2")))
    }

    @Test
    fun uploadsQuoteTheNameAndKeepWhatIsThere() {
        assertEquals("'it'\\''s; rm -rf'", shellQuote("it's; rm -rf"))
        assertEquals("f='/a b'; cat > \"\$f\"", uploadCommand("/a b", replace = true))
        assertEquals("f='/a'; if [ -e \"\$f\" ] || [ -L \"\$f\" ]; then exit 5; fi; cat > \"\$f\"", uploadCommand("/a", false))
    }
}
