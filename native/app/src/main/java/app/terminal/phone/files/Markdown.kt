package app.terminal.phone.files

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors

private val INLINE = Regex("`([^`]+)`|\\*\\*([^*]+)\\*\\*|\\*([^*\\n]+)\\*|\\[([^\\]]+)]\\((https?://[^)\\s]+)\\)")
private val BULLET = Regex("^\\s*([-*+]|\\d+\\.) +")

private fun inline(line: String): AnnotatedString = buildAnnotatedString {
    var at = 0
    for (match in INLINE.findAll(line)) {
        append(line.substring(at, match.range.first))
        val (code, bold, italic, label, url) = match.destructured
        when {
            code.isNotEmpty() -> withStyle(SpanStyle(fontFamily = Type.mono.fontFamily)) { append(code) }

            bold.isNotEmpty() -> withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(bold) }

            italic.isNotEmpty() -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { append(italic) }

            else -> withLink(LinkAnnotation.Url(url, TextLinkStyles(SpanStyle(textDecoration = TextDecoration.Underline)))) {
                append(label)
            }
        }
        at = match.range.last + 1
    }
    append(line.substring(at))
}

/** The parts of Markdown that notes and READMEs use: headings, lists, quotes, rules, code and inline marks. */
@Composable
internal fun Markdown(source: String) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val paragraph = StringBuilder()
        val blocks = mutableListOf<Pair<String, String>>()
        var code: StringBuilder? = null
        fun flush() {
            if (paragraph.isNotEmpty()) blocks.add("p" to paragraph.toString())
            paragraph.clear()
        }
        for (line in source.lines()) {
            val inside = code
            when {
                line.trimStart().startsWith("```") -> if (inside == null) {
                    flush()
                    code = StringBuilder()
                } else {
                    blocks.add("code" to inside.toString().trimEnd('\n'))
                    code = null
                }

                inside != null -> inside.appendLine(line)

                line.isBlank() -> flush()

                line.startsWith("#") -> {
                    flush()
                    blocks.add("h${line.takeWhile { it == '#' }.length}" to line.trimStart('#').trim())
                }

                line.trim().matches(Regex("([-*_] ?){3,}")) -> {
                    flush()
                    blocks.add("rule" to "")
                }

                BULLET.containsMatchIn(line) -> {
                    flush()
                    val mark = BULLET.find(line)!!
                    val sign = mark.groupValues[1].let { if (it.length == 1) "•" else it }
                    blocks.add("item" to "$sign ${line.substring(mark.range.last + 1)}")
                }

                line.startsWith(">") -> {
                    flush()
                    blocks.add("quote" to line.trimStart('>').trim())
                }

                else -> {
                    if (paragraph.isNotEmpty()) paragraph.append(' ')
                    paragraph.append(line.trim())
                }
            }
        }
        flush()
        code?.let { blocks.add("code" to it.toString()) }
        for ((kind, text) in blocks) {
            when (kind) {
                "h1" -> Text(inline(text), style = Type.title, color = colors.foreground)

                "h2", "h3", "h4", "h5", "h6" -> Text(inline(text), style = Type.headline, color = colors.foreground)

                "rule" -> HorizontalDivider(color = colors.border)

                "code" -> Row(
                    Modifier.fillMaxWidth().clip(
                        RoundedCornerShape(12.dp)
                    ).background(colors.muted).horizontalScroll(rememberScrollState()).padding(12.dp)
                ) {
                    Text(text, style = Type.mono, color = colors.foreground, softWrap = false)
                }

                "item" -> Text(inline(text), Modifier.padding(start = 8.dp), style = Type.body, color = colors.foreground)

                "quote" -> Text(inline(text), Modifier.padding(start = 12.dp), style = Type.body, color = colors.mutedForeground)

                else -> Text(inline(text), style = Type.body, color = colors.foreground)
            }
        }
    }
}
