package app.terminal.phone

import app.terminal.phone.ui.Word

/** What can be done with a host besides opening a terminal, in the order every menu shows it. */
enum class Tool(val label: String) {
    Files("Files"),
    Docker("Docker"),
    Monitor("Monitor"),
    Ports("Ports"),
    Zellij("Zellij"),
    Ai("AI"),
    OpenCode("OpenCode");

    companion object {
        fun words(onTool: (Tool) -> Unit) = entries.map { tool -> Word(tool.label) { onTool(tool) } }
    }
}
