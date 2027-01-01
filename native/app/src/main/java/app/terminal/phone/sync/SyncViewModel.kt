package app.terminal.phone.sync

import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.terminal.phone.AppGraph
import app.terminal.phone.servers.Saved
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import uniffi.terminal_core.CoreException
import uniffi.terminal_core.Picture

/** Where the setup is. */
sealed interface SetupStep {
    data object Connect : SetupStep

    /** `make` when the bucket is new, so a passphrase is chosen rather than entered. */
    data class Passphrase(val make: Boolean) : SetupStep

    data class Review(val preview: SyncPreview, val make: Boolean) : SetupStep
}

data class OnState(
    /** The bucket’s address, without `https://`. */
    val address: String,
    val syncing: Boolean = false,
    /** Such as “just now”. Null before the first sync. */
    val lastSync: String? = null,
    /** What went wrong, in words, and the core's code for it. */
    val trouble: String? = null,
    val troubleCode: String? = null,
    val keys: Boolean = false,
    val localKeys: List<LocalKey> = emptyList(),
    /** Servers that want a key which isn't on this phone. */
    val needKeys: Int = 0
) {
    val bucket get() = address.trimEnd('/').substringAfterLast('/')
}

sealed interface SyncUiState {
    val busy: Boolean
    val problem: String?

    data object Loading : SyncUiState {
        override val busy = false
        override val problem: String? = null
    }

    data class Setup(
        val step: SetupStep,
        override val busy: Boolean = false,
        override val problem: String? = null,
        /** Said at the passphrase field. */
        val wrongPassphrase: String? = null
    ) : SyncUiState

    data class On(val on: OnState, override val busy: Boolean = false, override val problem: String? = null) : SyncUiState
}

private data class Local(
    val step: SetupStep? = null,
    val busy: Boolean = false,
    val problem: String? = null,
    val wrongPassphrase: String? = null,
    val looks: Int = 0
)

/**
 * Sets sync up and runs it. It holds no secret: passphrases and tokens pass through its calls and
 * are kept by nobody here.
 */
class SyncViewModel(private val graph: AppGraph) : ViewModel() {
    private val local = MutableStateFlow(Local())
    private val profiles get() = graph.profiles

    private var running: Job? = null

    /** What is known while sync is on. Null while it is off. It reads files, so it is worked out apart. */
    private val facts = combine(
        snapshotFlow { graph.sync.status to graph.servers.all },
        local.map { it.looks }.distinctUntilChanged()
    ) { saved, _ -> saved }
        .map { (status, servers) -> if (status.optBoolean("on")) read(status, servers) else null }
        .flowOn(Dispatchers.IO)

    val state = combine(facts, local) { on, local ->
        when {
            local.step != null -> SyncUiState.Setup(local.step, local.busy, local.problem, local.wrongPassphrase)
            on == null -> SyncUiState.Setup(SetupStep.Connect, local.busy, local.problem)
            else -> SyncUiState.On(on, local.busy, local.problem)
        }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), SyncUiState.Loading)

    private fun read(status: JSONObject, servers: List<Saved>): OnState {
        val picked = status.optJSONArray("picked")
            ?.let { array -> (0 until array.length()).map { array.getString(it) }.toSet() }
            .orEmpty()
        val trouble = status.optJSONObject("trouble")
        val keys = status.optBoolean("keys")
        return OnState(
            address = status.optString("address").removePrefix("https://"),
            syncing = status.optBoolean("syncing"),
            lastSync = if (status.isNull("lastSync")) null else SyncState.ago(status.getLong("lastSync"), System.currentTimeMillis()),
            trouble = trouble?.let { SyncState.words(it) },
            troubleCode = trouble?.optString("code"),
            keys = keys,
            localKeys = if (keys) profiles.localKeyList(picked) else emptyList(),
            needKeys = servers.count { lacksKey(it.id) }
        )
    }

    private fun lacksKey(serverId: String) = try {
        profiles.server(serverId).missingKeys.isNotEmpty()
    } catch (deleted: CoreException) {
        false
    }

    /** Keys may have been added elsewhere. */
    fun refresh() = local.update { it.copy(looks = it.looks + 1) }

    fun connect(address: String, token: String) = step { after(profiles.syncConnect(address, token)) }

    fun connectWithCode(code: String) = step { after(profiles.syncConnectWithCode(code)) }

    fun joinAgain() = step { after(profiles.syncConnectAgain()) }

    fun unlock(passphrase: String) = step {
        val make = (local.value.step as? SetupStep.Passphrase)?.make == true
        SetupStep.Review(syncPreview(profiles.syncUnlock(passphrase)), make)
    }

    fun confirm() = step { after(profiles.syncConfirm()) }

    /** The core answers `"make"`, `"join"` or `"on"`. */
    private fun after(json: String) = when (json.trim('"')) {
        "make" -> SetupStep.Passphrase(make = true)
        "join" -> SetupStep.Passphrase(make = false)
        else -> null
    }

    /** One step of the setup: one at a time, off the main thread, keeping what went wrong. */
    private fun step(call: () -> SetupStep?) {
        if (local.value.busy) return
        local.update { it.copy(busy = true, problem = null, wrongPassphrase = null) }
        running = viewModelScope.launch {
            try {
                val next = withContext(Dispatchers.IO) { call() }
                local.update { it.copy(step = next, busy = false) }
            } catch (failed: CoreException) {
                val why = SyncState.words(failed)
                val wrong = SyncState.code(failed) == "wrong_passphrase"
                local.update { it.copy(busy = false, problem = why.takeUnless { wrong }, wrongPassphrase = why.takeIf { wrong }) }
            }
        }
    }

    fun problem(text: String) = local.update { it.copy(problem = text) }

    /** The passphrase is being changed, so what was said about the last one no longer holds. */
    fun retyped() = local.update { it.copy(wrongPassphrase = null) }

    /** One step back through the setup. */
    fun back() {
        val step = local.value.step ?: return
        running?.cancel()
        if (step is SetupStep.Review) {
            local.update { it.copy(step = SetupStep.Passphrase(step.make), busy = false, problem = null, wrongPassphrase = null) }
        } else {
            viewModelScope.launch(Dispatchers.IO) { profiles.syncCancel() }
            local.update { it.copy(step = null, busy = false, problem = null, wrongPassphrase = null) }
        }
    }

    suspend fun madePassphrase(): String = withContext(Dispatchers.IO) { profiles.syncMadePassphrase() }

    fun syncNow() {
        viewModelScope.launch(Dispatchers.IO) { profiles.syncNow() }
    }

    fun chooseKeys(on: Boolean) = change { profiles.syncChooseKeys(on) }

    fun chooseKey(fingerprint: String, on: Boolean) = change { profiles.syncChooseKey(fingerprint, on) }

    fun turnOff() = change { profiles.syncTurnOff() }

    private fun change(call: () -> Unit) {
        local.update { it.copy(problem = null) }
        viewModelScope.launch {
            attempt(call)?.let { why -> local.update { it.copy(problem = why) } }
            refresh()
        }
    }

    /** These answer with what went wrong, or null, for the sheet that asked. */
    suspend fun replaceToken(token: String) = attempt { profiles.syncReplaceToken(token) }

    suspend fun changePassphrase(passphrase: String) = attempt { profiles.syncChangePassphrase(passphrase) }

    suspend fun startOver(passphrase: String) = attempt { profiles.syncStartOver(passphrase) }

    private suspend fun attempt(call: () -> Unit): String? = withContext(Dispatchers.IO) {
        try {
            call()
            null
        } catch (failed: CoreException) {
            SyncState.words(failed)
        }
    }

    /** The setup code as a picture. It holds the bucket's secret, so it is made only when asked for. */
    suspend fun setupPicture(): Picture? = withContext(Dispatchers.IO) {
        try {
            profiles.syncSetupPicture()
        } catch (failed: CoreException) {
            null
        }
    }

    suspend fun bucketKeys(): Result<List<BucketKey>> = withContext(Dispatchers.IO) {
        try {
            val here = profiles.keys().map { it.fingerprint }.toSet()
            Result.success(profiles.bucketKeyList().filterNot { it.fingerprint in here })
        } catch (failed: CoreException) {
            Result.failure(IllegalStateException(SyncState.words(failed)))
        }
    }

    suspend fun saveKey(fingerprint: String): String? {
        val why = attempt { profiles.syncSaveKey(fingerprint) }
        refresh()
        return why
    }
}
