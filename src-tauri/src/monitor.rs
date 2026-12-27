//! What this computer or a pane's server is doing, for the tools sidebar. Nothing runs here by itself: each
//! sample is asked for, and rates are worked out against the one before.

use std::collections::HashMap;
use std::fs;
use std::os::fd::{FromRawFd, OwnedFd};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::thread::sleep;
use std::time::{Duration, Instant};

use nix::libc;
use nix::sys::statvfs::statvfs;
use nix::unistd::{SysconfVar, Uid, sysconf};
use serde::Serialize;
use tauri::State;
use tauri::async_runtime::spawn_blocking;
use ts_rs::TS;

use crate::guard;
use crate::share::{Connection, Shares};

mod remote;

/// Rates over less than this jump about; over more they no longer say what happens now.
const SHORTEST: Duration = Duration::from_millis(400);
const LONGEST: Duration = Duration::from_secs(10);
/// Always this size in /proc/diskstats, whatever the disk's own sectors are.
const SECTOR: u64 = 512;

/// For all that one sample or one signal asks of a server.
const ANSWER: Duration = Duration::from_secs(20);

/// The last reading of each machine, so no rate is ever worked out from two of them.
#[derive(Default)]
pub struct Monitor {
    here: Arc<Mutex<Option<Counters>>>,
    servers: Mutex<HashMap<String, Arc<Mutex<Option<remote::Reading>>>>>,
}

impl Monitor {
    /// Also forgets the servers whose connection has closed.
    fn server(&self, id: &str, open: impl Fn(&str) -> bool) -> Arc<Mutex<Option<remote::Reading>>> {
        let mut servers = guard(&self.servers);
        servers.retain(|id, _| open(id));
        servers.entry(id.to_owned()).or_default().clone()
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct SystemSample {
    /// Percent of all cores together, as everywhere in here.
    cpu: f64,
    cores: usize,
    memory: Space,
    swap: Space,
    disks: Vec<Disk>,
    /// Bytes per second, over all disks and all network cards.
    disk_read: f64,
    disk_written: f64,
    received: f64,
    sent: f64,
    processes: Vec<Process>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct Space {
    #[ts(type = "number")]
    used: u64,
    #[ts(type = "number")]
    total: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct Disk {
    mount: String,
    space: Space,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct Process {
    pid: i32,
    /// When it started, in ticks since boot. With the pid it names this process and no later one.
    #[ts(type = "number")]
    started: u64,
    name: String,
    cpu: f64,
    #[ts(type = "number")]
    memory: u64,
    /// The user may end it: it is theirs, and not a part of this app.
    can_end: bool,
}

struct Counters {
    at: Instant,
    /// Busy and all ticks of every core.
    busy: u64,
    ticks: u64,
    disk: (u64, u64),
    network: (u64, u64),
    /// Ticks by pid and start.
    processes: HashMap<(i32, u64), u64>,
}

struct Seen {
    pid: i32,
    parent: i32,
    started: u64,
    name: String,
    ticks: u64,
    memory: u64,
}

fn read(path: &str) -> String {
    fs::read_to_string(path).unwrap_or_default()
}

fn numbers(text: &str) -> Vec<u64> {
    text.split_whitespace().filter_map(|word| word.parse().ok()).collect()
}

/// Busy and all ticks. Time given to guests is already within user time.
fn cpu_ticks(stat: &str) -> (u64, u64) {
    let fields = numbers(stat.lines().next().unwrap_or_default().trim_start_matches("cpu"));
    let sum = |fields: &[u64]| fields.iter().fold(0u64, |sum, &ticks| sum.saturating_add(ticks));
    let all = sum(&fields[..fields.len().min(8)]);
    let idle = sum(fields.get(3..5).unwrap_or_default());
    (all.saturating_sub(idle), all)
}

/// Used is what isn't available to a new program, as `free` counts it.
fn memory(meminfo: &str) -> (Space, Space) {
    let field = |name: &str| {
        let line = meminfo.lines().find_map(|line| line.strip_prefix(name)?.strip_prefix(':'));
        line.and_then(|rest| numbers(rest).first().copied()).unwrap_or_default().saturating_mul(1024)
    };
    let space = |total: u64, free: u64| Space { used: total.saturating_sub(free), total };
    (space(field("MemTotal"), field("MemAvailable")), space(field("SwapTotal"), field("SwapFree")))
}

/// Bytes read and written. Partitions and layers on top would count the same bytes again.
fn disk_bytes(diskstats: &str, real: impl Fn(&str) -> bool) -> (u64, u64) {
    let mut sum = (0u64, 0u64);
    let bytes = |word: &str| word.parse::<u64>().unwrap_or(0).saturating_mul(SECTOR);
    for line in diskstats.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();
        if words.len() > 9 && real(words[2]) {
            sum.0 = sum.0.saturating_add(bytes(words[5]));
            sum.1 = sum.1.saturating_add(bytes(words[9]));
        }
    }
    sum
}

/// Bytes received and sent. Bridges and tunnels carry what a real card carries too.
fn network_bytes(dev: &str, real: impl Fn(&str) -> bool) -> (u64, u64) {
    let mut sum = (0u64, 0u64);
    for (name, rest) in dev.lines().filter_map(|line| line.split_once(':')) {
        let fields = numbers(rest);
        if fields.len() > 8 && real(name.trim()) {
            sum.0 = sum.0.saturating_add(fields[0]);
            sum.1 = sum.1.saturating_add(fields[8]);
        }
    }
    sum
}

/// Mount points of real disks, each disk once. Spaces are written as `\040`.
fn mounts(text: &str) -> Vec<String> {
    let mut devices = Vec::new();
    let mut found = Vec::new();
    for line in text.lines() {
        let words: Vec<&str> = line.split(' ').collect();
        let [device, mount, kind, ..] = words[..] else { continue };
        let real = device.starts_with("/dev/") && !device.starts_with("/dev/loop") && kind != "squashfs";
        if real && !mount.starts_with("/boot") && !devices.contains(&device) {
            devices.push(device);
            found.push(mount.replace("\\040", " "));
        }
    }
    found
}

fn space_on(mount: &str) -> Option<Space> {
    let stat = statvfs(mount).ok()?;
    let size = stat.fragment_size();
    Some(Space { used: (stat.blocks() - stat.blocks_free()) * size, total: stat.blocks() * size })
}

/// The name stands in brackets and may itself hold brackets and spaces.
fn parse_process(pid: i32, stat: &str, page: u64) -> Option<Seen> {
    let (start, end) = (stat.find('(')?, stat.rfind(')')?);
    let fields: Vec<&str> = stat.get(end + 2..)?.split(' ').collect();
    let number = |index: usize| fields.get(index)?.parse::<u64>().ok();
    Some(Seen {
        pid,
        parent: fields.get(1)?.parse().ok()?,
        name: stat.get(start + 1..end)?.to_owned(),
        ticks: number(11)?.saturating_add(number(12)?),
        started: number(19)?,
        memory: number(21)?.saturating_mul(page),
    })
}

fn processes(page: u64) -> Vec<Seen> {
    let Ok(entries) = fs::read_dir("/proc") else { return Vec::new() };
    let pids = entries.filter_map(|entry| entry.ok()?.file_name().to_str()?.parse::<i32>().ok());
    pids.filter_map(|pid| parse_process(pid, &read(&format!("/proc/{pid}/stat")), page))
        // The kernel's own threads have no memory and can't be ended.
        .filter(|process| process.memory > 0)
        .collect()
}

/// The kernel cuts names at 15 bytes. The rest is in the command line, if that begins the same.
fn full_name(short: String, cmdline: &[u8]) -> String {
    let first = cmdline.split(|&byte| byte == 0).next().unwrap_or_default();
    let first = String::from_utf8_lossy(first);
    let name = first.rsplit('/').next().unwrap_or_default();
    if short.len() == 15 && name.starts_with(&short) { name.to_owned() } else { short }
}

fn owner(pid: i32) -> Option<u32> {
    use std::os::unix::fs::MetadataExt;
    fs::metadata(format!("/proc/{pid}")).ok().map(|data| data.uid())
}

/// This app, and the web view's processes, without which it can't go on.
fn is_app(pid: i32, parent: i32, name: &str) -> bool {
    let own = std::process::id() as i32;
    pid == own || (parent == own && name.starts_with("WebKit"))
}

fn count(page: u64) -> (Counters, Vec<Seen>) {
    let has_device = |kind: &'static str| move |name: &str| Path::new(&format!("/sys/{kind}/{name}/device")).exists();
    let (busy, ticks) = cpu_ticks(&read("/proc/stat"));
    let seen = processes(page);
    let counters = Counters {
        at: Instant::now(),
        busy,
        ticks,
        disk: disk_bytes(&read("/proc/diskstats"), has_device("block")),
        network: network_bytes(&read("/proc/net/dev"), has_device("class/net")),
        processes: seen.iter().map(|process| ((process.pid, process.started), process.ticks)).collect(),
    };
    (counters, seen)
}

fn sample(last: &mut Option<Counters>) -> SystemSample {
    let page = sysconf(SysconfVar::PAGE_SIZE).ok().flatten().unwrap_or(4096) as u64;
    let before = match last.take().filter(|last| last.at.elapsed() < LONGEST) {
        Some(before) => before,
        None => count(page).0,
    };
    sleep(SHORTEST.saturating_sub(before.at.elapsed()));
    let (now, seen) = count(page);
    let ticks = now.ticks.saturating_sub(before.ticks).max(1) as f64;
    let seconds = (now.at - before.at).as_secs_f64();
    let rate = |now: u64, before: u64| now.saturating_sub(before) as f64 / seconds;
    let (memory, swap) = memory(&read("/proc/meminfo"));
    let me = Uid::current().as_raw();
    let processes = seen
        .into_iter()
        .map(|Seen { pid, parent, started, name, ticks: used, memory }| {
            // One that is new did all its work since the last sample.
            let used = used.saturating_sub(before.processes.get(&(pid, started)).copied().unwrap_or(0));
            let can_end = owner(pid) == Some(me) && !is_app(pid, parent, &name);
            let name = full_name(name, &fs::read(format!("/proc/{pid}/cmdline")).unwrap_or_default());
            Process { pid, started, name, cpu: used as f64 / ticks * 100.0, memory, can_end }
        })
        .collect();
    let result = SystemSample {
        cpu: now.busy.saturating_sub(before.busy) as f64 / ticks * 100.0,
        cores: std::thread::available_parallelism().map_or(1, usize::from),
        memory,
        swap,
        disks: mounts(&read("/proc/self/mounts"))
            .into_iter()
            .filter_map(|mount| Some(Disk { space: space_on(&mount)?, mount }))
            .collect(),
        disk_read: rate(now.disk.0, before.disk.0),
        disk_written: rate(now.disk.1, before.disk.1),
        received: rate(now.network.0, before.network.0),
        sent: rate(now.network.1, before.network.1),
        processes,
    };
    *last = Some(now);
    result
}

#[tauri::command]
pub async fn system_sample(shares: State<'_, Shares>, monitor: State<'_, Monitor>, machine: Option<String>) -> Result<SystemSample, String> {
    let Some(id) = machine else {
        let last = monitor.here.clone();
        return spawn_blocking(move || sample(&mut guard(&last))).await.map_err(|error| error.to_string());
    };
    let last = monitor.server(&id, |id| shares.find(id).is_ok());
    let connection = shares.find(&id)?;
    let read = move || {
        let mut last = guard(&last);
        let until = Instant::now() + ANSWER;
        // One byte more than it may hold, so an answer that is too long is known from one that just fits.
        remote::sample(&mut last, |line| connection.run(line, remote::LIMIT as u64 + 1, until.saturating_duration_since(Instant::now())).map(|done| done.out))
    };
    spawn_blocking(read).await.map_err(|error| error.to_string())?
}

/// Asks a process to end, or with `force` ends it, on the machine it was seen on and no other.
#[tauri::command]
pub async fn end_process(shares: State<'_, Shares>, machine: Option<String>, pid: i32, started: u64, force: bool) -> Result<(), String> {
    let server = machine.map(|id| shares.find(&id)).transpose()?;
    let end = move || match server {
        None => end_here(pid, started, force),
        Some(server) => end_there(&server, pid, started, force),
    };
    spawn_blocking(end).await.map_err(|error| error.to_string())?
}

fn end_there(server: &Connection, pid: i32, started: u64, force: bool) -> Result<(), String> {
    remote::end_process(pid, started, force, |line| {
        // The signal may have been sent before the answer was lost.
        server.run(line, 64 * 1024, ANSWER).map(|done| done.out).map_err(|error| format!("{error} The process may have ended all the same."))
    })
}

/// The handle is taken before the checks, so what is checked is what gets the signal, even if
/// the pid is given to another meanwhile.
fn end_here(pid: i32, started: u64, force: bool) -> Result<(), String> {
    const GONE: &str = "It has already ended.";
    // SAFETY: takes no pointers, and a result that isn't negative is a descriptor of ours.
    let handle = unsafe { libc::syscall(libc::SYS_pidfd_open, pid, 0) };
    if pid <= 1 || handle < 0 {
        return Err(GONE.into());
    }
    let handle = unsafe { OwnedFd::from_raw_fd(handle as i32) };
    let process = parse_process(pid, &read(&format!("/proc/{pid}/stat")), 1).ok_or(GONE)?;
    if process.started != started {
        return Err(GONE.into());
    }
    if owner(pid) != Some(Uid::current().as_raw()) {
        return Err("It belongs to another user, so it can’t be ended from here.".into());
    }
    if is_app(pid, process.parent, &process.name) {
        return Err("It is a part of this app.".into());
    }
    let signal = if force { libc::SIGKILL } else { libc::SIGTERM };
    let info = std::ptr::null::<libc::siginfo_t>();
    // SAFETY: the descriptor is open, and without details the kernel fills them in.
    let sent = unsafe { libc::syscall(libc::SYS_pidfd_send_signal, std::os::fd::AsRawFd::as_raw_fd(&handle), signal, info, 0) };
    if sent == 0 { Ok(()) } else { Err(format!("It couldn’t be ended: {}.", std::io::Error::last_os_error())) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_the_processor_without_idle_time_or_guests_twice() {
        assert_eq!(cpu_ticks("cpu  10 1 5 80 4 0 1 0 9 0\ncpu0 1 1 1 1"), (17, 101));
    }

    #[test]
    fn memory_in_use_is_what_is_not_available() {
        let (memory, swap) = memory("MemTotal: 100 kB\nMemFree: 5 kB\nMemAvailable: 60 kB\nSwapTotal: 8 kB\nSwapFree: 8 kB\n");
        assert_eq!((memory.used, memory.total, swap.used, swap.total), (40 * 1024, 100 * 1024, 0, 8 * 1024));
    }

    #[test]
    fn counts_only_real_disks_and_cards() {
        let disks = "259 0 nvme0n1 1 0 10 0 1 0 20 0 0 0 0\n259 1 nvme0n1p1 1 0 10 0 1 0 20 0 0 0 0\n";
        assert_eq!(disk_bytes(disks, |name| name == "nvme0n1"), (10 * SECTOR, 20 * SECTOR));
        let cards = "Inter-| Receive\n face |bytes\n    lo: 7 0 0 0 0 0 0 0 7 0\n wlan0: 3 0 0 0 0 0 0 0 4 0\n";
        assert_eq!(network_bytes(cards, |name| name == "wlan0"), (3, 4));
    }

    #[test]
    fn lists_each_real_disk_once() {
        let text = "/dev/sda2 / ext4 rw 0 0\nproc /proc proc rw 0 0\n/dev/sda2 /var/snap ext4 rw 0 0\n/dev/sda1 /boot/efi vfat rw 0 0\n/dev/loop1 /snap/x squashfs ro 0 0\n/dev/sdb1 /media/my\\040stick vfat rw 0 0\n";
        assert_eq!(mounts(text), ["/", "/media/my stick"]);
    }

    #[test]
    fn reads_a_process_with_an_odd_name() {
        let stat = "7 (a) b (c) S 3 7 7 0 -1 0 0 0 0 0 40 2 0 0 20 0 1 0 555 1000 12 0";
        let process = parse_process(7, stat, 4096).unwrap();
        assert_eq!((process.name.as_str(), process.parent, process.ticks, process.started, process.memory), ("a) b (c", 3, 42, 555, 12 * 4096));
        assert_eq!(full_name("a-name-that-is-".into(), b"/usr/bin/a-name-that-is-long\0-x\0"), "a-name-that-is-long");
        assert_eq!(full_name("bash".into(), b"/usr/bin/other\0"), "bash");
    }

    #[test]
    fn ends_only_the_process_it_was_shown() {
        let mut child = std::process::Command::new("sleep").arg("60").spawn().unwrap();
        let pid = child.id() as i32;
        let started = parse_process(pid, &read(&format!("/proc/{pid}/stat")), 1).unwrap().started;
        assert!(end_here(pid, started + 1, false).is_err());
        assert!(child.try_wait().unwrap().is_none());
        end_here(pid, started, false).unwrap();
        assert!(!child.wait().unwrap().success());
        assert!(end_here(1, 0, true).is_err());
        let own = std::process::id() as i32;
        let started = parse_process(own, &read("/proc/self/stat"), 1).unwrap().started;
        assert!(end_here(own, started, true).is_err());
    }

    #[test]
    fn each_server_keeps_its_own_reading_until_its_connection_closes() {
        let monitor = Monitor::default();
        let one = monitor.server("server-1", |_| true);
        let two = monitor.server("server-2", |_| true);
        assert!(!Arc::ptr_eq(&one, &two) && Arc::ptr_eq(&one, &monitor.server("server-1", |_| true)));
        monitor.server("server-2", |id| id == "server-2");
        assert!(!Arc::ptr_eq(&one, &monitor.server("server-1", |_| true)));
    }

    #[test]
    fn a_sample_is_within_its_bounds() {
        let mut last = None;
        let sample = sample(&mut last);
        assert!((0.0..=100.0).contains(&sample.cpu) && sample.memory.used < sample.memory.total);
        assert!(sample.processes.iter().any(|process| process.pid == std::process::id() as i32 && !process.can_end));
        assert!(last.is_some());
    }
}
