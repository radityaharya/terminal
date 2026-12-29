//! Against OpenSSH's own server, run as the user who runs the tests.

use std::net::{TcpListener, TcpStream};
use std::os::unix::fs::PermissionsExt;
use std::process::{Command, Stdio};
use std::sync::mpsc::{Sender, channel};
use std::time::Duration;

use super::*;

enum Heard {
    Output(Vec<u8>),
    Asked(String),
    Closed(Option<i32>),
}

struct Listener(Sender<Heard>);

impl Login for Listener {
    fn say(&self, _: String) {}

    fn ask(&self, question: String, _: bool) -> Option<String> {
        let _ = self.0.send(Heard::Asked(question));
        Some("yes".into())
    }
}

impl Screen for Listener {
    fn output(&self, data: Vec<u8>) {
        let _ = self.0.send(Heard::Output(data));
    }

    fn closed(&self, code: Option<i32>) {
        let _ = self.0.send(Heard::Closed(code));
    }
}

#[test]
fn a_shell_is_opened_typed_into_resized_and_left() {
    let Some(sshd) = ["/usr/sbin/sshd", "/usr/bin/sshd"].into_iter().find(|path| std::path::Path::new(path).exists()) else { return };
    let folder = tempfile::tempdir().unwrap();
    let at = |name: &str| folder.path().join(name).display().to_string();
    for key in ["host_key", "key"] {
        assert!(Command::new("ssh-keygen").args(["-q", "-t", "ed25519", "-N", "", "-f"]).arg(at(key)).status().unwrap().success());
    }
    std::fs::copy(at("key.pub"), at("authorized_keys")).unwrap();
    std::fs::set_permissions(at("host_key"), std::fs::Permissions::from_mode(0o600)).unwrap();
    let _ = std::fs::create_dir_all("/run/sshd");
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let config = format!("Port {port}\nListenAddress 127.0.0.1\nHostKey {}\nAuthorizedKeysFile {}\nStrictModes no\nPidFile {}\n", at("host_key"), at("authorized_keys"), at("pid"));
    std::fs::write(at("sshd_config"), config).unwrap();
    let mut server = Command::new(sshd).args(["-D", "-e", "-f"]).arg(at("sshd_config")).stderr(Stdio::null()).spawn().unwrap();
    while TcpStream::connect(("127.0.0.1", port)).is_err() {
        std::thread::sleep(Duration::from_millis(10));
    }
    let user = String::from_utf8(Command::new("id").arg("-un").output().unwrap().stdout).unwrap().trim().to_owned();
    let core = Core::new(at("home"));
    let (send, heard) = channel();
    let target = Server { host: "127.0.0.1".into(), user, port: Some(port), identity_files: vec![at("key")], jumps: Vec::new() };
    let connection = core.connect(target, Box::new(Listener(send.clone()))).unwrap();
    let said = connection.run("cat; printf err >&2; exit 3".into(), Some(b"in".to_vec())).unwrap();
    assert_eq!((said.stdout, said.stderr, said.code), (b"in".to_vec(), "err".to_owned(), Some(3)));
    let terminal = connection.shell(None, 80, 24, Box::new(Listener(send))).unwrap();
    terminal.resize(101, 33);
    terminal.send(b"stty size; exit 7\n".to_vec());
    let (mut shown, mut asked) = (String::new(), false);
    let closed = loop {
        match heard.recv_timeout(Duration::from_secs(20)).expect("something more") {
            Heard::Output(data) => shown.push_str(&String::from_utf8_lossy(&data)),
            Heard::Asked(question) => asked = question.contains("isn’t a known server"),
            Heard::Closed(code) => break code,
        }
    };
    let _ = server.kill();
    assert!(asked);
    assert_eq!(closed, Some(7));
    assert!(shown.contains("33 101"), "{shown}");
}
