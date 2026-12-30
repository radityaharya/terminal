package app.terminal.phone.docker

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import uniffi.terminal_core.DockerContainer

/** How many run, are stopped and are unwell. Each part shows only those when tapped. */
@Composable
internal fun Summary(containers: List<DockerContainer>, filter: Health?, onFilter: (Health) -> Unit) {
    val counts = containers.groupingBy { it.health }.eachCount()
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (health in Health.entries) {
            val count = counts[health] ?: 0
            val on = filter == health
            val dot = when (health) {
                Health.Running -> colors.success
                Health.Stopped -> colors.mutedForeground
                Health.Unhealthy -> if (count > 0) colors.destructive else colors.mutedForeground
            }
            Column(
                Modifier.weight(1f).heightIn(min = 64.dp).clip(RoundedCornerShape(14.dp))
                    .background(if (on) colors.muted else colors.card)
                    .border(if (on) 2.dp else 1.dp, if (on) colors.foreground else colors.border, RoundedCornerShape(14.dp))
                    .toggleable(on, role = Role.Checkbox) { onFilter(health) }
                    .padding(horizontal = 12.dp, vertical = 8.dp)
            ) {
                Text(
                    "$count",
                    style = Type.mono.copy(fontSize = 22.sp, lineHeight = 28.sp),
                    color = if (health == Health.Unhealthy && count > 0) colors.destructive else colors.foreground
                )
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box(Modifier.size(8.dp).clip(CircleShape).background(dot))
                    Text(health.word, style = Type.tiny, color = colors.mutedForeground, maxLines = 1)
                }
            }
        }
    }
}
