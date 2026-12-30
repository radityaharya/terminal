package app.terminal.phone.servers

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import app.terminal.phone.Nav
import app.terminal.phone.graphViewModel
import app.terminal.phone.keys.PickKey
import app.terminal.phone.ui.Confirm

/** Adds a host or changes one. */
@Composable
fun EditHostScreen(id: String, address: String, nav: Nav) {
    val model = graphViewModel(key = "edit-$id") { EditHostViewModel(it, id, address) }
    var picking by rememberSaveable { mutableStateOf(Picking.Nothing) }
    var leaving by remember { mutableStateOf(false) }
    val back = { if (model.changed && model.saved == null) leaving = true else nav.back() }

    BackHandler(enabled = model.changed && model.saved == null) { leaving = true }
    LaunchedEffect(model.saved) {
        val saved = model.saved ?: return@LaunchedEffect
        nav.back()
        if (saved.connect) nav.newTerminal(saved.id)
    }

    EditHostContent(
        EditHostState(model.form, model.adding, model.mayLackUser, model.groups, model.jumps),
        EditHostActions(
            back = back,
            edit = model::edit,
            pickKey = { picking = Picking.Key },
            pickJump = { picking = Picking.Jump },
            save = model::save
        )
    )
    when (picking) {
        Picking.Nothing -> Unit

        Picking.Key -> PickKey(model.form.key, { picking = Picking.Nothing }) {
            model.edit(model.form.copy(key = it))
            picking = Picking.Nothing
        }

        Picking.Jump -> JumpSheet(model.jumps, model.form.jump, { picking = Picking.Nothing }) {
            model.edit(model.form.copy(jump = it))
            picking = Picking.Nothing
        }
    }
    if (leaving) {
        Confirm("Discard changes?", "What you typed isn’t saved yet.", "Discard", { leaving = false }) { nav.back() }
    }
}

private enum class Picking { Nothing, Key, Jump }
