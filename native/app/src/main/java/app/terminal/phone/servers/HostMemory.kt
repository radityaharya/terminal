package app.terminal.phone.servers

import android.content.Context

/** What this phone remembers about its list of hosts. None of it is synced. */
class HostMemory(context: Context) {
    private val used = context.getSharedPreferences("hosts-used", Context.MODE_PRIVATE)
    private val view = context.getSharedPreferences("hosts-view", Context.MODE_PRIVATE)

    fun use(serverId: String, at: Long = System.currentTimeMillis()) = used.edit().putLong(serverId, at).apply()

    /** When each server was last connected to or opened. */
    fun lastUsed(): Map<String, Long> = used.all.mapNotNull { (id, at) -> (at as? Long)?.let { id to it } }.toMap()

    fun collapsed(): Set<String> = view.getStringSet(COLLAPSED, null).orEmpty().toSet()

    fun setCollapsed(groups: Set<String>) = view.edit().putStringSet(COLLAPSED, groups).apply()

    private companion object {
        const val COLLAPSED = "collapsed"
    }
}
