package app.terminal.phone.files

import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import app.terminal.phone.ui.Palette

private val HASHED = setOf("sh", "bash", "zsh", "py", "rb", "toml", "yaml", "yml", "conf", "ini", "env", "dockerfile", "makefile")
private val SLASHED = setOf("rs", "kt", "java", "js", "jsx", "ts", "tsx", "go", "c", "h", "cpp", "hpp", "cs", "swift", "css", "php")
private val WORDS =
    Regex(
        "\\b(as|async|await|break|case|class|const|continue|def|do|done|elif|else|enum|esac|fi|fn|for|from|fun|func|if|impl|import|in|let|loop|match|mod|mut|package|pub|return|self|static|struct|switch|then|trait|type|use|val|var|void|while|with|yield|true|false|null|None|True|False)\\b"
    )
private const val TEXT = "\"(?:\\\\.|[^\"\\\\\\n])*\"|'(?:\\\\.|[^'\\\\\\n])*'"

/** Longer files are shown plain, so typing in them stays quick. */
private const val MOST = 100_000

/** Colours comments, strings, numbers and common keywords, by the file's kind. */
internal fun highlighting(name: String, colors: Palette): VisualTransformation {
    val kind = name.substringAfterLast('.').lowercase()
    val comment = when (kind) {
        in HASHED -> "#[^\\n]*"
        in SLASHED -> "//[^\\n]*|/\\*[\\s\\S]*?\\*/"
        "json" -> null
        else -> return VisualTransformation.None
    }
    val tokens =
        Regex(listOfNotNull(comment?.let { "(?<comment>$it)" }, "(?<text>$TEXT)", "(?<number>\\b\\d+(?:\\.\\d+)?\\b)").joinToString("|"))
    return VisualTransformation { source ->
        if (source.length > MOST) return@VisualTransformation TransformedText(source, OffsetMapping.Identity)
        val styled = AnnotatedString.Builder(source)
        for (word in WORDS.findAll(source.text)) {
            styled.addStyle(
                SpanStyle(fontWeight = FontWeight.Bold),
                word.range.first,
                word.range.last + 1
            )
        }
        // Comments and strings after the words, so that a word inside one takes their colour.
        for (token in tokens.findAll(source.text)) {
            val color = when {
                comment != null && token.groups["comment"] != null -> colors.mutedForeground
                token.groups["text"] != null -> colors.success
                else -> colors.warning
            }
            styled.addStyle(SpanStyle(color = color, fontWeight = FontWeight.Normal), token.range.first, token.range.last + 1)
        }
        TransformedText(styled.toAnnotatedString(), OffsetMapping.Identity)
    }
}
