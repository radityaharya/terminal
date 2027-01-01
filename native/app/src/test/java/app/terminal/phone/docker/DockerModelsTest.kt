package app.terminal.phone.docker

import androidx.compose.foundation.layout.size
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DockerModelsTest {
    @Test
    fun the_summary_counts_each_container_once() {
        val counts = CONTAINERS.groupingBy { it.health }.eachCount()
        assertEquals(CONTAINERS.size, counts.values.sum())
        assertEquals(1, counts[Health.Unhealthy])
    }

    @Test
    fun an_image_loses_its_registry_and_digest() {
        assertEquals("shop/web:1", shortImage("registry.example.com:5000/shop/web:1@sha256:abc"))
        assertEquals("grafana/grafana", shortImage("grafana/grafana"))
    }

    @Test
    fun a_port_that_is_listed_for_both_addresses_is_one() {
        val found = ports(listOf("0.0.0.0:8080->80/tcp", ":::8080->80/tcp", "53/udp"))
        assertEquals(listOf(8080, null), found.map { it.published })
    }

    @Test
    fun docker_problems_come_with_their_fix() {
        assertEquals("sudo systemctl start docker", DockerProblem.from("Cannot connect to the Docker daemon at unix:///x.").command)
        assertNull(DockerProblem.from("Something else.").command)
    }

    @Test
    fun a_log_stays_bounded_and_keeps_its_line_numbers() {
        val buffer = LogBuffer(most = 1_000)
        for (index in 0 until 2_345) buffer.write("line $index\n".toByteArray())
        val lines = buffer.snapshot()
        assertEquals("line 2344", lines[lines.size - 1])
        assertEquals("line ${lines.dropped}", lines[0])
        assert(lines.size <= 1_000)
    }

    @Test
    fun a_line_that_arrives_in_pieces_is_whole() {
        val buffer = LogBuffer()
        buffer.write("\u001B[31mhel".toByteArray())
        buffer.write("lo\u001B[0m\r\nrest".toByteArray())
        buffer.end()
        val lines = buffer.snapshot()
        assertEquals("hello", lines[0])
        assertEquals("rest", lines[1])
    }

    @Test
    fun ages_fit_the_end_of_a_row() {
        assertEquals("3d", shortAge("Up 3 days"))
        assertEquals("1h", shortAge("Up About an hour"))
        assertEquals("0s", shortAge("Up Less than a second"))
        assertEquals("5mo", shortAge("5 months ago"))
        assertEquals("5m", shortAge("Exit code 1, 5 minutes ago"))
        assertEquals(null, shortAge("Created"))
    }
}
