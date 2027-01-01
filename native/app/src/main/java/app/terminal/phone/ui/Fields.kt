package app.terminal.phone.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.Eye
import com.composables.icons.lucide.EyeOff
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.X

/** The line at the foot of a page where one types what to find or to open, with a button to empty it. `trailing` is shown while there is text. */
@Composable
fun SearchBar(
    value: String,
    onChange: (String) -> Unit,
    hint: String,
    modifier: Modifier = Modifier,
    onGo: () -> Unit = {},
    trailing: (@Composable () -> Unit)? = null,
    keyboard: KeyboardType = KeyboardType.Text,
    /** What else can be done from here, while nothing is typed. */
    actions: (@Composable () -> Unit)? = null
) {
    BasicTextField(
        value, onChange, modifier.fillMaxWidth().semantics { contentDescription = hint },
        singleLine = true,
        textStyle = Type.mono.copy(
            fontSize = 15.sp,
            color = colors.foreground
        ),
        cursorBrush = SolidColor(colors.foreground),
        keyboardOptions = KeyboardOptions(
            capitalization = KeyboardCapitalization.None,
            autoCorrectEnabled = false,
            keyboardType = keyboard,
            imeAction = ImeAction.Go
        ),
        keyboardActions = KeyboardActions { onGo() },
        decorationBox = { field ->
            Row(
                Modifier.fillMaxWidth().height(52.dp).edged().padding(start = 16.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(Lucide.ChevronRight, null, Modifier.padding(end = 16.dp).size(20.dp), tint = colors.foreground)
                Box(Modifier.weight(1f)) {
                    if (value.isEmpty()) {
                        Text(
                            hint,
                            style = Type.mono.copy(fontSize = 15.sp),
                            color = colors.mutedForeground,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    field()
                }
                if (value.isNotEmpty()) {
                    if (trailing != null) trailing() else IconAction(Lucide.X, "Clear", { onChange("") }, colors.mutedForeground)
                } else {
                    actions?.invoke()
                }
            }
        }
    )
}

/** A field under its label. A secret one has a button that shows it. */
@Composable
fun Field(
    value: String,
    onChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    lines: Int = 1,
    options: KeyboardOptions = KeyboardOptions.Default,
    secret: Boolean = false,
    /** For what is copied exactly, such as an address. */
    exact: Boolean = false,
    hint: String? = null,
    problem: String? = null,
    onDone: (() -> Unit)? = null
) {
    var held by remember { mutableStateOf(TextFieldValue(value)) }
    val shown = held.copy(text = value)
    SideEffect { if (shown.selection != held.selection || shown.composition != held.composition) held = shown }
    Field(shown, {
        held = it
        if (it.text != value) onChange(it.text)
    }, label, modifier, lines, options, secret, exact, hint, problem, onDone)
}

/** A [Field] whose cursor and selection are the caller's, such as to start with a part of the text marked. */
@Composable
fun Field(
    value: TextFieldValue,
    onChange: (TextFieldValue) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    lines: Int = 1,
    options: KeyboardOptions = KeyboardOptions.Default,
    secret: Boolean = false,
    exact: Boolean = false,
    hint: String? = null,
    problem: String? = null,
    onDone: (() -> Unit)? = null
) {
    var shown by remember { mutableStateOf(false) }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, Modifier.clearAndSetSemantics {}, style = Type.label, color = colors.foreground)
        OutlinedTextField(
            value, onChange, Modifier.fillMaxWidth().semantics { contentDescription = label },
            placeholder = hint?.let { { Text(it, style = if (exact) Type.mono else Type.body) } },
            singleLine = lines == 1, minLines = lines, isError = problem != null,
            textStyle = if (exact) Type.mono.copy(fontSize = 16.sp, lineHeight = 22.sp) else Type.body,
            supportingText = problem?.let { { Text(it) } },
            trailingIcon = if (secret) {
                (
                    {
                        IconAction(if (shown) Lucide.EyeOff else Lucide.Eye, if (shown) "Hide" else "Show", {
                            shown =
                                !shown
                        })
                    }
                    )
            } else {
                null
            },
            shape = RoundedCornerShape(14.dp), keyboardOptions = options,
            keyboardActions = if (onDone == null) KeyboardActions.Default else KeyboardActions { onDone() },
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = colors.foreground,
                unfocusedBorderColor = colors.input,
                focusedPlaceholderColor = colors.mutedForeground,
                unfocusedPlaceholderColor = colors.mutedForeground
            ),
            visualTransformation = if (secret && !shown) PasswordVisualTransformation() else VisualTransformation.None
        )
    }
}

/** What is typed for a [Labelled] name, with a line under it. */
@Composable
fun LineField(
    value: String,
    onChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    options: KeyboardOptions = KeyboardOptions.Default,
    hint: String = "",
    problem: String? = null
) {
    Column {
        BasicTextField(
            value,
            onChange,
            modifier.fillMaxWidth().semantics { contentDescription = label },
            singleLine = true,
            textStyle = Type.strong.copy(color = colors.foreground),
            cursorBrush = SolidColor(colors.foreground),
            keyboardOptions = options,
            decorationBox = { field ->
                Labelled(label, Modifier.clearAndSetSemantics {}) {
                    if (value.isEmpty()) Text(hint, style = Type.body, color = colors.mutedForeground, maxLines = 1, softWrap = false)
                    field()
                }
            }
        )
        HorizontalDivider(color = if (problem == null) colors.border else colors.destructive)
        if (problem != null) Text(problem, Modifier.padding(top = 4.dp), style = Type.small, color = colors.destructive)
    }
}

/** A [Labelled] value that a press changes, with a line under it like a [LineField]. */
@Composable
fun LineChoice(value: String, label: String, onClick: () -> Unit) {
    Column {
        Labelled(label, Modifier.clickable(role = Role.Button, onClick = onClick)) {
            Text(value, style = Type.strong, color = colors.foreground, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
        }
        HorizontalDivider(color = colors.border)
    }
}
