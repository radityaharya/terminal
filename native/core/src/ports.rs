//! A port of the server opened on this phone, so that a browser here can reach it at 127.0.0.1.
//! The core listens itself, and carries each connection over a channel of the server's SSH
//! connection. Stopping it, or ending the connection, closes the port.

use std::sync::Arc;
use std::time::Duration;

use terminal_ssh::Client;
use tokio::io::copy_bidirectional;
use tokio::net::TcpListener;
use tokio::task::{AbortHandle, JoinSet};
use tokio::time::{sleep, timeout};

use crate::{Connection, CoreError, failed};

const ANSWER: Duration = Duration::from_secs(20);

/// A port of the server that is open on this phone. It stays open until stopped or dropped.
#[derive(uniffi::Object)]
pub struct Forward {
    local: u16,
    remote: u16,
    task: AbortHandle,
}

#[uniffi::export]
impl Forward {
    /// The port on this phone to open in a browser, at 127.0.0.1.
    pub fn local_port(&self) -> u16 {
        self.local
    }

    /// The port of the server it leads to.
    pub fn remote_port(&self) -> u16 {
        self.remote
    }

    /// Closes the port. Connections that are going on end with it.
    pub fn stop(&self) {
        self.task.abort();
    }
}

impl Drop for Forward {
    fn drop(&mut self) {
        self.task.abort();
    }
}

/// Takes connections to the port here, and carries each one to the server's port. Dropping this
/// ends the connections that are going on too, through the set.
async fn carry(listener: TcpListener, client: Arc<Client>, remote: u16) {
    let mut streams = JoinSet::new();
    loop {
        let Ok((mut here, _)) = listener.accept().await else {
            // Such as too many open files, which passes.
            sleep(Duration::from_millis(100)).await;
            continue;
        };
        while streams.try_join_next().is_some() {}
        let client = client.clone();
        streams.spawn(async move {
            let _ = here.set_nodelay(true);
            if let Ok(there) = client.tcp("127.0.0.1", remote).await {
                let _ = copy_bidirectional(&mut here, &mut there.into_stream()).await;
            }
        });
    }
}

#[uniffi::export]
impl Connection {
    /// Opens `remote`, a port of the server, on this phone at `local`, or at a free port when `local`
    /// is 0. Fails with a sentence when nothing answers at `remote`.
    pub fn forward(&self, remote: u16, local: u16) -> Result<Arc<Forward>, CoreError> {
        let client = self.client.clone();
        let (listener, local) = self.runtime.block_on(async {
            match timeout(ANSWER, client.tcp("127.0.0.1", remote)).await {
                Err(_) => return Err(failed("The server took too long to answer.")),
                Ok(Ok(channel)) => {
                    let _ = channel.close().await;
                }
                Ok(Err(_)) => return Err(failed(format!("Nothing answers on port {remote} of this server. Start your program there, then try again."))),
            }
            let listener = TcpListener::bind(("127.0.0.1", local)).await.map_err(failed)?;
            let local = listener.local_addr().map_err(failed)?.port();
            Ok::<_, CoreError>((listener, local))
        })?;
        let task = self.runtime.spawn(carry(listener, client, remote));
        Ok(Arc::new(Forward { local, remote, task: task.abort_handle() }))
    }
}
