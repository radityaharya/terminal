package app.terminal.phone.settings

/** Small secrets by name, grouped by the `service` they are for. Calls may take a moment. */
interface Secrets {
    fun get(service: String, name: String): String?

    /** `null` removes it. False when it couldn’t be done. */
    fun set(service: String, name: String, secret: String?): Boolean

    /** Whether there is one whose name begins with `start`. */
    fun has(service: String, start: String): Boolean

    fun removeAll(service: String, start: String)
}
