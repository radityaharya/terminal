package app.terminal.phone.sync

import org.json.JSONArray
import org.json.JSONObject
import uniffi.terminal_core.Profiles

/** A key that another device put in the bucket. `kind` is empty when it can't be saved. */
data class BucketKey(val fingerprint: String, val name: String, val kind: String, val encrypted: Boolean)

/** A key of this phone that can be synced. */
data class LocalKey(val fingerprint: String, val name: String, val kind: String, val picked: Boolean)

/** What turning sync on would do, in numbers. */
data class SyncPreview(val arriving: Int = 0, val leaving: Int = 0, val replaced: Int = 0, val same: Int = 0, val settings: Int = 0)

private fun JSONArray.objects() = (0 until length()).map { getJSONObject(it) }

/** Asks the bucket, so it blocks and can throw. */
fun Profiles.bucketKeyList(): List<BucketKey> = JSONArray(syncBucketKeys()).objects().map {
    BucketKey(it.getString("fingerprint"), it.getString("name"), it.getString("kind"), it.optBoolean("encrypted"))
}

fun Profiles.localKeyList(picked: Set<String>): List<LocalKey> = JSONArray(syncLocalKeys()).objects().map {
    val print = it.getString("fingerprint")
    LocalKey(print, it.getString("path").substringAfterLast('/'), it.getString("kind"), print in picked)
}

fun syncPreview(json: String): SyncPreview {
    val it = JSONObject(json)
    return SyncPreview(
        it.optInt("arriving"),
        it.optInt("leaving"),
        it.optInt("replaced"),
        it.optInt("same"),
        it.optInt("settings")
    )
}
