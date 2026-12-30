package app.terminal.phone.docker

import android.os.Looper
import app.terminal.phone.monitor.MonitorState
import app.terminal.phone.monitor.MonitorViewModel
import app.terminal.phone.ports.Forwards
import java.time.Duration
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import uniffi.terminal_core.Connection
import uniffi.terminal_core.CoreException
import uniffi.terminal_core.DockerContainer
import uniffi.terminal_core.MonitorLook
import uniffi.terminal_core.MonitorSample
import uniffi.terminal_core.NoHandle

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class PollingTest {
    private val screen = CoroutineScope(Dispatchers.Main)
    private val logins = AtomicInteger()
    private val reads = AtomicInteger()

    @After
    fun leave() = screen.cancel()

    private val refused: () -> Connection = {
        logins.incrementAndGet()
        throw CoreException.Failed("web-01: permission denied (password).")
    }

    /** Logged in, but every command fails. */
    private val broken: () -> Connection = {
        logins.incrementAndGet()
        object : Connection(NoHandle) {
            override fun dockerContainers(): List<DockerContainer> = fail()

            override fun systemSample(before: MonitorLook?): MonitorSample = fail()

            private fun fail(): Nothing {
                reads.incrementAndGet()
                throw CoreException.Failed("The command didn’t finish.")
            }
        }
    }

    /** Lets several rounds of polling pass. */
    private fun pass(rounds: Int = 4) = repeat(rounds) {
        repeat(10) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(6))
    }

    private fun docker(connect: () -> Connection) = DockerViewModel("web-01", connect, {}, Forwards())

    @Test
    fun dockerStopsAfterAFailedLoginUntilAskedAgain() {
        val model = docker(refused)
        screen.launch { model.watch() }
        pass()
        assertEquals(1, logins.get())
        assertTrue(model.state.value.containers is Containers.Failed)
        model.refresh()
        pass()
        assertEquals(2, logins.get())
    }

    @Test
    fun monitorStopsAfterAFailedLoginUntilAskedAgain() {
        val model = MonitorViewModel(refused)
        screen.launch { model.watch() }
        pass()
        assertEquals(1, logins.get())
        assertTrue(model.state.value is MonitorState.Failed)
        model.retry()
        pass()
        assertEquals(2, logins.get())
    }

    @Test
    fun aFailedCommandIsTriedAgain() {
        val docker = docker(broken)
        val monitor = MonitorViewModel(broken)
        screen.launch { docker.watch() }
        screen.launch { monitor.watch() }
        pass()
        assertTrue("${reads.get()} reads", reads.get() >= 6)
    }
}
