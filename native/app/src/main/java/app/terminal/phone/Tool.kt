package app.terminal.phone

import androidx.compose.ui.graphics.vector.ImageVector
import app.terminal.phone.ui.Tile
import com.composables.icons.lucide.Activity
import com.composables.icons.lucide.Bot
import com.composables.icons.lucide.Container
import com.composables.icons.lucide.Folder
import com.composables.icons.lucide.Layers
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Network
import com.composables.icons.lucide.Sparkles

/** What can be done with a host besides opening a terminal, in the order every menu shows it. */
enum class Tool(val label: String, val icon: ImageVector) {
    Files("Files", Lucide.Folder),
    Docker("Docker", Lucide.Container),
    Monitor("Monitor", Lucide.Activity),
    Ports("Ports", Lucide.Network),
    Zellij("Zellij", Lucide.Layers),
    Ai("AI", Lucide.Sparkles),
    OpenCode("OpenCode", Lucide.Bot);

    companion object {
        fun tiles(onTool: (Tool) -> Unit) = entries.map { tool -> Tile(tool.label, tool.icon) { onTool(tool) } }
    }
}
