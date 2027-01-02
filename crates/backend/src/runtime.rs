//! Where everything that waits for a network or a program runs.

use std::future::Future;
use std::sync::LazyLock;

use tokio::runtime::{Builder, EnterGuard, Runtime};
pub use tokio::task::JoinHandle;

static RUNTIME: LazyLock<Runtime> = LazyLock::new(|| {
    // Nearly all it does is wait, so a few threads are plenty.
    let threads = std::thread::available_parallelism().map_or(2, |count| count.get().clamp(1, 4));
    Builder::new_multi_thread().worker_threads(threads).thread_name("backend").enable_all().build().expect("the system gives threads")
});

pub fn block_on<F: Future>(future: F) -> F::Output {
    RUNTIME.block_on(future)
}

pub fn spawn<F: Future<Output: Send + 'static> + Send + 'static>(future: F) -> JoinHandle<F::Output> {
    RUNTIME.spawn(future)
}

pub fn spawn_blocking<T: Send + 'static>(run: impl FnOnce() -> T + Send + 'static) -> JoinHandle<T> {
    RUNTIME.spawn_blocking(run)
}

/// Until the guard is dropped, this thread may open what belongs to the runtime.
pub fn enter() -> EnterGuard<'static> {
    RUNTIME.enter()
}
