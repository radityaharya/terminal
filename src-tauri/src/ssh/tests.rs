//! Against OpenSSH's own server, run for each test as the user who runs the tests.

use std::fs;
use std::io::Read;
use std::net::{TcpListener, TcpStream};
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{Receiver, channel};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use russh::ChannelMsg;

use super::*;
use crate::guard;
use crate::session::{Output, Session, Size};

pub(crate) struct Server {
    folder: tempfile::TempDir,
    port: u16,
    sshd: Child,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.sshd.kill();
        let _ = self.sshd.wait();
    }
}

fn keygen(file: &Path, passphrase: &str) {
    let status = Command::new("ssh-keygen").args(["-q", "-t", "ed25519", "-N", passphrase, "-f"]).arg(file).status().unwrap();
    assert!(status.success());
}

impl Server {
    /// `None` where OpenSSH's server isn't installed.
    pub fn start() -> Option<Self> {
        let sshd = ["/usr/sbin/sshd", "/usr/bin/sshd"].into_iter().find(|path| Path::new(path).exists())?;
        let folder = tempfile::tempdir().unwrap();
        let at = |name: &str| folder.path().join(name).display().to_string();
        keygen(&folder.path().join("host_key"), "");
        keygen(&folder.path().join("key"), "");
        keygen(&folder.path().join("locked"), "open sesame");
        let allowed = [at("key.pub"), at("locked.pub")].map(|file| fs::read_to_string(file).unwrap()).concat();
        fs::write(folder.path().join("authorized_keys"), allowed).unwrap();
        // Where root runs the tests, sshd wants this folder.
        let _ = fs::create_dir_all("/run/sshd");
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let config = format!(
            "Port {port}\nListenAddress 127.0.0.1\nHostKey {}\nAuthorizedKeysFile {}\nStrictModes no\nPidFile {}\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nSubsystem sftp internal-sftp\nAllowTcpForwarding yes\n",
            at("host_key"),
            at("authorized_keys"),
            at("pid"),
        );
        fs::write(folder.path().join("sshd_config"), config).unwrap();
        fs::set_permissions(folder.path().join("host_key"), fs::Permissions::from_mode(0o600)).unwrap();
        let sshd = Command::new(sshd).args(["-D", "-e", "-f"]).arg(at("sshd_config")).stderr(Stdio::null()).spawn().unwrap();
        for _ in 0..200 {
            if TcpStream::connect(("127.0.0.1", port)).is_ok() {
                return Some(Self { folder, port, sshd });
            }
            thread::sleep(Duration::from_millis(10));
        }
        panic!("sshd didn't start");
    }

    /// A connection to it, for the tests of what uses one.
    pub async fn log_in(&self) -> Arc<Client> {
        Arc::new(connect(&[], &self.hop("key"), &self.env(), Scripted::new(&["yes"])).await.unwrap())
    }

    fn env(&self) -> Env {
        let folder = self.folder.path().to_owned();
        Env { config: folder.join("config"), system_known_hosts: None, agent: None, alive_interval: None, folder }
    }

    fn hop(&self, key: &str) -> Hop {
        let user = nix::unistd::User::from_uid(nix::unistd::Uid::current()).unwrap().unwrap().name;
        Hop { host: "127.0.0.1".into(), user, port: Some(self.port), identity_files: vec![self.folder.path().join(key).display().to_string()] }
    }
}

/// Gives the answers in turn, and keeps what was said and asked.
#[derive(Default)]
struct Scripted {
    answers: Mutex<Vec<&'static str>>,
    heard: Mutex<String>,
    hops: Mutex<Vec<usize>>,
}

impl Scripted {
    fn new(answers: &[&'static str]) -> Arc<Self> {
        Arc::new(Self { answers: Mutex::new(answers.iter().rev().copied().collect()), ..Self::default() })
    }
}

impl Front for Scripted {
    fn say(&self, text: &str) {
        guard(&self.heard).push_str(text);
    }

    fn ask<'a>(&'a self, question: &'a str, _: bool) -> Answer<'a> {
        self.say(question);
        let answer = guard(&self.answers).pop().map(str::to_owned);
        Box::pin(async move { answer })
    }

    fn hop_connected(&self, index: usize) {
        guard(&self.hops).push(index);
    }
}

async fn output(client: &Client, line: &str) -> (String, Option<u32>) {
    let mut channel = client.session().await.unwrap();
    channel.exec(true, line).await.unwrap();
    let (mut out, mut code) = (Vec::new(), None);
    while let Some(message) = channel.wait().await {
        match message {
            ChannelMsg::Data { data } => out.extend_from_slice(&data),
            ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status),
            _ => {}
        }
    }
    (String::from_utf8(out).unwrap(), code)
}

fn run(test: impl AsyncFnOnce(Server)) {
    let Some(server) = Server::start() else { return };
    tauri::async_runtime::block_on(test(server));
}

#[test]
fn a_new_server_is_asked_about_once_and_then_known() {
    run(async |server| {
        let front = Scripted::new(&["maybe", "yes"]);
        let client = connect(&[], &server.hop("key"), &server.env(), front.clone()).await.unwrap();
        assert_eq!(output(&client, "printf hello; exit 3").await, ("hello".into(), Some(3)));
        assert!(guard(&front.heard).contains("isn’t a known server"));
        let again = Scripted::new(&[]);
        connect(&[], &server.hop("key"), &server.env(), again.clone()).await.unwrap();
        assert_eq!(*guard(&again.heard), "");
    });
}

#[test]
fn a_refused_or_changed_key_ends_the_login() {
    run(async |server| {
        let refused = connect(&[], &server.hop("key"), &server.env(), Scripted::new(&["no"])).await;
        assert!(refused.err().unwrap().0.contains("wasn’t accepted"));
        let other = fs::read_to_string(server.folder.path().join("key.pub")).unwrap();
        fs::write(server.folder.path().join("known_hosts"), format!("[127.0.0.1]:{} {other}", server.port)).unwrap();
        let changed = connect(&[], &server.hop("key"), &server.env(), Scripted::new(&["yes"])).await;
        assert!(changed.err().unwrap().0.contains("has changed"));
    });
}

#[test]
fn a_locked_key_is_opened_with_its_passphrase() {
    run(async |server| {
        let front = Scripted::new(&["yes", "wrong", "open sesame"]);
        connect(&[], &server.hop("locked"), &server.env(), front.clone()).await.unwrap();
        assert!(guard(&front.heard).contains("didn’t open the key"));
    });
}

#[test]
fn a_key_the_server_does_not_take_is_denied() {
    run(async |server| {
        keygen(&server.folder.path().join("stranger"), "");
        let denied = connect(&[], &server.hop("stranger"), &server.env(), Scripted::new(&["yes"])).await;
        assert!(denied.err().unwrap().0.contains("permission denied (publickey)"));
    });
}

#[test]
fn jump_hosts_and_proxy_commands_lead_to_the_server() {
    run(async |server| {
        let front = Scripted::new(&["yes"]);
        let hop = server.hop("key");
        let client = connect(std::slice::from_ref(&hop), &hop, &server.env(), front.clone()).await.unwrap();
        assert_eq!(output(&client, "echo through").await.0, "through\n");
        assert_eq!(*guard(&front.hops), [0]);

        // bash's own network stands in for nc, which may not be there.
        let proxy = "Host far\n HostName 127.0.0.1\n ProxyCommand bash -c 'exec 3<>/dev/tcp/%h/%p; cat <&3 & cat >&3'\n";
        fs::write(server.folder.path().join("config"), proxy).unwrap();
        let far = Hop { host: "far".into(), ..server.hop("key") };
        let client = connect(&[], &far, &server.env(), Scripted::new(&[])).await.unwrap();
        assert_eq!(output(&client, "echo proxied").await.0, "proxied\n");
    });
}

#[test]
fn a_port_of_the_server_can_be_reached() {
    run(async |server| {
        let client = connect(&[], &server.hop("key"), &server.env(), Scripted::new(&["yes"])).await.unwrap();
        let mut channel = client.tcp("127.0.0.1", server.port).await.unwrap();
        let Some(ChannelMsg::Data { data }) = channel.wait().await else { panic!("no greeting") };
        let mut greeting = [0; 7];
        (&data[..]).read_exact(&mut greeting).unwrap();
        assert_eq!(&greeting, b"SSH-2.0");
    });
}

/// A pane on the server, as the app opens one.
fn pane(server: &Server, command: Option<&str>) -> (Session, Receiver<Output>) {
    let way = terminal::Way::Login { jumps: Vec::new(), target: server.hop("key"), env: server.env() };
    let pane = terminal::Pane { way, command: command.map(str::to_owned), connected: Box::new(|_| ()) };
    let (sender, receiver) = channel();
    let size = Size { cols: 80, rows: 24, width: 640, height: 384 };
    let session = Session::carry(size, terminal::carried(pane), move |_, output| sender.send(output).is_ok());
    (session.unwrap(), receiver)
}

/// Reads on until the pane has shown the text.
fn until(receiver: &Receiver<Output>, shown: &mut String, text: &str) {
    while !shown.contains(text) {
        match receiver.recv_timeout(Duration::from_secs(10)) {
            Ok(Output::Data(data)) => shown.push_str(&String::from_utf8_lossy(&data)),
            other => panic!("waiting for {text:?} after {shown:?}, got {other:?}"),
        }
    }
}

fn exit(receiver: &Receiver<Output>) -> Output {
    loop {
        match receiver.recv_timeout(Duration::from_secs(10)).expect("an end") {
            Output::Data(_) => {}
            exit => return exit,
        }
    }
}

#[test]
fn a_pane_asks_about_the_server_then_takes_keys_and_sizes() {
    let Some(server) = Server::start() else { return };
    let (session, output) = pane(&server, Some("stty size; read line; stty size; echo \"got $line\"; exit 7"));
    let mut shown = String::new();
    until(&output, &mut shown, "(yes/no)? ");
    session.write(b"yex\x7fs\r");
    until(&output, &mut shown, "\x1b]7777;connected\x07");
    until(&output, &mut shown, "24 80");
    session.resize(Size { cols: 100, rows: 30, width: 800, height: 480 }).unwrap();
    // The new size is on its way beside the keys, and may arrive after them.
    thread::sleep(Duration::from_millis(200));
    session.write(b"maple\r");
    until(&output, &mut shown, "30 100");
    until(&output, &mut shown, "got maple");
    assert_eq!(exit(&output), Output::Exit { code: Some(7), signal: None });
}

#[test]
fn a_login_that_is_given_up_ends_the_pane() {
    let Some(server) = Server::start() else { return };
    let (session, output) = pane(&server, None);
    let mut shown = String::new();
    until(&output, &mut shown, "(yes/no)? ");
    session.write(b"\x03");
    assert_eq!(exit(&output), Output::Exit { code: Some(LOST), signal: None });
}

#[test]
fn closing_a_pane_that_waits_for_an_answer_ends_it() {
    let Some(server) = Server::start() else { return };
    let (session, output) = pane(&server, None);
    until(&output, &mut String::new(), "(yes/no)? ");
    drop(session);
    // Its thread goes, and with it the sender.
    while output.recv_timeout(Duration::from_secs(10)).is_ok() {}
    assert!(matches!(output.try_recv(), Err(std::sync::mpsc::TryRecvError::Disconnected)));
}
