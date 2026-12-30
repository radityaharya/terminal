package app.terminal.phone.docker

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LogTextTest {
    @Test
    fun a_leading_timestamp_is_cut_to_the_time_of_day() {
        assertEquals(Stamp(31, "10:00:07"), stampOf("2026-12-30T10:00:07.123456789Z  up"))
        assertEquals(Stamp(26, "10:00:07"), stampOf("2026-12-30T10:00:07+01:00 up"))
        assertEquals(Stamp(20, "10:00:07"), stampOf("2026-12-30 10:00:07 up"))
        assertNull(stampOf("started at 2026-12-30T10:00:07Z"))
        assertNull(stampOf("2026-12-30 up"))
    }

    @Test
    fun a_level_is_named_as_programs_name_it() {
        assertEquals(Level.Error, levelOf("ERROR upstream timed out"))
        assertEquals(Level.Error, levelOf("2026/12/30 [error] 12#12: open failed"))
        assertEquals(Level.Error, levelOf("level=error msg=\"no route\""))
        assertEquals(Level.Error, levelOf("{\"level\":\"fatal\"}"))
        assertEquals(Level.Error, levelOf("error: no such file"))
        assertEquals(Level.Warning, levelOf("WARN slow query"))
        assertEquals(Level.Warning, levelOf("[warning] low disk"))
        assertNull(levelOf("GET /errors 200, 0 errors"))
        assertNull(levelOf("INFO recovered from an error"))
    }

    @Test
    fun searching_covers_name_and_image() {
        val found = grouped(CONTAINERS, null, "postgres").flatMap { it.members }
        assertEquals(listOf("db"), found.map { it.label })
        assertEquals(1, grouped(CONTAINERS, null, "GRAFANA").size)
    }
}
