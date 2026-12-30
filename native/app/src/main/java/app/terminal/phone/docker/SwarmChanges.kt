package app.terminal.phone.docker

import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Trash2
import uniffi.terminal_core.DockerItem
import uniffi.terminal_core.DockerNode
import uniffi.terminal_core.DockerStack
import uniffi.terminal_core.DockerStored

internal fun drainChange(node: DockerNode) = if (node.availability == "drain") {
    Change("Make ${node.name} active?", "It takes new tasks again.", "Make active", "Changing…", listOf(node.id), false) {
        it.dockerNodeAvailability(node.id, false)
    }
} else {
    Change("Drain ${node.name}?", "Its tasks move to other nodes, and it takes no new ones.", "Drain", "Draining…", listOf(node.id)) {
        it.dockerNodeAvailability(node.id, true)
    }
}

internal fun removeNodeChange(node: DockerNode) = Change(
    "Remove ${node.name}?",
    "It leaves the swarm. It can join again later.",
    "Remove",
    "Removing…",
    listOf(node.id),
    icon = Lucide.Trash2
) {
    it.dockerRemove(DockerItem.NODE, node.id)
}

internal fun removeStackChange(stack: DockerStack) = Change(
    "Remove stack ${stack.name}?",
    "Its services, secrets, configs and networks are removed. Volumes stay.",
    "Remove",
    "Removing…",
    listOf(stack.name),
    icon = Lucide.Trash2
) { it.dockerRemove(DockerItem.STACK, stack.name) }

internal fun removeStoredChange(stored: DockerStored, kind: DockerItem) = Change(
    "Remove ${stored.name}?",
    "Services that use it can stop working. Docker refuses while one still uses it.",
    "Remove",
    "Removing…",
    listOf(stored.id),
    icon = Lucide.Trash2
) { it.dockerRemove(kind, stored.id) }
