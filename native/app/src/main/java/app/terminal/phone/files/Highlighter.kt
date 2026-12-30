package app.terminal.phone.files

import androidx.compose.foundation.text.input.OutputTransformation
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.font.FontWeight
import app.terminal.phone.ui.Palette

private val HASHED = setOf("sh", "bash", "zsh", "py", "rb", "toml", "yaml", "yml", "conf", "ini", "env", "dockerfile", "makefile")
private val SLASHED = setOf("rs", "kt", "java", "js", "jsx", "ts", "tsx", "go", "c", "h", "cpp", "hpp", "cs", "swift", "css", "php")

private const val KEYWORDS = "as async await break case class const continue def do done elif else enum esac fi fn for from fun " +
    "func if impl import in let loop match mod mut package pub return self static struct switch then trait type use val var void " +
    "while with yield true false null None True False"
private val WORDS = Regex("\\b(${KEYWORDS.replace(' ', '|')})\\b")
private const val TEXT = "\"(?:\\\\.|[^\"\\\\\\n])*\"|'(?:\\\\.|[^'\\\\\\n])*'"

/** Longer files are shown plain, so typing in them stays quick. */
private const val MOST = 100_000

/** Colours comments, strings, numbers and common keywords, by the file’s kind. */
internal class Highlighter(name: String, private val colors: Palette) {
    private val comment = when (name.substringAfterLast('.').lowercase()) {
        in HASHED -> "#[^\\n]*"
        in SLASHED -> "//[^\\n]*|/\\*[\\s\\S]*?\\*/"
        "json" -> ""
        else -> null
    }
    private val tokens = comment?.let {
        val commented = if (it.isEmpty()) null else "(?<comment>$it)"
        Regex(listOfNotNull(commented, "(?<text>$TEXT)", "(?<number>\\b\\d+(?:\\.\\d+)?\\b)").joinToString("|"))
    }

    /** Gives each coloured stretch of `text` to `style`, words first so that one inside a comment takes its colour. */
    fun paint(text: CharSequence, style: (SpanStyle, Int, Int) -> Unit) {
        val tokens = tokens ?: return
        if (text.length > MOST) return
        for (word in WORDS.findAll(text)) style(SpanStyle(fontWeight = FontWeight.Bold), word.range.first, word.range.last + 1)
        for (token in tokens.findAll(text)) {
            val color = when {
                comment?.isNotEmpty() == true && token.groups["comment"] != null -> colors.mutedForeground
                token.groups["text"] != null -> colors.success
                else -> colors.warning
            }
            style(SpanStyle(color = color, fontWeight = FontWeight.Normal), token.range.first, token.range.last + 1)
        }
    }

    fun line(text: String): AnnotatedString = AnnotatedString.Builder(text).apply { paint(text, ::addStyle) }.toAnnotatedString()

    val typing = OutputTransformation { paint(asCharSequence()) { style, start, end -> addStyle(style, start, end) } }
}
