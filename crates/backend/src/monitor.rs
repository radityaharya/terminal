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
use crate::runtime::spawn_blocking;
use ts_rs::TS;

use crate::guard;
use crate::share::{Connection, Shares};

pub mod details;
mod remote;
pub mod sensors;
pub mod services;

/// Rates over less than this jump about; over more they no longer say what happens now.
const SHORTEST: Duration = Duration::from_millis(400);
const LONGEST: Duration = Duration::from_secs(10);
/// Always this size in /proc/diskstats, whatever the disk's own sectors are.
const SECTOR: u64 = 512;
/// More than any screen can show apart.
const MOST_CORES: usize = 1024;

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
    pub cpu: f64,
    pub cores: usize,
    /// Percent of each core by itself, in the machine's own order.
    pub core_shares: Vec<f64>,
    /// Programs running or waiting, on average over 1, 5 and 15 minutes.
    pub load: Option<[f64; 3]>,
    /// Seconds since the machine started.
    pub uptime: Option<f64>,
    pub memory: Space,
    /// Memory that holds nothing. What is neither used nor free is cache.
    #[ts(type = "number")]
    pub memory_free: u64,
    pub swap: Space,
    pub disks: Vec<Disk>,
    /// Bytes per second, over all disks and all network cards.
    pub disk_read: f64,
    pub disk_written: f64,
    pub received: f64,
    pub sent: f64,
    pub drives: Vec<DriveActivity>,
    pub cards: Vec<CardActivity>,
    pub processes: Vec<Process>,
    /// What it averaged since the look before, when that was too long ago to say what happens now.
    pub away: Option<Away>,
}

/// Percent of all cores, and bytes per second over all cards and all disks.
#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct Away {
    pub seconds: f64,
    pub cpu: f64,
    pub network: f64,
    pub disk: f64,
}

/// Bytes per second, and the percent of the time it had something to do.
#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct DriveActivity {
    pub name: String,
    pub read: f64,
    pub written: f64,
    pub busy: f64,
}

/// Bytes per second.
#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct CardActivity {
    pub name: String,
    pub received: f64,
    pub sent: f64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct Space {
    #[ts(type = "number")]
    pub used: u64,
    #[ts(type = "number")]
    pub total: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct Disk {
    pub mount: String,
    pub space: Space,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct Process {
    pub pid: i32,
    /// The one that started it, or that took it over.
    pub parent: i32,
    /// When it started, in ticks since boot. With the pid it names this process and no later one.
    #[ts(type = "number")]
    pub started: u64,
    pub name: String,
    pub cpu: f64,
    #[ts(type = "number")]
    pub memory: u64,
    /// The user may end it: it is theirs, and not a part of this app.
    pub can_end: bool,
}

struct Counters {
    at: Instant,
    /// Busy and all ticks of every core.
    busy: u64,
    ticks: u64,
    /// The same of each core, by its number.
    cores: Vec<(u32, u64, u64)>,
    drives: Vec<Drive>,
    cards: Vec<Card>,
    /// Ticks by pid and start.
    processes: HashMap<(i32, u64), u64>,
}

/// Bytes read and written, and the milliseconds it had something to do.
#[derive(Debug, PartialEq)]
struct Drive {
    name: String,
    read: u64,
    written: u64,
    busy: u64,
}

/// Bytes received and sent.
#[derive(Debug, PartialEq)]
struct Card {
    name: String,
    received: u64,
    sent: u64,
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

fn core_ticks(stat: &str) -> Vec<(u32, u64, u64)> {
    let cores = stat.lines().filter_map(|line| {
        let number = line.strip_prefix("cpu")?.split(' ').next()?.parse().ok()?;
        let (busy, all) = cpu_ticks(line.split_once(' ')?.1);
        Some((number, busy, all))
    });
    cores.take(MOST_CORES).collect()
}

/// Used is what isn't available to a new program, as `free` counts it. Then what is free, and the swap.
fn memory(meminfo: &str) -> (Space, u64, Space) {
    let field = |name: &str| {
        let line = meminfo.lines().find_map(|line| line.strip_prefix(name)?.strip_prefix(':'));
        line.and_then(|rest| numbers(rest).first().copied()).unwrap_or_default().saturating_mul(1024)
    };
    let space = |total: u64, free: u64| Space { used: total.saturating_sub(free), total };
    let (total, available) = (field("MemTotal"), field("MemAvailable"));
    // The kernel keeps some of the free memory to itself, so less than that may be available.
    (space(total, available), field("MemFree").min(available), space(field("SwapTotal"), field("SwapFree")))
}

/// Partitions and layers on top would count the same bytes again.
fn drives(diskstats: &str, real: impl Fn(&str) -> bool) -> Vec<Drive> {
    let number = |word: &str| word.parse::<u64>().unwrap_or(0);
    let drive = |line: &str| {
        let words: Vec<&str> = line.split_whitespace().collect();
        let bytes = |index: usize| number(words[index]).saturating_mul(SECTOR);
        (words.len() > 12 && real(words[2])).then(|| Drive { name: words[2].to_owned(), read: bytes(5), written: bytes(9), busy: number(words[12]) })
    };
    diskstats.lines().filter_map(drive).collect()
}

/// Bridges and tunnels carry what a real card carries too.
fn cards(dev: &str, real: impl Fn(&str) -> bool) -> Vec<Card> {
    let card = |line: &str| {
        let (name, rest) = line.split_once(':')?;
        let (name, fields) = (name.trim(), numbers(rest));
        (fields.len() > 8 && real(name)).then(|| Card { name: name.to_owned(), received: fields[0], sent: fields[8] })
    };
    dev.lines().filter_map(card).collect()
}

/// What happened between two looks. What is only in one of them has nothing to compare it with.
struct Between {
    cpu: f64,
    core_shares: Vec<f64>,
    drives: Vec<DriveActivity>,
    cards: Vec<CardActivity>,
}

fn between(old: &Counters, new: &Counters, seconds: f64) -> Between {
    let rate = |now: u64, before: u64| now.saturating_sub(before) as f64 / seconds;
    let share = |busy: u64, ticks: u64| (busy as f64 / ticks.max(1) as f64 * 100.0).min(100.0);
    let core = |&(number, busy, ticks): &(u32, u64, u64)| {
        let before = old.cores.iter().find(|core| core.0 == number)?;
        Some(share(busy.saturating_sub(before.1), ticks.saturating_sub(before.2)))
    };
    let drive = |now: &Drive| {
        let before = old.drives.iter().find(|drive| drive.name == now.name)?;
        let busy = (rate(now.busy, before.busy) / 10.0).min(100.0);
        Some(DriveActivity { name: now.name.clone(), read: rate(now.read, before.read), written: rate(now.written, before.written), busy })
    };
    let card = |now: &Card| {
        let before = old.cards.iter().find(|card| card.name == now.name)?;
        Some(CardActivity { name: now.name.clone(), received: rate(now.received, before.received), sent: rate(now.sent, before.sent) })
    };
    Between {
        cpu: share(new.busy.saturating_sub(old.busy), new.ticks.saturating_sub(old.ticks)),
        core_shares: new.cores.iter().filter_map(core).collect(),
        drives: new.drives.iter().filter_map(drive).collect(),
        cards: new.cards.iter().filter_map(card).collect(),
    }
}

fn away(old: &Counters, new: &Counters, seconds: f64) -> Away {
    let Between { cpu, drives, cards, .. } = between(old, new, seconds);
    let network = cards.iter().map(|card| card.received + card.sent).sum();
    let disk = drives.iter().map(|drive| drive.read + drive.written).sum();
    Away { seconds, cpu, network, disk }
}

/// The first number of /proc/uptime.
fn uptime(text: &str) -> Option<f64> {
    text.split(' ').next()?.parse().ok().filter(|time: &f64| time.is_finite() && *time >= 0.0)
}

fn load(loadavg: &str) -> Option<[f64; 3]> {
    let mut words = loadavg.split(' ').map(|word| word.parse().ok().filter(|load: &f64| load.is_finite() && *load >= 0.0));
    Some([words.next()??, words.next()??, words.next()??])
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
    let stat = read("/proc/stat");
    let (busy, ticks) = cpu_ticks(&stat);
    let seen = processes(page);
    let counters = Counters {
        at: Instant::now(),
        busy,
        ticks,
        cores: core_ticks(&stat),
        drives: drives(&read("/proc/diskstats"), has_device("block")),
        cards: cards(&read("/proc/net/dev"), has_device("class/net")),
        processes: seen.iter().map(|process| ((process.pid, process.started), process.ticks)).collect(),
    };
    (counters, seen)
}

fn sample(last: &mut Option<Counters>) -> SystemSample {
    let page = sysconf(SysconfVar::PAGE_SIZE).ok().flatten().unwrap_or(4096) as u64;
    let (before, away) = match last.take() {
        Some(before) if before.at.elapsed() < LONGEST => (before, None),
        old => {
            let before = count(page).0;
            let away = old.map(|old| away(&old, &before, (before.at - old.at).as_secs_f64()));
            (before, away)
        }
    };
    sleep(SHORTEST.saturating_sub(before.at.elapsed()));
    let (now, seen) = count(page);
    let ticks = now.ticks.saturating_sub(before.ticks).max(1) as f64;
    let seconds = (now.at - before.at).as_secs_f64();
    let Between { cpu, core_shares, drives, cards } = between(&before, &now, seconds);
    let (memory, memory_free, swap) = memory(&read("/proc/meminfo"));
    let me = Uid::current().as_raw();
    let processes = seen
        .into_iter()
        .map(|Seen { pid, parent, started, name, ticks: used, memory }| {
            // One that is new did all its work since the last sample.
            let used = used.saturating_sub(before.processes.get(&(pid, started)).copied().unwrap_or(0));
            let can_end = owner(pid) == Some(me) && !is_app(pid, parent, &name);
            let name = full_name(name, &fs::read(format!("/proc/{pid}/cmdline")).unwrap_or_default());
            Process { pid, parent, started, name, cpu: used as f64 / ticks * 100.0, memory, can_end }
        })
        .collect();
    let result = SystemSample {
        cpu,
        core_shares,
        load: load(&read("/proc/loadavg")),
        uptime: uptime(&read("/proc/uptime")),
        cores: std::thread::available_parallelism().map_or(1, usize::from),
        memory,
        memory_free,
        swap,
        disks: mounts(&read("/proc/self/mounts"))
            .into_iter()
            .filter_map(|mount| Some(Disk { space: space_on(&mount)?, mount }))
            .collect(),
        disk_read: drives.iter().map(|drive| drive.read).sum(),
        disk_written: drives.iter().map(|drive| drive.written).sum(),
        received: cards.iter().map(|card| card.received).sum(),
        sent: cards.iter().map(|card| card.sent).sum(),
        drives,
        cards,
        processes,
        away,
    };
    *last = Some(now);
    result
}

pub async fn system_sample(shares: &Shares, monitor: &Monitor, machine: Option<String>) -> Result<SystemSample, String> {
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
        remote::sample(&mut last, |line| {
            let done = connection.run(line, remote::LIMIT as u64 + 1, until.saturating_duration_since(Instant::now()))?;
            // Such a shell refuses the way the reading starts.
            if done.out.is_empty() && done.said.contains("restricted") {
                return Err("This server’s login shell is restricted, so the monitor can’t read it.".into());
            }
            Ok(done.out)
        })
    };
    spawn_blocking(read).await.map_err(|error| error.to_string())?
}

/// Asks a process to end, or with `force` ends it, on the machine it was seen on and no other.
pub async fn end_process(shares: &Shares, machine: Option<String>, pid: i32, started: u64, force: bool) -> Result<(), String> {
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
        let (memory, free, swap) = memory("MemTotal: 100 kB\nMemFree: 5 kB\nMemAvailable: 60 kB\nSwapTotal: 8 kB\nSwapFree: 8 kB\n");
        assert_eq!((memory.used, memory.total, swap.used, swap.total), (40 * 1024, 100 * 1024, 0, 8 * 1024));
        assert_eq!(free, 5 * 1024);
    }

    #[test]
    fn counts_only_real_disks_and_cards() {
        let disks = "259 0 nvme0n1 1 0 10 0 1 0 20 0 0 7 0\n259 1 nvme0n1p1 1 0 10 0 1 0 20 0 0 7 0\n";
        assert_eq!(drives(disks, |name| name == "nvme0n1"), [Drive { name: "nvme0n1".into(), read: 10 * SECTOR, written: 20 * SECTOR, busy: 7 }]);
        let text = "Inter-| Receive\n face |bytes\n    lo: 7 0 0 0 0 0 0 0 7 0\n wlan0: 3 0 0 0 0 0 0 0 4 0\n";
        assert_eq!(cards(text, |name| name == "wlan0"), [Card { name: "wlan0".into(), received: 3, sent: 4 }]);
    }

    #[test]
    fn compares_each_core_and_device_with_itself() {
        let counters = |stat: &str, disks: &str, dev: &str| Counters {
            at: Instant::now(),
            busy: cpu_ticks(stat).0,
            ticks: cpu_ticks(stat).1,
            cores: core_ticks(stat),
            drives: drives(disks, |_| true),
            cards: cards(dev, |_| true),
            processes: HashMap::new(),
        };
        let old = counters("cpu  20 0 0 180 0\ncpu0 10 0 0 90 0\ncpu2 10 0 0 90 0\nintr 5", "8 0 sda 1 0 2 0 1 0 4 0 0 100 0", "eth0: 100 0 0 0 0 0 0 0 200");
        // A core was switched on, and a disk and a card were added, which have counted for long.
        let new = counters(
            "cpu  70 0 0 230 0\ncpu0 10 0 0 140 0\ncpu1 900 0 0 0 0\ncpu2 60 0 0 90 0\nintr 5",
            "8 0 sda 1 0 6 0 1 0 4 0 0 600 0\n8 16 sdb 1 0 9000 0 1 0 9000 0 0 9000 0",
            "eth0: 300 0 0 0 0 0 0 0 200\neth1: 9000 0 0 0 0 0 0 0 9000",
        );
        let Between { cpu, core_shares, drives, cards } = between(&old, &new, 2.0);
        assert_eq!((cpu, core_shares), (50.0, vec![0.0, 100.0]));
        assert_eq!(drives, [DriveActivity { name: "sda".into(), read: 1024.0, written: 0.0, busy: 25.0 }]);
        assert_eq!(cards, [CardActivity { name: "eth0".into(), received: 100.0, sent: 0.0 }]);
    }

    #[test]
    fn leaves_out_a_load_or_uptime_that_makes_no_sense() {
        assert_eq!((load("0.52 1.10 2.00 1/900 77\n"), uptime("93.5 11.0\n")), (Some([0.52, 1.1, 2.0]), Some(93.5)));
        assert_eq!((load(""), load("1 NaN 2"), load("1 2"), uptime(""), uptime("inf 1")), (None, None, None, None, None));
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
        assert!((0.0..=100.0).contains(&sample.cpu) && sample.memory.used + sample.memory_free <= sample.memory.total);
        assert!(!sample.core_shares.is_empty() && sample.core_shares.iter().all(|share| (0.0..=100.0).contains(share)));
        assert!(sample.load.is_some() && sample.uptime.is_some());
        assert!(sample.processes.iter().any(|process| process.pid == std::process::id() as i32 && !process.can_end));
        assert!(last.is_some());
    }
}
