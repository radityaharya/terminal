package app.terminal.phone

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.navigation.NavBackStackEntry
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Server
import com.composables.icons.lucide.Settings
import com.composables.icons.lucide.SquareTerminal

/** The three places the app starts from. */
enum class Tab(val route: String, val label: String, val icon: ImageVector) {
    Hosts("hosts", "Hosts", Lucide.Server),
    Sessions("sessions", "Sessions", Lucide.SquareTerminal),
    Settings("settings", "Settings", Lucide.Settings);

    companion object {
        /** The tab that is shown, or null on a screen over the tabs. */
        fun of(entry: NavBackStackEntry?) = entries.find { it.route == entry?.destination?.route }
    }
}

@Composable
fun TabBar(current: Tab, open: Int, onTab: (Tab) -> Unit) {
    Column(Modifier.background(colors.panel)) {
        HorizontalDivider(color = colors.border)
        Row(Modifier.fillMaxWidth().navigationBarsPadding()) {
            for (tab in Tab.entries) {
                val on = tab == current
                Column(
                    Modifier.weight(1f).heightIn(min = 64.dp).selectable(on, role = Role.Tab) { onTab(tab) },
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center
                ) {
                    Box {
                        Box(
                            Modifier.size(56.dp, 28.dp).clip(RoundedCornerShape(50))
                                .background(if (on) colors.brand else Color.Transparent),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(tab.icon, null, Modifier.size(20.dp), tint = if (on) colors.brandForeground else colors.mutedForeground)
                        }
                        if (tab == Tab.Sessions && open > 0) Count(open, Modifier.align(Alignment.TopEnd).offset(4.dp, (-4).dp))
                    }
                    Text(tab.label, style = Type.tiny, color = if (on) colors.foreground else colors.mutedForeground)
                }
            }
        }
    }
}

/** How many terminals are open, on their tab. */
@Composable
private fun Count(open: Int, modifier: Modifier) {
    Text(
        if (open > 99) "99+" else open.toString(),
        modifier.clip(RoundedCornerShape(50)).background(colors.primary).padding(horizontal = 6.dp),
        style = Type.tiny,
        color = colors.primaryForeground
    )
}
