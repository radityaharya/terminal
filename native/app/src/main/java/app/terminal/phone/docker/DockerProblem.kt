package app.terminal.phone.docker

/**
 * Why Docker can't be used, with the command on the server that puts it right. The core passes on
 * the last line Docker or the shell said, which is all there is to tell these apart by.
 */
internal data class DockerProblem(val sentence: String, val command: String?, val needsNewLogin: Boolean = false) {
    companion object {
        fun from(said: String): DockerProblem {
            val words = said.lowercase()
            return when {
                "docker: not found" in words || "docker: command not found" in words || "unknown command: docker" in words ->
                    DockerProblem("Docker isn’t installed on this server.", "curl -fsSL https://get.docker.com | sh")

                "permission denied" in words && "docker" in words && "socket" in words -> DockerProblem(
                    "Your user isn’t allowed to use Docker on this server, so add it to the docker group.",
                    "sudo usermod -aG docker \$USER",
                    needsNewLogin = true
                )

                "cannot connect to the docker daemon" in words || "is the docker daemon running" in words ->
                    DockerProblem("Docker is installed, but it isn’t running.", "sudo systemctl start docker")

                else -> DockerProblem(said, null)
            }
        }
    }
}
