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

struct Sshd(std::process::Child, tempfile::TempDir, u16);

impl Drop for Sshd {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

impl Sshd {
    /// `None` where there is no sshd to run.
    fn start() -> Option<Self> {
        let sshd = ["/usr/sbin/sshd", "/usr/bin/sshd"].into_iter().find(|path| std::path::Path::new(path).exists())?;
        let folder = tempfile::tempdir().unwrap();
        let at = |name: &str| folder.path().join(name).display().to_string();
        keygen(&["-t", "ed25519", "-N", ""], &at("host_key"));
        std::fs::write(at("authorized_keys"), "").unwrap();
        std::fs::set_permissions(at("host_key"), std::fs::Permissions::from_mode(0o600)).unwrap();
        let _ = std::fs::create_dir_all("/run/sshd");
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let config = format!("Port {port}\nListenAddress 127.0.0.1\nHostKey {}\nAuthorizedKeysFile {}\nStrictModes no\nPidFile {}\nPasswordAuthentication no\nKbdInteractiveAuthentication no\n", at("host_key"), at("authorized_keys"), at("pid"));
        std::fs::write(at("sshd_config"), config).unwrap();
        let server = Command::new(sshd).args(["-D", "-e", "-f"]).arg(at("sshd_config")).stderr(Stdio::null()).spawn().unwrap();
        let server = Self(server, folder, port);
        while TcpStream::connect(("127.0.0.1", port)).is_err() {
            std::thread::sleep(Duration::from_millis(10));
        }
        Some(server)
    }

    fn at(&self, name: &str) -> String {
        self.1.path().join(name).display().to_string()
    }

    /// Lets in the holder of this key and no other.
    fn allow(&self, public: &str) {
        std::fs::write(self.at("authorized_keys"), public).unwrap();
    }

    fn target(&self, identity_files: Vec<String>) -> Server {
        let user = String::from_utf8(Command::new("id").arg("-un").output().unwrap().stdout).unwrap().trim().to_owned();
        Server { host: "127.0.0.1".into(), user, port: Some(self.2), identity_files, jumps: Vec::new(), missing_keys: Vec::new() }
    }
}

fn keygen(args: &[&str], file: &str) {
    assert!(Command::new("ssh-keygen").arg("-q").args(args).arg("-f").arg(file).status().unwrap().success());
}

/// Trusts the server and knows the passphrase.
struct Knows(&'static str, Sender<String>);

impl Login for Knows {
    fn say(&self, text: String) {
        let _ = self.1.send(text);
    }

    fn ask(&self, question: String, echo: bool) -> Option<String> {
        let _ = self.1.send(question);
        Some(if echo { "yes" } else { self.0 }.into())
    }
}

#[test]
fn keys_of_every_kind_log_in_however_they_were_copied() {
    let Some(server) = Sshd::start() else { return };
    let home = server.at("home");
    // The home folder is one for the whole process, so paths are given in full here.
    let core = Core::new(home.clone());
    let kinds: &[(&str, &[&str], &str)] = &[
        ("ed25519", &["-t", "ed25519"], ""),
        ("ed25519-locked", &["-t", "ed25519"], "made up"),
        ("rsa", &["-t", "rsa", "-b", "2048"], ""),
        ("rsa-pem", &["-t", "rsa", "-b", "2048", "-m", "PEM"], ""),
        ("rsa-pem-locked", &["-t", "rsa", "-b", "2048", "-m", "PEM"], "made up"),
        ("rsa-pkcs8", &["-t", "rsa", "-b", "2048", "-m", "PKCS8"], ""),
        ("rsa-pkcs8-locked", &["-t", "rsa", "-b", "2048", "-m", "PKCS8"], "made up"),
        ("ecdsa", &["-t", "ecdsa"], ""),
        ("ecdsa-pem", &["-t", "ecdsa", "-m", "PEM"], ""),
        ("ecdsa-pkcs8", &["-t", "ecdsa", "-m", "PKCS8"], ""),
        ("ecdsa-521", &["-t", "ecdsa", "-b", "521"], ""),
    ];
    for (name, args, passphrase) in kinds {
        let file = server.at(name);
        keygen(&[*args, &["-N", *passphrase]].concat(), &file);
        server.allow(&std::fs::read_to_string(format!("{file}.pub")).unwrap());
        let text = std::fs::read_to_string(&file).unwrap();
        let spaced = text.lines().map(|line| format!("  {line} \r\n")).collect::<String>();
        let mut copies = vec![text.clone(), spaced];
        if !text.contains("DEK-Info") {
            copies.push(text.replace('\n', " "));
        }
        for text in copies {
            let given = Some(passphrase.to_string()).filter(|given| !given.is_empty());
            assert_eq!(keys::look(&text, None) == KeyText::Locked, given.is_some(), "{name}");
            let key = keys::add(home.as_ref(), name, &text, given.as_deref()).unwrap_or_else(|error| panic!("{name}: {error}"));
            assert_eq!((key.name.as_str(), key.encrypted), (*name, given.is_some()));
            let (send, heard) = channel();
            let connection = core.connect(server.target(vec![key.path.replacen('~', &home, 1)]), Box::new(Knows(passphrase, send))).unwrap_or_else(|error| panic!("{name}: {error}"));
            assert_eq!(connection.run("echo in".into(), None).unwrap().stdout, b"in\n");
            assert!(heard.try_iter().all(|text| !text.contains(&home)), "the app’s own folder says nothing to a person");
            keys::remove(home.as_ref(), &key.path).unwrap();
        }
    }
    assert!(keys::list(home.as_ref()).is_empty());
}

#[test]
fn a_key_made_here_logs_in_once_the_server_has_it() {
    let Some(server) = Sshd::start() else { return };
    let home = server.at("home");
    let core = Core::new(home.clone());
    let key = keys::make(home.as_ref(), "My phone").unwrap();
    assert_eq!((key.name.as_str(), key.kind.as_str(), key.encrypted), ("My-phone", "ssh-ed25519", false));
    let mode = std::fs::metadata(key.path.replacen('~', &home, 1)).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o600);
    let target = || server.target(vec![key.path.replacen('~', &home, 1)]);
    assert!(core.connect(target(), Box::new(Knows("", channel().0))).is_err());
    server.allow(&key.public_line);
    assert!(core.connect(target(), Box::new(Knows("", channel().0))).is_ok());
    assert_ne!(keys::make(home.as_ref(), "My phone").unwrap().fingerprint, key.fingerprint);
}

#[test]
fn a_login_without_the_right_key_says_so() {
    let Some(server) = Sshd::start() else { return };
    let home = server.at("home");
    let core = Core::new(home.clone());
    let fail = |mut target: Server, files: Vec<String>, missing: Vec<String>| {
        (target.identity_files, target.missing_keys) = (files, missing);
        core.connect(target, Box::new(Knows("", channel().0))).err().unwrap().to_string()
    };
    assert!(fail(server.target(vec![]), vec![], vec![]).contains("There is no SSH key on this phone"));
    assert!(fail(server.target(vec![]), vec![], vec!["SHA256:abc".into()]).contains("Its key isn’t on this phone: SHA256:abc"));
    keygen(&["-t", "ed25519", "-N", ""], &server.at("other"));
    let key = keys::add(home.as_ref(), "other", &std::fs::read_to_string(server.at("other")).unwrap(), None).unwrap();
    assert!(fail(server.target(vec![]), vec![key.path.replacen('~', &home, 1)], vec![]).contains("The server didn’t accept other."));
    let wrong = |text: &str| match keys::look(text, None) {
        KeyText::Wrong { why } => why,
        other => panic!("{other:?}"),
    };
    assert!(wrong(&std::fs::read_to_string(server.at("other.pub")).unwrap()).contains("public half"));
    assert!(wrong("hello").contains("isn’t a private key"));
    assert!(wrong("-----BEGIN OPENSSH PRIVATE KEY-----\nb3Blbn").contains("end of the key is missing"));
}

#[test]
fn a_profile_uses_the_key_that_is_here() {
    let folder = tempfile::tempdir().unwrap();
    let home = folder.path();
    let made = ["one", "two"].map(|name| {
        let file = home.join(format!("from-{name}")).display().to_string();
        keygen(&["-t", "ed25519", "-N", ""], &file);
        keys::add(home, name, &std::fs::read_to_string(file).unwrap(), None).unwrap()
    });
    let [one, two] = &made;
    // The computer's path isn't here, but its fingerprint is.
    let named = ["~/.ssh/work_laptop".to_owned()];
    assert_eq!(keys::pick(home, None, &named, std::slice::from_ref(&two.fingerprint)), (vec![two.path.clone()], vec![]));
    assert_eq!(keys::pick(home, Some(&one.path), &named, std::slice::from_ref(&two.fingerprint)), (vec![one.path.clone()], vec![]));
    let (found, missing) = keys::pick(home, None, &[], &["SHA256:gone".into()]);
    assert_eq!((found.len(), missing), (2, vec!["SHA256:gone".to_owned()]));
}

#[test]
fn a_shell_is_opened_typed_into_resized_and_left() {
    let Some(server) = Sshd::start() else { return };
    let at = |name: &str| server.at(name);
    keygen(&["-t", "ed25519", "-N", ""], &at("key"));
    server.allow(&std::fs::read_to_string(at("key.pub")).unwrap());
    let core = Core::new(at("home"));
    let (send, heard) = channel();
    let target = server.target(vec![at("key")]);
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
    assert!(asked);
    assert_eq!(closed, Some(7));
    assert!(shown.contains("33 101"), "{shown}");
}
