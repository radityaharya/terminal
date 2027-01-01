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
        Self::start_with("", |_| ())
    }

    /// With lines of its own in its config, where `@` is its folder, which `prepare` may fill.
    fn start_with(extra: &str, prepare: impl FnOnce(&Path)) -> Option<Self> {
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
            "Port {port}\nListenAddress 127.0.0.1\nHostKey {}\nAuthorizedKeysFile {}\nStrictModes no\nPidFile {}\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nSubsystem sftp internal-sftp\nAllowTcpForwarding yes\nAcceptEnv LANG LC_* TERMINAL_*\n{}",
            at("host_key"),
            at("authorized_keys"),
            at("pid"),
            extra.replace('@', &folder.path().display().to_string()),
        );
        fs::write(folder.path().join("sshd_config"), config).unwrap();
        fs::set_permissions(folder.path().join("host_key"), fs::Permissions::from_mode(0o600)).unwrap();
        prepare(folder.path());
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
        Env { config: folder.join("config"), system_config: None, system_known_hosts: None, agent: None, display: None, alive_interval: None, folder }
    }

    /// Logs in with this text as the ssh config, where `@` is the server's folder.
    async fn log_in_by(&self, config: &str, env: Env) -> Result<Arc<Client>, Error> {
        fs::write(self.folder.path().join("config"), config.replace('@', &self.folder.path().display().to_string())).unwrap();
        connect(&[], &self.hop("key"), &env, Scripted::new(&["yes"])).await.map(Arc::new)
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

fn free() -> u16 {
    TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
}

fn ssh_keygen(args: &[&str]) {
    assert!(Command::new("ssh-keygen").arg("-q").args(args).status().unwrap().success());
}

/// Says hello to whoever connects.
fn greeter() -> u16 {
    use std::io::Write;
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    thread::spawn(move || listener.incoming().flatten().for_each(|mut stream| drop(stream.write_all(b"hello"))));
    port
}

fn heard(mut stream: impl Read) -> String {
    let mut text = String::new();
    stream.read_to_string(&mut text).unwrap();
    text
}

#[test]
fn the_server_is_told_the_language_and_what_else_the_config_sends() {
    run(async |server| {
        // SAFETY: nothing else reads or sets a variable of this name.
        unsafe { std::env::set_var("LC_TERMINAL_TEST", "id_ID.UTF-8") };
        let client = server.log_in_by("SendEnv LC_TERMINAL_*\nSetEnv TERMINAL_A=1 \"TERMINAL_B=two words\"\n", server.env()).await.unwrap();
        let (out, _) = output(&client, "echo \"$LC_TERMINAL_TEST,$TERMINAL_A,$TERMINAL_B\"").await;
        assert_eq!(out, "id_ID.UTF-8,1,two words\n");
    });
}

#[test]
fn ports_and_sockets_lead_both_ways_until_the_connection_ends() {
    run(async |server| {
        let (local, dynamic, back, proxy, hello) = (free(), free(), free(), free(), greeter());
        let config = format!(
            "LocalForward {local} 127.0.0.1:{hello}\nLocalForward @/here.sock 127.0.0.1:{hello}\nDynamicForward {dynamic}\nRemoteForward {back} 127.0.0.1:{hello}\nRemoteForward @/there.sock 127.0.0.1:{hello}\nRemoteForward {proxy}\n"
        );
        let client = server.log_in_by(&config, server.env()).await.unwrap();
        let folder = server.folder.path().to_owned();
        tokio::task::spawn_blocking(move || {
            for port in [local, back] {
                assert_eq!(heard(TcpStream::connect(("127.0.0.1", port)).unwrap()), "hello", "{port}");
            }
            for name in ["here.sock", "there.sock"] {
                assert_eq!(heard(std::os::unix::net::UnixStream::connect(folder.join(name)).unwrap()), "hello", "{name}");
            }
            for port in [dynamic, proxy] {
                for version in ["--socks4", "--socks4a", "--socks5", "--socks5-hostname"] {
                    let out = Command::new("curl").args(["-s", "-m", "5", "--http0.9", version, &format!("127.0.0.1:{port}"), &format!("http://127.0.0.1:{hello}/")]).output().unwrap();
                    assert_eq!(String::from_utf8_lossy(&out.stdout), "hello", "{version} at {port}");
                }
            }
        })
        .await
        .unwrap();
        drop(client);
        for _ in 0..100 {
            if TcpStream::connect(("127.0.0.1", local)).is_err() && !server.folder.path().join("here.sock").exists() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("still listening");
    });
}

#[test]
fn a_port_that_is_taken_is_said_and_ends_the_login_only_where_the_config_wants_that() {
    run(async |server| {
        let taken = TcpListener::bind("127.0.0.1:0").unwrap();
        let line = format!("LocalForward 127.0.0.1:{} 127.0.0.1:1\n", taken.local_addr().unwrap().port());
        assert!(server.log_in_by(&line, server.env()).await.is_ok());
        let failed = server.log_in_by(&format!("{line}ExitOnForwardFailure yes\n"), server.env()).await;
        assert!(failed.err().unwrap().0.contains("couldn’t be opened here"));
        assert!(server.log_in_by(&format!("{line}ExitOnForwardFailure yes\nClearAllForwardings yes\n"), server.env()).await.is_ok());
    });
}

/// Against a display that runs already, named by `DISPLAY`.
#[test]
#[ignore = "needs an X server, xauth and xdpyinfo"]
fn windows_are_shown_here() {
    let Some(server) = Server::start_with("X11Forwarding yes\n", |_| ()) else { return };
    for trust in ["yes", "no"] {
        fs::write(server.folder.path().join("config"), format!("ForwardX11 yes\nForwardX11Trusted {trust}\n")).unwrap();
        let env = Env { display: std::env::var("DISPLAY").ok(), ..server.env() };
        let pane = terminal::Pane { way: terminal::Way::Login { jumps: Vec::new(), target: server.hop("key"), env }, command: Some("echo \"at $DISPLAY\"; xdpyinfo | head -3; DISPLAY=${DISPLAY} XAUTHORITY=/dev/null xdpyinfo 2>&1 | tail -1".into()), connected: Box::new(|_| ()) };
        let (sender, output) = channel();
        let size = Size { cols: 80, rows: 24, width: 640, height: 384 };
        let session = Session::carry(size, terminal::carried(pane), move |_, output| sender.send(output).is_ok()).unwrap();
        let mut shown = String::new();
        if trust == "yes" {
            until(&output, &mut shown, "(yes/no)? ");
            session.write(b"yes\r");
        }
        until(&output, &mut shown, "at localhost:");
        until(&output, &mut shown, "version number");
        until(&output, &mut shown, "unable to open display");
    }
}

/// With a ticket in the cache, for a server whose keys are in `KRB5_KTNAME`.
#[test]
#[ignore = "needs a Kerberos server"]
fn a_ticket_lets_a_user_in() {
    let Some(server) = Server::start_with("GSSAPIAuthentication yes\nGSSAPIStrictAcceptorCheck no\n", |_| ()) else { return };
    tauri::async_runtime::block_on(async {
        fs::write(server.folder.path().join("config"), "GSSAPIAuthentication yes\nPubkeyAuthentication no\n").unwrap();
        let hop = Hop { host: "localhost".into(), ..server.hop("key") };
        let client = connect(&[], &hop, &server.env(), Scripted::new(&["yes"])).await.unwrap();
        assert_eq!(output(&client, "echo by-ticket").await.0, "by-ticket\n");
    });
}

struct Agent {
    agent: Child,
    socket: std::path::PathBuf,
}

impl Drop for Agent {
    fn drop(&mut self) {
        let _ = self.agent.kill();
        let _ = self.agent.wait();
    }
}

impl Agent {
    fn start(folder: &Path) -> Self {
        let socket = folder.join("agent.sock");
        let agent = Command::new("ssh-agent").arg("-D").arg("-a").arg(&socket).stdout(Stdio::null()).spawn().unwrap();
        while std::os::unix::net::UnixStream::connect(&socket).is_err() {
            thread::sleep(Duration::from_millis(10));
        }
        Self { agent, socket }
    }

    fn says(&self, args: &[&str]) -> String {
        let out = Command::new("ssh-add").args(args).env("SSH_AUTH_SOCK", &self.socket).stdin(Stdio::null()).output().unwrap();
        String::from_utf8(out.stdout).unwrap()
    }
}

#[test]
fn the_agent_is_lent_only_where_the_config_says_so_and_keeps_new_keys() {
    run(async |server| {
        let agent = Agent::start(server.folder.path());
        let env = || Env { agent: Some(agent.socket.clone()), ..server.env() };
        let client = server.log_in_by("AddKeysToAgent yes\n", env()).await.unwrap();
        assert!(agent.says(&["-l"]).contains("ED25519"), "the key that was used is kept");
        assert_eq!(output(&client, "echo \"[$SSH_AUTH_SOCK]\"").await.0, "[]\n");
        let client = server.log_in_by("ForwardAgent yes\n", env()).await.unwrap();
        assert!(output(&client, "ssh-add -l").await.0.contains("ED25519"));
    });
}

#[test]
fn certificates_let_users_in_and_vouch_for_servers() {
    let prepare = |folder: &Path| {
        let at = |name: &str| folder.join(name).display().to_string();
        let me = nix::unistd::User::from_uid(nix::unistd::Uid::current()).unwrap().unwrap().name;
        for name in ["ca", "signed"] {
            keygen(&folder.join(name), "");
        }
        ssh_keygen(&["-s", &at("ca"), "-I", "me", "-n", &me, "-V", "+1h", &at("signed.pub")]);
        ssh_keygen(&["-s", &at("ca"), "-I", "server", "-h", "-n", "127.0.0.1", "-V", "+1h", &at("host_key.pub")]);
    };
    let Some(server) = Server::start_with("TrustedUserCAKeys @/ca.pub\nHostCertificate @/host_key-cert.pub\n", prepare) else { return };
    tauri::async_runtime::block_on(async {
        let folder = server.folder.path();
        let authority = fs::read_to_string(folder.join("ca.pub")).unwrap();
        let enter = async |key: &str| connect(&[], &server.hop(key), &server.env(), Scripted::new(&[])).await;
        fs::write(folder.join("known_hosts"), format!("@cert-authority 127.0.0.* {authority}")).unwrap();
        enter("signed").await.unwrap();

        let agent = Agent::start(folder);
        agent.says(&[&folder.join("signed").display().to_string()]);
        fs::rename(folder.join("signed-cert.pub"), folder.join("other-cert.pub")).unwrap();
        fs::remove_file(folder.join("signed")).unwrap();
        server.log_in_by("CertificateFile @/other-cert.pub\nIdentitiesOnly yes\n", Env { agent: Some(agent.socket.clone()), ..server.env() }).await.unwrap();

        // One that was revoked, one for another server, and none that is trusted.
        fs::write(folder.join("known_hosts"), format!("@cert-authority * {authority}@revoked * {authority}")).unwrap();
        assert!(enter("key").await.err().unwrap().0.contains("it was revoked"));
        fs::write(folder.join("known_hosts"), format!("@cert-authority elsewhere {authority}")).unwrap();
        assert!(enter("key").await.err().unwrap().0.contains("wasn’t accepted"), "asked about as any other");
        fs::write(folder.join("known_hosts"), format!("@cert-authority * {authority}")).unwrap();
        fs::write(folder.join("gone"), fs::read_to_string(folder.join("host_key.pub")).unwrap()).unwrap();
        assert!(server.log_in_by("RevokedHostKeys @/gone\n", server.env()).await.err().unwrap().0.contains("was revoked"));
        let other = server.log_in_by("HostKeyAlias other\n", server.env()).await;
        assert!(other.err().unwrap().0.contains("it is for 127.0.0.1"));
    });
}

#[test]
fn a_proxy_command_may_hand_over_its_connection_and_logins_may_be_chosen() {
    run(async |server| {
        let script = "import array,socket,sys\ns=socket.create_connection((sys.argv[1],int(sys.argv[2])))\nsocket.socket(fileno=1).sendmsg([b'x'],[(socket.SOL_SOCKET,socket.SCM_RIGHTS,array.array('i',[s.fileno()]))])\n";
        fs::write(server.folder.path().join("hand.py"), script).unwrap();
        let client = server.log_in_by("ProxyUseFdpass yes\nProxyCommand python3 @/hand.py %h %p\n", server.env()).await.unwrap();
        assert_eq!(output(&client, "echo handed").await.0, "handed\n");
        let denied = server.log_in_by("PreferredAuthentications password\n", server.env()).await;
        assert!(denied.err().unwrap().0.contains("permission denied"));
        for line in ["KexAlgorithms ecdh-sha2-nistp521\nCiphers aes256-cbc", "MACs hmac-sha2-512\nCiphers aes128-ctr", "BindAddress 127.0.0.1\nAddressFamily inet"] {
            // The server has to offer the old cipher for the first one.
            let entered = server.log_in_by(line, server.env()).await;
            assert_eq!(entered.is_ok(), !line.contains("cbc"), "{line}");
        }
    });
}

#[test]
fn a_command_of_the_config_runs_in_a_new_pane_only() {
    let Some(server) = Server::start() else { return };
    fs::write(server.folder.path().join("config"), "RemoteCommand echo from-the-config-%p\n").unwrap();
    for (command, wanted) in [(None, format!("from-the-config-{}", server.port)), (Some("echo my-own"), "my-own".into())] {
        let (session, output) = pane(&server, command);
        let mut shown = String::new();
        if command.is_none() {
            until(&output, &mut shown, "(yes/no)? ");
            session.write(b"yes\r");
        }
        until(&output, &mut shown, &wanted);
    }
}
