package app.terminal.phone.files

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import uniffi.terminal_core.FileEntry

@Composable
internal fun NewItemSheet(folder: Boolean, inside: String, onEvent: (FilesEvent) -> Unit, close: () -> Unit) {
    NameSheet(
        title = if (folder) "New folder" else "New file",
        detail = "In $inside",
        start = "",
        selected = TextRange.Zero,
        label = "Name",
        action = if (folder) "Create folder" else "Create file",
        problem = ::nameProblem,
        onDismiss = close
    ) { onEvent(FilesEvent.Create(it, folder)) }
}

@Composable
internal fun RenameSheet(entry: FileEntry, onEvent: (FilesEvent) -> Unit, close: () -> Unit) {
    NameSheet(
        title = "Rename",
        detail = shownName(entry.path),
        start = entry.name,
        selected = TextRange(0, stemEnd(entry.name, entry.folder)),
        label = "Name",
        action = "Rename",
        problem = ::nameProblem,
        onDismiss = close
    ) { onEvent(FilesEvent.Rename(entry, it)) }
}

/** A path to type or paste. It may start at /, at ~ or at the folder on screen. */
@Composable
internal fun PathSheet(sheet: FileSheet.PathInput, onEvent: (FilesEvent) -> Unit, close: () -> Unit) {
    val entry = sheet.entries.singleOrNull()
    val (title, action) = when (sheet.purpose) {
        PathPurpose.GoTo -> "Go to a path" to "Go"
        PathPurpose.MoveTo -> "Move to a path" to "Move"
        PathPurpose.CopyTo -> "Copy to a path" to "Copy"
        PathPurpose.CompareWith -> "Compare ${entry?.name.orEmpty()}" to "Compare"
    }
    NameSheet(
        title = title,
        detail = if (sheet.purpose == PathPurpose.CompareWith) "With the file at this path." else null,
        start = sheet.start,
        // The whole path is selected, so that pasting replaces it.
        selected = if (sheet.purpose == PathPurpose.GoTo) TextRange(0, sheet.start.length) else TextRange(sheet.start.length),
        label = "Path",
        action = action,
        problem = { if (it.isBlank()) "Give a path." else null },
        onDismiss = close
    ) { onEvent(FilesEvent.PathGiven(sheet, it)) }
}

/** One thing to type, focused at once, with the keyboard’s own button doing it. */
@Composable
private fun NameSheet(
    title: String,
    detail: String?,
    start: String,
    selected: TextRange,
    label: String,
    action: String,
    problem: (String) -> String?,
    onDismiss: () -> Unit,
    run: (String) -> Unit
) {
    var value by remember { mutableStateOf(TextFieldValue(start, selected)) }
    val wrong = problem(value.text)
    val haptics = LocalHapticFeedback.current
    val focus = remember { FocusRequester() }
    val done = {
        if (wrong == null) {
            haptics.performHapticFeedback(HapticFeedbackType.Confirm)
            onDismiss()
            run(value.text.trim())
        }
    }
    Sheet(onDismiss, title, detail) {
        OutlinedTextField(
            value,
            { value = it },
            Modifier.fillMaxWidth().focusRequester(focus),
            label = { Text(label) },
            textStyle = Type.body,
            isError = wrong != null && value.text.isNotEmpty(),
            supportingText = if (wrong != null && value.text.isNotEmpty()) {
                { Text(wrong) }
            } else {
                null
            },
            shape = RoundedCornerShape(12.dp),
            keyboardOptions = KeyboardOptions(
                capitalization = KeyboardCapitalization.None,
                autoCorrectEnabled = false,
                imeAction = ImeAction.Done
            ),
            keyboardActions = KeyboardActions { done() },
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = colors.foreground,
                unfocusedBorderColor = colors.input,
                focusedLabelColor = colors.foreground
            )
        )
        LaunchedEffect(focus) { focus.requestFocus() }
        ActionButton(action, done, Modifier.fillMaxWidth(), enabled = wrong == null)
        ActionButton("Cancel", onDismiss, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}
