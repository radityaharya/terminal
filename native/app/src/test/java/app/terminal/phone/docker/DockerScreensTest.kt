package app.terminal.phone.docker

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import app.terminal.phone.PHONE
import app.terminal.phone.draw
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.terminal_core.DockerContainer
import uniffi.terminal_core.DockerImage
import uniffi.terminal_core.DockerItem
import uniffi.terminal_core.DockerNetwork
import uniffi.terminal_core.DockerNode
import uniffi.terminal_core.DockerService
import uniffi.terminal_core.DockerStack
import uniffi.terminal_core.DockerStored
import uniffi.terminal_core.DockerSwarm
import uniffi.terminal_core.DockerSwarmState
import uniffi.terminal_core.DockerTask
import uniffi.terminal_core.DockerVolume

internal fun container(
    name: String,
    service: String?,
    project: String?,
    image: String,
    state: String = "running",
    status: String = "Up 3 days",
    ports: List<String> = emptyList()
) = DockerContainer("id-$name", name, image, state, status, ports, project, service)

internal val CONTAINERS = listOf(
    container(
        "shop-web-1",
        "web",
        "shop",
        "registry.example.com/shop/web:2.4.1",
        ports = listOf("0.0.0.0:8080->80/tcp", ":::8080->80/tcp")
    ),
    container("shop-api-1", "api", "shop", "shop/api:2.4.1", status = "Up 3 days (healthy)", ports = listOf("127.0.0.1:3000->3000/tcp")),
    container("shop-db-1", "db", "shop", "postgres:17.2-alpine", ports = listOf("5432/tcp")),
    container("shop-worker-1", "worker", "shop", "shop/worker:2.4.1", status = "Up 2 minutes (unhealthy)"),
    container(
        "observability-grafana-1",
        "grafana",
        "observability-and-alerting",
        "grafana/grafana:11.4.0",
        "exited",
        "Exited (0) 2 hours ago"
    ),
    container(
        "a-container-with-a-very-long-name-that-goes-on-and-on-and-on",
        null,
        null,
        "registry.example.com/team/a-very-long-repository-name/and-an-even-longer-image-name:2026.12.30-build.4411",
        "exited",
        "Exited (1) 5 minutes ago"
    ),
    container("مخدم", null, null, "nginx:1.27", ports = listOf("0.0.0.0:80->80/tcp", "0.0.0.0:443->443/tcp"))
)

private val NONE = ContainerCalls({}, {}, {}, {}, {}, {}, {}, {}, {}, {}, { _, _ -> })
private val DETAIL = DetailCalls({}, {}, {}, {}, {}, {})
private val LOG = LogCalls({}, {}, {}, {}, {}, {})

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class DockerScreensTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun list(name: String, state: DockerState, changing: Changing = Changing()) = compose.draw(name) {
        ContainersContent("web-01", state, changing, NONE, {}, {}, {})
    }

    @Test
    fun containers() = list("docker-containers", DockerState(containers = Containers.Ready(CONTAINERS)))

    @Test
    fun working_and_failed() = list(
        "docker-containers-working",
        DockerState(containers = Containers.Ready(CONTAINERS), collapsed = setOf("observability-and-alerting")),
        Changing(
            busy = mapOf("id-shop-api-1" to "Restarting…", "id-shop-db-1" to "Stopping…"),
            failed = containerChange(CONTAINERS[0], uniffi.terminal_core.DockerAction.STOP) to "Error response from daemon: timed out."
        )
    )

    @Test
    fun filtered_to_nothing() = list(
        "docker-containers-filtered",
        DockerState(containers = Containers.Ready(CONTAINERS.take(3)), filter = Health.Unhealthy)
    )

    @Test
    fun searched() = list("docker-containers-search", DockerState(containers = Containers.Ready(CONTAINERS), query = "postgres"))

    @Test
    fun searched_to_nothing() =
        list("docker-containers-search-none", DockerState(containers = Containers.Ready(CONTAINERS), query = "redis"))

    @Test
    fun container_menu() = compose.draw("docker-container-menu") { ContainerMenu(CONTAINERS[0], false, NONE) {} }

    @Test
    fun filter() = compose.draw("docker-filter") { FilterSheet(CONTAINERS, Health.Unhealthy, {}, {}) }

    @Test
    fun loading() = list("docker-loading", DockerState())

    @Test
    fun empty() = list("docker-empty", DockerState(containers = Containers.Ready(emptyList())))

    @Test
    fun missing() = list(
        "docker-missing",
        DockerState(containers = Containers.Failed(DockerProblem.from("bash: line 1: docker: command not found")))
    )

    @Test
    fun no_permission() = list(
        "docker-permission",
        DockerState(
            containers = Containers.Failed(
                DockerProblem.from("permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock")
            )
        )
    )

    @Test
    fun detail() = compose.draw("docker-detail") {
        ContainerDetail("web-01", CONTAINERS[0], Joined("id-shop-web-1", listOf("shop_static"), listOf("shop_default")), Changing(), DETAIL)
    }

    @Test
    fun detail_stopped() = compose.draw("docker-detail-stopped") {
        ContainerDetail("web-01", CONTAINERS[5], null, Changing(busy = mapOf(CONTAINERS[5].id to "Starting…")), DETAIL)
    }

    @Test
    fun detail_exited() = compose.draw("docker-detail-exited") {
        ContainerDetail("web-01", CONTAINERS[4], null, Changing(), DETAIL)
    }

    @Test
    fun project_sheet() = compose.draw("docker-project-sheet") { ProjectSheet(grouped(CONTAINERS, null)[1], {}, {}, {}) }

    @Test
    fun networks_end() = compose.draw("docker-chips-end") {
        DockerHome("web-01", "swarm", {}, {}, false, {}) { SwarmList(Swarm.Loading, Changing(), {}, {}, {}, {}) }
    }

    @Test
    fun node_sheet() = compose.draw("docker-node-sheet") {
        NodeSheet(DockerNode("2", "node-2.example.com", false, false, false, "drain", "down"), {}, {})
    }

    @Test
    fun stack_sheet() = compose.draw("docker-stack-sheet") {
        val web = DockerService("s1", "shop_web", "shop", "shop/web:2.4.1", "replicated", 3u, 3u, emptyList())
        ResourceSheet(stack(DockerStack("shop", 2u), listOf(web, web.copy(name = "shop_worker"))), {}, {})
    }

    @Test
    fun secret_sheet() = compose.draw("docker-secret-sheet") {
        ResourceSheet(stored(DockerStored("x", "db_password", "3 days ago"), DockerItem.SECRET), {}, {})
    }

    @Test
    fun image_sheet() = compose.draw("docker-image-sheet") { ImageSheet("registry.example.com/shop/web:2.4.1", {}, {}) }

    @Test
    fun images() = compose.draw("docker-images") {
        val list = listOf(
            image(DockerImage("sha256:" + "a1".repeat(32), listOf("registry.example.com/shop/web:2.4.1"), "182MB", "3 days ago")),
            image(DockerImage("sha256:" + "b2".repeat(32), emptyList(), "1.2GB", "5 weeks ago")),
            image(DockerImage("sha256:" + "c3".repeat(32), listOf("postgres:17.2-alpine"), "274MB", "2 weeks ago"))
        )
        DockerHome("web-01", "images", {}, {}, false, {}) { ResourceList("images", Resources.Ready(list), Changing(), {}, {}, {}) }
    }

    @Test
    fun volume_sheet() = compose.draw("docker-volume-sheet") {
        ResourceSheet(volume(DockerVolume("shop_pgdata", "local", "shop", listOf("shop-db-1"))), {}, {})
    }

    @Test
    fun networks() = compose.draw("docker-networks") {
        val list = listOf(
            network(DockerNetwork("n1", "bridge", "bridge", true, null, emptyList())),
            network(DockerNetwork("n2", "shop_default", "bridge", false, "shop", listOf("shop-web-1"))),
            network(DockerNetwork("n3", "old_network_nobody_uses", "bridge", false, null, emptyList()))
        )
        DockerHome("web-01", "networks", {}, {}, false, {}) { ResourceList("networks", Resources.Ready(list), Changing(), {}, {}, {}) }
    }

    @Test
    fun swarm() = compose.draw("docker-swarm") {
        val swarm = DockerSwarm(
            DockerSwarmState.MANAGER,
            null,
            emptyList(),
            listOf(
                DockerNode("1", "node-1.example.com", true, true, false, "active", "ready"),
                DockerNode("2", "node-2.example.com", false, false, false, "drain", "down")
            ),
            listOf(
                DockerService("s1", "shop_web", "shop", "shop/web:2.4.1", "replicated", 3u, 3u, emptyList()),
                DockerService("s2", "shop_worker", "shop", "shop/worker:2.4.1", "replicated", 1u, 4u, emptyList())
            ),
            listOf(DockerStack("shop", 2u))
        )
        val state = Swarm.Ready(swarm, listOf(DockerStored("x", "db_password", "3 days ago")), emptyList())
        DockerHome("web-01", "swarm", {}, {}, false, {}) { SwarmList(state, Changing(), {}, {}, {}, {}) }
    }

    private fun service(name: String, replicas: Int?) = compose.draw(name) {
        val tasks = listOf(
            DockerTask("t1", "shop_web.1", "node-1.example.com", "shop/web:2.4.1", "running", "running", "2 hours ago", null),
            DockerTask("t2", "shop_web.2", "node-2.example.com", "shop/web:2.4.1", "running", "failed", "1 minute ago", "no such image")
        )
        val calls = ServiceCalls({}, {}, {}, {}, {}, {}, {}, {}, {})
        ServiceContent("web-01", "shop_web", ServiceState(tasks), Changing(), calls, replicas)
    }

    @Test
    fun service() = service("docker-service", null)

    @Test
    fun service_scaling() = service("docker-service-scale", 4)

    private fun lines(): LogLines {
        val buffer = LogBuffer()
        for (index in 1..60) {
            val level = when {
                index % 13 == 0 -> "ERROR upstream timed out while reading from 192.0.2.44"
                index % 17 == 0 -> "WARN slow query took 2.1 s"
                else -> "INFO request served"
            }
            buffer.write("2026-12-30T10:00:${"%02d".format(index % 60)}Z $level id=$index path=/api/orders?page=$index\n".toByteArray())
        }
        return buffer.snapshot()
    }

    @Test
    fun logs() = compose.draw("docker-logs") { LogsContent("web", LogsState(lines(), LogPhase.Following), LOG) }

    @Test
    fun logs_paused() = compose.draw("docker-logs-paused") {
        LogsContent("web", LogsState(lines(), LogPhase.Following), LOG, startPaused = true)
    }

    @Test
    fun logs_find() = compose.draw("docker-logs-find") {
        val lines = lines()
        LogsContent("web", LogsState(lines, LogPhase.Following, Find().over(lines, "error")), LOG, startPaused = true)
    }

    @Test
    fun logs_failed() = compose.draw("docker-logs-failed") {
        LogsContent("web", LogsState(phase = LogPhase.Failed("No such container.")), LOG)
    }
}
