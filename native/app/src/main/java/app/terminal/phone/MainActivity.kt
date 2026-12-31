package app.terminal.phone

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.SharedTransitionLayout
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.lifecycleScope
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import app.terminal.phone.ai.AiScreen
import app.terminal.phone.connection.LoginSheet
import app.terminal.phone.docker.DockerScreen
import app.terminal.phone.files.FilesScreen
import app.terminal.phone.keys.KeysScreen
import app.terminal.phone.monitor.MonitorScreen
import app.terminal.phone.opencode.OpenCodeScreen
import app.terminal.phone.ports.PortsScreen
import app.terminal.phone.servers.EditHostScreen
import app.terminal.phone.servers.HostMemory
import app.terminal.phone.servers.HostsScreen
import app.terminal.phone.servers.LocalHost
import app.terminal.phone.servers.Mark
import app.terminal.phone.servers.PROMPT_HEIGHT
import app.terminal.phone.servers.Saved
import app.terminal.phone.settings.SettingsScreen
import app.terminal.phone.settings.ThemeEditor
import app.terminal.phone.settings.ThemesScreen
import app.terminal.phone.sync.SyncScreen
import app.terminal.phone.terminal.TerminalScreen
import app.terminal.phone.ui.Staged
import app.terminal.phone.ui.TerminalTheme
import app.terminal.phone.ui.ToastHost
import app.terminal.phone.ui.colors
import app.terminal.phone.zellij.ZellijScreen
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

private fun <T> glide() = tween<T>(280, easing = FastOutSlowInEasing)

@Composable
private fun App() {
    val graph = LocalGraph.current
    val servers = graph.servers
    val controller = rememberNavController()
    val context = LocalContext.current.applicationContext
    val nav = remember(controller) { Nav(controller, graph, HostMemory(context)) }
    val hostList = rememberLazyListState()
    val home = controller.currentBackStackEntryAsState().value?.destination?.route == HOME
    Box(Modifier.fillMaxSize().background(colors.background)) {
        SharedTransitionLayout {
            NavHost(
                controller,
                startDestination = HOME,
                // A terminal grows out of its preview, or fades in where there is none. Other screens slide in over what they came from.
                enterTransition = { if (targetState.isTerminal) fadeIn(glide()) else slideInHorizontally(glide()) { it } },
                exitTransition = {
                    if (targetState.isTerminal) {
                        fadeOut(glide())
                    } else {
                        slideOutHorizontally(glide()) { -it / 4 } +
                            fadeOut(glide())
                    }
                },
                popEnterTransition = {
                    if (initialState.isTerminal) fadeIn(glide()) else slideInHorizontally(glide()) { -it / 4 } + fadeIn(glide())
                },
                popExitTransition = { if (initialState.isTerminal) fadeOut(glide()) else slideOutHorizontally(glide()) { it } }
            ) {
                composable(HOME) { Staged(this) { HostsScreen(nav, hostList) } }
                composable("settings") { SettingsScreen(nav) }
                composable("sync") { SyncScreen(nav) }
                composable("keys") { KeysScreen(nav) }
                composable("themes") { ThemesScreen(nav) }
                composable("theme/{id}") { entry -> ThemeEditor(entry.arguments?.getString("id").orEmpty(), nav) }
                composable(
                    "edit/{id}?address={address}",
                    listOf(
                        navArgument("address") {
                            type = NavType.StringType
                            defaultValue = ""
                        }
                    )
                ) { entry ->
                    EditHostScreen(entry.arguments?.getString("id").orEmpty(), entry.arguments?.getString("address").orEmpty(), nav)
                }
                composable("host/{id}/{tool}") { entry ->
                    val server = servers.find(entry.arguments?.getString("id").orEmpty())
                    val tool = Tool.entries.find { it.name == entry.arguments?.getString("tool") }
                    if (server != null && tool != null) ToolScreen(tool, server, nav)
                }
                composable(TERMINAL) { entry -> Staged(this) { TerminalScreen(entry.arguments?.getString("key").orEmpty(), nav) } }
            }
        }
        // At home the prompt has the foot of the screen.
        val room = Modifier.windowInsetsPadding(WindowInsets.ime.union(WindowInsets.navigationBars))
        ToastHost(if (home) room.padding(bottom = PROMPT_HEIGHT) else room)
    }
    graph.prompts.current?.let { LoginSheet(it) }
}

private const val HOME = "hosts"
private const val TERMINAL = "terminal/{key}"

private val NavBackStackEntry.isTerminal get() = destination.route == TERMINAL

@Composable
private fun ToolScreen(tool: Tool, server: Saved, nav: Nav) =
    CompositionLocalProvider(LocalHost provides Mark.of(server.title, server.color)) {
        when (tool) {
            Tool.Files -> FilesScreen(server, nav)
            Tool.Docker -> DockerScreen(server, nav)
            Tool.Monitor -> MonitorScreen(server, nav)
            Tool.Ports -> PortsScreen(server, nav)
            Tool.Zellij -> ZellijScreen(server, nav)
            Tool.Ai -> AiScreen(server, nav)
            Tool.OpenCode -> OpenCodeScreen(server, nav)
        }
    }
