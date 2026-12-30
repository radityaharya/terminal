package app.terminal.phone.docker

import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Trash2
import uniffi.terminal_core.Connection
import uniffi.terminal_core.DockerImage
import uniffi.terminal_core.DockerItem
import uniffi.terminal_core.DockerNetwork
import uniffi.terminal_core.DockerVolume

/** An image, volume or network: its row, what its sheet says, and its removal if it has one. */
internal class Resource(
    val id: String,
    val title: String,
    val subtitle: String,
    /** A word about its use, when Docker tells. */
    val tag: String?,
    val details: List<String>,
    val removal: Change?
)

internal fun resources(kind: String, connection: Connection): List<Resource> = when (kind) {
    "images" -> connection.dockerImages().map(::image)
    "volumes" -> connection.dockerVolumes().map(::volume)
    else -> connection.dockerNetworks().map(::network)
}

private fun usedBy(names: List<String>) = if (names.isEmpty()) "Not used by a container" else "Used by ${names.joinToString()}"

private fun removal(id: String, title: String, detail: String, item: DockerItem) =
    Change(title, detail, "Remove", "Removing…", listOf(id), icon = Lucide.Trash2) { it.dockerRemove(item, id) }

internal fun image(image: DockerImage): Resource {
    val short = image.id.removePrefix("sha256:").take(12)
    val name = image.tags.firstOrNull()?.let(::shortImage) ?: "Untagged $short"
    return Resource(
        id = image.id,
        title = name,
        subtitle = "${image.size} · ${image.created}",
        tag = null,
        details = listOf(short) + image.tags,
        removal = removal(image.id, "Remove $name?", "Docker refuses while a container uses it.", DockerItem.IMAGE)
    )
}

internal fun volume(volume: DockerVolume) = Resource(
    id = volume.name,
    title = volume.name,
    subtitle = listOfNotNull(volume.project, volume.driver).joinToString(" · "),
    tag = if (volume.usedBy.isEmpty()) "Unused" else "In use",
    details = listOfNotNull(usedBy(volume.usedBy), volume.project?.let { "Project $it" }),
    removal = removal(volume.name, "Remove this volume?", "Its data is deleted for good.", DockerItem.VOLUME)
)

internal fun network(network: DockerNetwork) = Resource(
    id = network.id,
    title = network.name,
    subtitle = listOfNotNull(network.project, network.driver).joinToString(" · "),
    tag = when {
        network.builtIn -> "Built in"
        network.usedBy.isEmpty() -> "Unused"
        else -> "In use"
    },
    details = listOfNotNull(
        if (network.builtIn) "Comes with Docker" else usedBy(network.usedBy),
        network.project?.let { "Project $it" }
    ),
    removal = removal(network.id, "Remove ${network.name}?", "Docker refuses while a container is joined to it.", DockerItem.NETWORK)
        .takeUnless { network.builtIn }
)
