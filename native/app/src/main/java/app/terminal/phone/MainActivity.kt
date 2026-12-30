package app.terminal.phone

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.lifecycle.lifecycleScope
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import app.terminal.phone.ai.AiScreen
import app.terminal.phone.connection.LoginSheet
import app.terminal.phone.docker.DockerScreen
import app.terminal.phone.files.FilesScreen
import app.terminal.phone.keys.KeysScreen
import app.terminal.phone.monitor.MonitorScreen
import app.terminal.phone.opencode.OpenCodeScreen
import app.terminal.phone.ports.PortsScreen
import app.terminal.phone.servers.EditServer
import app.terminal.phone.servers.Saved
import app.terminal.phone.servers.ServerHub
import app.terminal.phone.servers.ServerList
import app.terminal.phone.settings.SettingsScreen
import app.terminal.phone.settings.ThemeEditor
import app.terminal.phone.settings.ThemesScreen
import app.terminal.phone.sync.SyncScreen
import app.terminal.phone.terminal.SessionList
import app.terminal.phone.terminal.TerminalScreen
import app.terminal.phone.ui.TerminalTheme
import app.terminal.phone.ui.ToastHost
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.zellij.ZellijScreen
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Server
import com.composables.icons.lucide.Settings
import com.composables.icons.lucide.SquareTerminal
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val graph = (application as TerminalApp).graph
        // The notification keeps terminals connected; they open without it too. Without the other one,
        // Android 17 lets the app reach no server on the home network or a VPN.
        val wanted = listOfNotNull(
            Manifest.permission.ACCESS_LOCAL_NETWORK.takeIf { Build.VERSION.SDK_INT >= 37 },
            Manifest.permission.POST_NOTIFICATIONS.takeIf { Build.VERSION.SDK_INT >= 33 }
        ).filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (wanted.isNotEmpty()) requestPermissions(wanted.toTypedArray(), 0)
        setContent { CompositionLocalProvider(LocalGraph provides graph) { TerminalTheme { App() } } }
    }

    override fun onResume() {
        super.onResume()
        val graph = (application as TerminalApp).graph
        lifecycleScope.launch(Dispatchers.IO) { graph.profiles.focused() }
    }
}

private val features: Map<String, @Composable (Saved, Nav) -> Unit> = mapOf(
    "files" to { server, nav -> FilesScreen(server, nav) },
    "docker" to { server, nav -> DockerScreen(server, nav) },
    "monitor" to { server, nav -> MonitorScreen(server, nav) },
    "zellij" to { server, nav -> ZellijScreen(server, nav) },
    "ports" to { server, nav -> PortsScreen(server, nav) },
    "ai" to { server, nav -> AiScreen(server, nav) },
    "opencode" to { server, nav -> OpenCodeScreen(server, nav) }
)

private fun <T> glide() = tween<T>(280, easing = FastOutSlowInEasing)

@Composable
private fun App() {
    val graph = LocalGraph.current
    val servers = graph.servers
    val controller = rememberNavController()
    val nav = remember(controller) { Nav(controller, graph) }
    val route = controller.currentBackStackEntryAsState().value?.destination?.route
    Column(Modifier.fillMaxSize().background(colors.background)) {
        Box(Modifier.weight(1f)) {
            NavHost(
                controller,
                startDestination = "servers",
                enterTransition = { if (targetState.destination.route in tabs) fadeIn() else slideInHorizontally(glide()) { it } },
                exitTransition = {
                    if (targetState.destination.route in
                        tabs
                    ) {
                        fadeOut()
                    } else {
                        slideOutHorizontally(glide()) { -it / 4 } + fadeOut(glide())
                    }
                },
                popEnterTransition = {
                    if (initialState.destination.route in
                        tabs
                    ) {
                        fadeIn()
                    } else {
                        slideInHorizontally(glide()) { -it / 4 } + fadeIn(glide())
                    }
                },
                popExitTransition = { if (initialState.destination.route in tabs) fadeOut() else slideOutHorizontally(glide()) { it } }
            ) {
                composable("servers") { ServerList(servers, nav) }
                composable("sessions") { SessionList(nav) }
                composable("settings") { SettingsScreen(nav) }
                composable("sync") { SyncScreen(nav) }
                composable("keys") { KeysScreen(nav) }
                composable("themes") { ThemesScreen(nav) }
                composable("theme/{id}") { entry -> ThemeEditor(entry.arguments?.getString("id").orEmpty(), nav) }
                composable("edit/{id}") { entry -> EditServer(servers, entry.arguments?.getString("id").orEmpty(), nav) }
                composable("server/{id}") { entry -> servers.find(entry.arguments?.getString("id").orEmpty())?.let { ServerHub(it, nav) } }
                composable("server/{id}/{feature}") { entry ->
                    val server = servers.find(entry.arguments?.getString("id").orEmpty())
                    if (server != null) features[entry.arguments?.getString("feature")]?.invoke(server, nav)
                }
                composable("terminal/{key}") { entry -> TerminalScreen(entry.arguments?.getString("key").orEmpty(), nav) }
            }
            ToastHost(if (route in tabs) Modifier else Modifier.navigationBarsPadding())
        }
        if (route in tabs) TabBar(route, controller)
    }
    graph.prompts.current?.let { LoginSheet(it) }
}

private val tabs = listOf("servers", "sessions", "settings")

@Composable
private fun TabBar(route: String?, controller: NavHostController) {
    Column(Modifier.background(colors.panel)) {
        HorizontalDivider(color = colors.border)
        Row(Modifier.fillMaxWidth().navigationBarsPadding()) {
            for ((name, label, icon) in listOf(
                Triple("servers", "Servers", Lucide.Server),
                Triple("sessions", "Sessions", Lucide.SquareTerminal),
                Triple("settings", "Settings", Lucide.Settings)
            )) {
                val on = route == name
                Column(
                    Modifier.weight(1f).heightIn(min = 64.dp).clickable {
                        controller.navigate(name) {
                            popUpTo("servers") { saveState = true }
                            launchSingleTop = true
                            restoreState = true
                        }
                    },
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center
                ) {
                    Box(
                        Modifier.size(56.dp, 28.dp).clip(RoundedCornerShape(50)).background(if (on) colors.brand else Color.Transparent),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(icon, null, Modifier.size(20.dp), tint = if (on) colors.brandForeground else colors.mutedForeground)
                    }
                    Text(label, style = Type.tiny, color = if (on) colors.foreground else colors.mutedForeground)
                }
            }
        }
    }
}
