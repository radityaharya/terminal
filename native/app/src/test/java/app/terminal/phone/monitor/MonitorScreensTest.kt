package app.terminal.phone.monitor

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import app.terminal.phone.PHONE
import app.terminal.phone.draw
import kotlin.math.sin
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.terminal_core.MonitorCardRate
import uniffi.terminal_core.MonitorDetail
import uniffi.terminal_core.MonitorDisk
import uniffi.terminal_core.MonitorDriveRate
import uniffi.terminal_core.MonitorLook
import uniffi.terminal_core.MonitorProcess
import uniffi.terminal_core.MonitorSample
import uniffi.terminal_core.MonitorService
import uniffi.terminal_core.MonitorServiceReport
import uniffi.terminal_core.MonitorServiceState
import uniffi.terminal_core.MonitorSpace
import uniffi.terminal_core.MonitorTemperature

private const val GB = 1_073_741_824uL

private val PROCESSES = listOf(
    MonitorProcess(812, 1, 10uL, "postgres", 41.2, 2uL * GB, false),
    MonitorProcess(2201, 2100, 11uL, "node", 22.0, GB / 2uL, true),
    MonitorProcess(
        9310,
        1,
        12uL,
        "a-process-with-a-very-long-name-that-does-not-fit-on-one-line-at-all",
        8.4,
        310uL * 1024uL * 1024uL,
        true
    ),
    MonitorProcess(1, 0, 1uL, "systemd", 0.1, 12uL * 1024uL * 1024uL, false)
) + (1..40).map { MonitorProcess(3000 + it, 1, 20uL, "worker-$it", 0.5, 40uL * 1024uL * 1024uL, true) }

private fun sample(cpu: Double, memory: ULong, disk: ULong) = MonitorSample(
    cpu = cpu,
    coreShares = (0 until 8).map { (cpu + it * 7) % 100 },
    cores = 8u,
    load = listOf(0.42, 0.35, 0.3),
    uptime = 273_600.0,
    memory = MonitorSpace(memory, 16uL * GB),
    memoryFree = minOf(2uL * GB, (16uL * GB - memory) / 4uL),
    swap = MonitorSpace(GB / 4uL, 4uL * GB),
    disks = listOf(
        MonitorDisk("/", MonitorSpace(disk, 100uL * GB)),
        MonitorDisk("/srv/a/very/long/mount/point/that/goes/on/for/ever/and/ever", MonitorSpace(10uL * GB, 500uL * GB))
    ),
    diskRead = 1_300_000.0,
    diskWritten = 420_000.0,
    received = 1_250_000.0,
    sent = 88_000.0,
    drives = listOf(MonitorDriveRate("nvme0n1", 1_300_000.0, 420_000.0, 12.0)),
    cards = listOf(MonitorCardRate("eth0", 1_250_000.0, 88_000.0)),
    temperatures = listOf(MonitorTemperature("Processor", 61.0, false), MonitorTemperature("Disk", 74.0, true)),
    processes = PROCESSES,
    look = MonitorLook(0.0, "", 0uL, 0uL, emptyList(), emptyList(), emptyList(), emptyList())
)

private fun ready(cpu: Double, memory: ULong, disk: ULong): MonitorState.Ready {
    var state = MonitorState.Ready(sample(cpu, memory, disk))
    for (step in 0..60) {
        val wave = (cpu * (0.7 + 0.3 * sin(step / 4.0))).coerceAtMost(100.0)
        state = state.accept(sample(wave, memory, disk).copy(received = 1_250_000.0 * (1 + sin(step / 3.0))))
    }
    return state.accept(sample(cpu, memory, disk))
}

private val SERVICES = ordered(
    listOf(
        MonitorService("nginx.service", false, MonitorServiceState.RUNNING, "A high performance web server"),
        MonitorService("backup-to-object-storage-every-night.service", true, MonitorServiceState.FAILED, "Nightly backup"),
        MonitorService("cron.service", false, MonitorServiceState.RUNNING, "Regular background program processing daemon"),
        MonitorService("certbot.service", false, MonitorServiceState.FINISHED, "Certbot"),
        MonitorService("bluetooth.service", false, MonitorServiceState.STOPPED, "Bluetooth service")
    )
)

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class MonitorScreensTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun page(name: String, tab: String, content: @androidx.compose.runtime.Composable () -> Unit) =
        compose.draw(name) { MonitorContent("web-01", tab, {}, {}, content) }

    @Test
    fun overview() = page("monitor-overview", "overview") { Overview(ready(34.0, 9uL * GB, 61uL * GB), {}) }

    @Test
    fun overview_high() = page("monitor-overview-high", "overview") { Overview(ready(97.0, 15uL * GB, 95uL * GB), {}) }

    @Test
    fun memory() = compose.draw("monitor-memory") { MemoryCard(sample(34.0, 9uL * GB, 61uL * GB)) }

    @Test
    fun loading() = page("monitor-loading", "overview") { Sampled(MonitorState.Loading, {}) {} }

    @Test
    fun failed() = page("monitor-failed", "overview") {
        Sampled(MonitorState.Failed("This server isn’t Linux, so there is nothing to read."), {}) {}
    }

    @Test
    fun processes() = page("monitor-processes", "processes") { Processes(ready(34.0, 9uL * GB, 61uL * GB), { _, _ -> }, {}) }

    @Test
    fun processes_no_match() = page("monitor-processes-none", "processes") {
        Processes(ready(34.0, 9uL * GB, 61uL * GB), { _, _ -> }, {}, startQuery = "nothing like this")
    }

    @Test
    fun process_sheet() = compose.draw("monitor-process-sheet") { ProcessSheet(PROCESSES[2], "systemd", false, {}, { _, _ -> }) }

    @Test
    fun confirm_end() = compose.draw("monitor-process-confirm") { ConfirmEnd(PROCESSES[1], true, {}) {} }

    @Test
    fun services() = page("monitor-services", "services") {
        val busy = mapOf(SERVICES[1].key to uniffi.terminal_core.MonitorVerb.RESTART)
        ServiceList(ServicesState(Services.Ready(false, SERVICES), busy = busy), {}, {})
    }

    @Test
    fun services_none() = page("monitor-services-none", "services") { ServiceList(ServicesState(Services.None), {}, {}) }

    @Test
    fun service_detail() = compose.draw("monitor-service") {
        val report = MonitorServiceReport(
            MonitorServiceState.FAILED,
            listOf(
                MonitorDetail("ActiveState", "failed"),
                MonitorDetail("UnitFileState", "enabled"),
                MonitorDetail("Result", "exit-code"),
                MonitorDetail("MemoryCurrent", "10485760"),
                MonitorDetail("FragmentPath", "/home/dev/.config/systemd/user/backup-to-object-storage-every-night.service")
            ),
            listOf(
                "2026-12-30T02:00:01+0000 host backup[991]: starting",
                "2026-12-30T02:00:09+0000 host backup[991]: could not reach storage.example.com: connection timed out"
            ),
            false
        )
        ServiceDetailContent("web-01", ServiceDetail(SERVICES[0], report), null, {}, {}, {}, {})
    }
}
