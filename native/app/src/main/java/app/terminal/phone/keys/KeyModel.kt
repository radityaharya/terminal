package app.terminal.phone.keys

import uniffi.terminal_core.PhoneKey

/** A key and the servers that sign in with it. */
data class KeyItem(val key: PhoneKey, val usedBy: List<String> = emptyList())

/** `ssh-ed25519` as people call it. */
fun kindName(kind: String) = when {
    kind == "ssh-ed25519" -> "Ed25519"
    kind == "ssh-rsa" -> "RSA"
    kind.startsWith("ecdsa-sha2-nistp") -> "ECDSA P-" + kind.removePrefix("ecdsa-sha2-nistp")
    else -> kind
}

/** The two ends of a fingerprint, which is enough to tell keys apart at a glance. */
fun shortPrint(fingerprint: String): String {
    val body = fingerprint.removePrefix("SHA256:")
    return if (body.length <= 12) body else "${body.take(6)}…${body.takeLast(4)}"
}

val PhoneKey.about get() = kindName(kind) + if (encrypted) " · has a passphrase" else ""

private fun quoted(text: String) = "'" + text.replace("'", "'\\''") + "'"

/**
 * One line to paste into a shell on a server that lets the key in. It makes the folder and the
 * file with the rights sshd insists on, and adds the key only if it isn't there yet.
 */
fun installCommand(publicLine: String): String {
    val line = publicLine.replace(Regex("[\\r\\n]+"), " ").trim()
    // Type and body, without the name: the same key under another name is still there.
    val key = line.split(' ').take(2).joinToString(" ")
    val file = "~/.ssh/authorized_keys"
    return "mkdir -p ~/.ssh && chmod 700 ~/.ssh && touch $file && chmod 600 $file && " +
        "{ grep -qF ${quoted(key)} $file || { [ -z \"\$(tail -c 1 $file)\" ] || echo >> $file; " +
        "printf '%s\\n' ${quoted(line)} >> $file; }; }"
}
