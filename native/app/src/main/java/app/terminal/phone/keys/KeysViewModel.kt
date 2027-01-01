package app.terminal.phone.keys

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.terminal.phone.AppGraph
import app.terminal.phone.servers.Saved
import app.terminal.phone.sync.BucketKey
import app.terminal.phone.sync.SyncState
import app.terminal.phone.sync.bucketKeyList
import app.terminal.phone.ui.Toasts
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.CoreException
import uniffi.terminal_core.PhoneKey

/** The keys that sync could bring to this phone. */
sealed interface FromSync {
    data object Hidden : FromSync

    /** Sync is on but keys don't go through it. */
    data object Off : FromSync

    data object Looking : FromSync

    data class Failed(val why: String) : FromSync

    data class Offer(val keys: List<BucketKey>, val saving: String? = null) : FromSync
}

data class KeysState(
    /** Null while they are read. */
    val keys: List<KeyItem>? = null,
    val sync: FromSync = FromSync.Hidden,
    val problem: String? = null
)

class KeysViewModel(private val graph: AppGraph) : ViewModel() {
    private val mutable = MutableStateFlow(KeysState())
    val state = mutable.asStateFlow()

    /** Also reads the keys again after something failed. */
    fun retry() {
        mutable.update { it.copy(problem = null) }
        refresh()
    }

    fun refresh() {
        viewModelScope.launch {
            val servers = graph.servers.all
            val keys = try {
                withContext(Dispatchers.IO) { read(servers) }
            } catch (failed: CoreException) {
                mutable.update { it.copy(keys = it.keys.orEmpty(), problem = failed.message) }
                return@launch
            }
            mutable.update { it.copy(keys = keys) }
            look(keys)
        }
    }

    private fun read(servers: List<Saved>): List<KeyItem> {
        val chosen = servers.associate { it.id to graph.profiles.serverKey(it.id) }
        return graph.profiles.keys().map { key ->
            val users = servers.filter { server ->
                chosen[server.id]?.let { it == key.path } ?: (key.path in server.identityFiles)
            }
            KeyItem(key, users.map { it.title })
        }
    }

    private suspend fun look(here: List<KeyItem>) {
        val status = graph.sync.status
        val from = when {
            !status.optBoolean("on") -> FromSync.Hidden

            !status.optBoolean("keys") -> FromSync.Off

            else -> {
                if (mutable.value.sync !is FromSync.Offer) mutable.update { it.copy(sync = FromSync.Looking) }
                try {
                    val prints = here.map { it.key.fingerprint }.toSet()
                    val there = withContext(Dispatchers.IO) { graph.profiles.bucketKeyList() }
                    FromSync.Offer(there.filter { it.kind.isNotEmpty() && it.fingerprint !in prints })
                } catch (failed: CoreException) {
                    FromSync.Failed(SyncState.words(failed))
                }
            }
        }
        mutable.update { it.copy(sync = from) }
    }

    fun save(key: BucketKey) {
        val offer = mutable.value.sync as? FromSync.Offer ?: return
        if (offer.saving != null) return
        mutable.update { it.copy(sync = offer.copy(saving = key.fingerprint), problem = null) }
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) { graph.profiles.syncSaveKey(key.fingerprint) }
                Toasts.show("Saved ${key.name} to this phone")
                refresh()
            } catch (failed: CoreException) {
                mutable.update { it.copy(sync = offer, problem = SyncState.words(failed)) }
            }
        }
    }

    fun delete(key: PhoneKey) {
        mutable.update { it.copy(problem = null) }
        viewModelScope.launch {
            try {
                val servers = graph.servers.all
                val users = withContext(Dispatchers.IO) {
                    val users = servers.filter { graph.profiles.serverKey(it.id) == key.path || key.path in it.identityFiles }
                    graph.profiles.removeKey(key.path)
                    users
                }
                // Their next connection must not reuse the login that this key opened.
                users.forEach { graph.connections.forget(it.id) }
                Toasts.show("Deleted ${key.name}")
            } catch (failed: CoreException) {
                mutable.update { it.copy(problem = failed.message) }
            }
            refresh()
        }
    }
}
