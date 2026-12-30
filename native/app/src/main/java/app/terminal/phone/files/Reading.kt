package app.terminal.phone.files

import java.io.ByteArrayOutputStream
import java.io.InputStream

/** All of the stream, or null when it is longer than `limit`, so that a wrong pick can't fill the memory. */
internal fun InputStream.readUpTo(limit: Int): ByteArray? {
    val out = ByteArrayOutputStream()
    val chunk = ByteArray(64 * 1024)
    while (true) {
        val read = read(chunk)
        if (read < 0) return out.toByteArray()
        out.write(chunk, 0, read)
        if (out.size() > limit) return null
    }
}
