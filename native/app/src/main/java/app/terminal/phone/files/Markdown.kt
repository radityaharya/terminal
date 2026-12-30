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
import androidx.compose.runtime.remember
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
private val RULE = Regex("([-*_] ?){3,}")

internal enum class BlockKind { Paragraph, Title, Heading, Rule, Code, Item, Quote }

internal data class MarkdownBlock(val kind: BlockKind, val text: String)

/** The parts of Markdown that notes and READMEs use: headings, lists, quotes, rules and code. */
internal fun markdownBlocks(source: String): List<MarkdownBlock> {
    val blocks = mutableListOf<MarkdownBlock>()
    val paragraph = StringBuilder()
    var code: StringBuilder? = null
    fun flush() {
        if (paragraph.isNotEmpty()) blocks.add(MarkdownBlock(BlockKind.Paragraph, paragraph.toString()))
        paragraph.clear()
    }
    fun add(kind: BlockKind, text: String) {
        flush()
        blocks.add(MarkdownBlock(kind, text))
    }
    for (line in source.lines()) {
        val inside = code
        val bullet = BULLET.find(line)
        when {
            line.trimStart().startsWith("```") -> if (inside == null) {
                flush()
                code = StringBuilder()
            } else {
                add(BlockKind.Code, inside.toString().trimEnd('\n'))
                code = null
            }

            inside != null -> inside.appendLine(line)

            line.isBlank() -> flush()

            line.startsWith("#") -> {
                val kind = if (line.startsWith("##")) BlockKind.Heading else BlockKind.Title
                add(kind, line.trimStart('#').trim())
            }

            RULE.matches(line.trim()) -> add(BlockKind.Rule, "")

            bullet != null -> {
                val mark = bullet.groupValues[1]
                val sign = if (mark.length == 1) "•" else mark
                add(BlockKind.Item, "$sign ${line.substring(bullet.range.last + 1)}")
            }

            line.startsWith(">") -> add(BlockKind.Quote, line.trimStart('>').trim())

            else -> {
                if (paragraph.isNotEmpty()) paragraph.append(' ')
                paragraph.append(line.trim())
            }
        }
    }
    flush()
    code?.let { blocks.add(MarkdownBlock(BlockKind.Code, it.toString().trimEnd('\n'))) }
    return blocks
}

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

@Composable
internal fun Markdown(source: String) {
    val blocks = remember(source) { markdownBlocks(source) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (block in blocks) MarkdownPart(block)
    }
}

@Composable
internal fun MarkdownPart(block: MarkdownBlock) {
    val text = block.text
    when (block.kind) {
        BlockKind.Title -> Text(inline(text), style = Type.title, color = colors.foreground)

        BlockKind.Heading -> Text(inline(text), style = Type.headline, color = colors.foreground)

        BlockKind.Rule -> HorizontalDivider(color = colors.border)

        BlockKind.Code -> Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.muted)
                .horizontalScroll(rememberScrollState()).padding(12.dp)
        ) { Text(text, style = Type.mono, color = colors.foreground, softWrap = false) }

        BlockKind.Item -> Text(inline(text), Modifier.padding(start = 8.dp), style = Type.body, color = colors.foreground)

        BlockKind.Quote -> Text(inline(text), Modifier.padding(start = 12.dp), style = Type.body, color = colors.mutedForeground)

        BlockKind.Paragraph -> Text(inline(text), style = Type.body, color = colors.foreground)
    }
}
