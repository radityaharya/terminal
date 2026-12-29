package app.terminal.phone.monitor

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import uniffi.terminal_core.MonitorLook
import uniffi.terminal_core.MonitorSample

/** The last look at a server, and the numbers its graphs show. Kept while the monitor is open. */
class Watch {
    var sample: MonitorSample? by mutableStateOf(null)
        private set

    var error: String? by mutableStateOf(null)
        private set

    /** Goes back into the next look, so that rates are worked out from it. */
    var look: MonitorLook? = null
        private set

    val cpu = History()
    val memory = History()
    val network = History()
    val disk = History()

    fun accept(next: MonitorSample) {
        look = next.look
        sample = next
        error = null
        cpu.push(next.cpu)
        memory.push(fraction(next.memory.used, next.memory.total) * 100)
        network.push(next.received + next.sent)
        disk.push(next.diskRead + next.diskWritten)
    }

    fun fail(text: String) {
        error = text
    }
}

/** The last [History.CAPACITY] values, oldest first. */
class History {
    val points = mutableStateListOf<Double>()

    fun push(value: Double) {
        points.add(value)
        if (points.size > CAPACITY) points.removeAt(0)
    }

    companion object {
        /** Two minutes and a half, at one look every two seconds. */
        const val CAPACITY = 90
    }
}
