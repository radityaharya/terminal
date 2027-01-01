//! What a Linux server is doing, and its systemd services. Each look is one shell script that `run`
//! sends to the server on its standard input. It reads /proc and /sys and changes nothing. Its answer is
//! checked line by line: a line that makes no sense is left out, and only words and numbers from here go
//! into the commands that end a process or act on a service.

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use crate::{Connection, CoreError};

/// The most a server's answer may hold. More than any screen shows.
const LIMIT: usize = 4 << 20;
const MARK: &str = "@rh ";
const NO_ANSWER: &str = "The monitor couldn’t read this server.";
/// Rates over less than this many seconds jump about; over more they no longer say what happens now.
const SHORTEST: f64 = 0.2;
const LONGEST: f64 = 10.0;
/// The gap between two looks when there is no earlier one to compare with.
const FIRST_GAP: Duration = Duration::from_millis(500);
/// /proc/diskstats always counts in 512-byte sectors, whatever the disk's own size is.
const SECTOR: u64 = 512;
const MOST_CORES: usize = 1024;
const MOST_TEMPERATURES: usize = 8;
const LOG_LINES: usize = 200;
const LOG_LINE: usize = 2000;
const GONE: &str = "It has already ended.";
const NOT_A_SERVICE: &str = "That isn’t a service.";
const ACT_UNKNOWN: &str = "No answer came back, so it may or may not have been done.";

/// What one look counted. The next sample works out rates from it, so it is passed back as it came.
#[derive(uniffi::Record, Clone, Debug, Default, PartialEq)]
pub struct MonitorLook {
    /// Seconds since the server started, by its own clock.
    pub uptime: f64,
    /// An id that changes at every start of the server.
    pub boot: String,
    /// Busy and all ticks of the processor, and of each core by its number.
    pub busy: u64,
    pub ticks: u64,
    pub cores: Vec<MonitorCoreTicks>,
    pub drives: Vec<MonitorDriveCount>,
    pub cards: Vec<MonitorCardCount>,
    pub processes: Vec<MonitorProcessTicks>,
}

#[derive(uniffi::Record, Clone, Debug, Default, PartialEq)]
pub struct MonitorCoreTicks {
    pub number: u32,
    pub busy: u64,
    pub ticks: u64,
}

/// Bytes read and written so far, and the milliseconds the drive had something to do.
#[derive(uniffi::Record, Clone, Debug, Default, PartialEq)]
pub struct MonitorDriveCount {
    pub name: String,
    pub read: u64,
    pub written: u64,
    pub busy: u64,
}

#[derive(uniffi::Record, Clone, Debug, Default, PartialEq)]
pub struct MonitorCardCount {
    pub name: String,
    pub received: u64,
    pub sent: u64,
}

#[derive(uniffi::Record, Clone, Debug, Default, PartialEq)]
pub struct MonitorProcessTicks {
    pub pid: i32,
    /// When it started, in ticks since the server started. Pid and this name one process.
    pub started: u64,
    pub ticks: u64,
}

#[derive(uniffi::Record, Clone, Copy, Debug, Default, PartialEq)]
pub struct MonitorSpace {
    pub used: u64,
    pub total: u64,
}

#[derive(uniffi::Record, Clone, Debug, PartialEq)]
pub struct MonitorDisk {
    pub mount: String,
    pub space: MonitorSpace,
}

/// Bytes per second, and the percent of the time the drive had something to do.
#[derive(uniffi::Record, Clone, Debug, PartialEq)]
pub struct MonitorDriveRate {
    pub name: String,
    pub read: f64,
    pub written: f64,
    pub busy: f64,
}

/// Bytes per second.
#[derive(uniffi::Record, Clone, Debug, PartialEq)]
pub struct MonitorCardRate {
    pub name: String,
    pub received: f64,
    pub sent: f64,
}

#[derive(uniffi::Record, Clone, Debug, PartialEq)]
pub struct MonitorTemperature {
    pub name: String,
    pub celsius: f64,
    /// At or above the limit the sensor itself gives.
    pub hot: bool,
}

#[derive(uniffi::Record, Clone, Debug, PartialEq)]
pub struct MonitorProcess {
    pub pid: i32,
    /// The one that started it, or that took it over.
    pub parent: i32,
    pub started: u64,
    pub name: String,
    /// Percent of all cores together.
    pub cpu: f64,
    pub memory: u64,
    /// The user owns it, and it is not a part of the connection that shows this.
    pub can_end: bool,
}

/// One sample of the server. `look` goes back in with the next call.
#[derive(uniffi::Record, Clone, Debug, PartialEq)]
pub struct MonitorSample {
    /// Percent of all cores together, and of each core by itself in the machine's own order.
    pub cpu: f64,
    pub core_shares: Vec<f64>,
    pub cores: u32,
    /// Programs running or waiting, over 1, 5 and 15 minutes. Empty when the server didn't say.
    pub load: Vec<f64>,
    /// Seconds since the server started.
    pub uptime: Option<f64>,
    pub memory: MonitorSpace,
    /// Memory that holds nothing. What is neither used nor free is cache.
    pub memory_free: u64,
    pub swap: MonitorSpace,
    pub disks: Vec<MonitorDisk>,
    /// Bytes per second, over all disks and all network cards.
    pub disk_read: f64,
    pub disk_written: f64,
    pub received: f64,
    pub sent: f64,
    pub drives: Vec<MonitorDriveRate>,
    pub cards: Vec<MonitorCardRate>,
    pub temperatures: Vec<MonitorTemperature>,
    pub processes: Vec<MonitorProcess>,
    pub look: MonitorLook,
}

#[derive(uniffi::Enum, Clone, Copy, Debug, PartialEq)]
pub enum MonitorServiceState {
    Failed,
    Starting,
    Running,
    Finished,
    Stopped,
}

#[derive(uniffi::Record, Clone, Debug, PartialEq)]
pub struct MonitorService {
    pub name: String,
    /// The user's own, and not the system's.
    pub user: bool,
    pub state: MonitorServiceState,
    pub description: String,
}

#[derive(uniffi::Record, Clone, Debug, PartialEq)]
pub struct MonitorServices {
    /// Whoever asks is root, and needs no sudo for the system's services.
    pub root: bool,
    pub services: Vec<MonitorService>,
}

#[derive(uniffi::Enum, Clone, Copy, Debug, PartialEq)]
pub enum MonitorVerb {
    Start,
    Restart,
    Stop,
}

#[derive(uniffi::Enum, Clone, Debug, PartialEq)]
pub enum MonitorActed {
    Done,
    /// The system's service takes a password for sudo, which can't be asked here.
    NeedsSudo,
    /// What systemd said.
    Failed { said: String },
}

#[derive(uniffi::Record, Clone, Debug, PartialEq)]
pub struct MonitorDetail {
    pub name: String,
    pub value: String,
}

#[derive(uniffi::Record, Clone, Debug, PartialEq)]
pub struct MonitorServiceReport {
    /// As it is now, unless systemd didn't say.
    pub state: Option<MonitorServiceState>,
    pub details: Vec<MonitorDetail>,
    /// The newest lines of the journal, oldest first.
    pub log: Vec<String>,
    /// The journal says the user may not read all of it.
    pub denied: bool,
}

/// One look, read from the answer of the server.
struct Reading {
    look: MonitorLook,
    load: Vec<f64>,
    cores: u32,
    memory: MonitorSpace,
    memory_free: u64,
    swap: MonitorSpace,
    disks: Vec<MonitorDisk>,
    temperatures: Vec<MonitorTemperature>,
    processes: Vec<Seen>,
    owners: HashMap<i32, u32>,
    user: u32,
    shell: i32,
}

struct Seen {
    pid: i32,
    parent: i32,
    started: u64,
    name: String,
    ticks: u64,
    memory: u64,
}

/// Reads /proc and /sys. Each part is marked, so a login script's own words are left out.
/// Processes, owners and temperatures come after the others, as the lines of several programs.
const SAMPLE: &str = r##"export LC_ALL=C
exec 2>/dev/null
s() { echo "@rh $1"; }
[ -r /proc/stat ] || { s other; uname -s; echo "@rh end"; exit 0; }
s shell; echo $$
s me; id -u
s uptime; cat /proc/uptime /proc/loadavg /proc/sys/kernel/random/boot_id
s cpu; grep '^cpu' /proc/stat
s disk; cat /proc/diskstats
s blocks; ls -d /sys/block/*/device
s network; cat /proc/net/dev
s cards; ls -d /sys/class/net/*/device
s memory; grep -E '^(MemTotal|MemFree|MemAvailable|SwapTotal|SwapFree):' /proc/meminfo
s page; getconf PAGESIZE
s space; df -Pkl || df -Pk
s heat
for h in /sys/class/hwmon/hwmon*; do
  read -r n < "$h/name" || continue
  read -r t < "$h/temp1_input" || continue
  m=-; c=-
  read -r m < "$h/temp1_max" || m=-
  read -r c < "$h/temp1_crit" || c=-
  echo "t $t $m $c $n"
done
for z in /sys/class/thermal/thermal_zone*; do
  read -r t < "$z/temp" || continue
  read -r n < "$z/type" || n=zone
  echo "z $t - - $n"
done
s owners
ls -ldn /proc/[0-9]*
s procs
for d in /proc/[0-9]*; do
  read -r line < "$d/stat" || continue
  r=${line##*) }
  set -- $r
  n=${line#*\(}; n=${n%%) *}
  echo "${d#/proc/} $2 ${12} ${13} ${20} ${22} $n"
done
s end
"##;

const START: &str = "exec 2>/dev/null\nexport LC_ALL=C.UTF-8 SYSTEMD_COLORS=0\n[ -n \"$XDG_RUNTIME_DIR\" ] || export XDG_RUNTIME_DIR=/run/user/$(id -u)\n";

/// The properties of a service that the details show.
const DETAILS: &str = "Description,ActiveState,SubState,UnitFileState,MainPID,MemoryCurrent,NRestarts,StateChangeTimestamp,Result,FragmentPath";

/// Ends the process if it is still the one that was shown: the start time must match, it must belong to
/// this user, and it may not be a part of the connection. Answers with one word.
const END: &str = r##"p=@P@; t=@T@; k=@K@
exec 2>/dev/null
say() { echo "@rh $1"; exit 0; }
q=$$; while [ "$q" -gt 1 ]; do [ "$q" = "$p" ] && say own; r=$(sed 's/^.*) //' /proc/$q/stat); set -- $r; q=${2:-0}; done
set -- $(sed 's/^.*) //' /proc/$p/stat 2>/dev/null); [ "${20}" = "$t" ] || say gone
set -- $(ls -ldn /proc/$p 2>/dev/null); [ "$3" = "$(id -u)" ] || say other
kill -s $k $p 2>/dev/null && say ended
say refused
"##;

/// Looks at the services of the system and of the user. Nothing where no systemd answers.
fn list_script(all: bool) -> String {
    let which = if all { "--all" } else { "--state=failed" };
    let ask = |scope: &str| {
        format!("echo '@rh {scope}'; systemctl --{scope} list-units --type=service {which} --plain --no-legend --no-pager --full && echo '@rh ok'\n")
    };
    format!("{START}echo \"@rh uid $(id -u)\"\n{}{}echo '@rh end'\n", ask("system"), ask("user"))
}

/// The status, the journal and the details of a service. The journal's newest lines are kept.
fn report_script(name: &str, user: bool) -> String {
    let scope = if user { "--user" } else { "--system" };
    format!(
        "{START}echo '@rh details'\nsystemctl {scope} show --no-pager --property={DETAILS} -- \"{name}\" | head -n 20\n\
         echo '@rh log'\njournalctl {scope} --unit=\"{name}\" -n {LOG_LINES} --no-pager -q --output=short-iso | cut -b 1-{LOG_LINE}\n\
         echo '@rh hint'\njournalctl {scope} -n 0 --no-pager 2>&1 | head -n 5\necho '@rh end'\n"
    )
}

/// Starts, restarts or stops a service. The system's need sudo without a password, or they say so.
fn act_script(name: &str, user: bool, verb: MonitorVerb) -> String {
    let (scope, sudo) = if user { ("--user", "") } else { ("--system", "sudo -n ") };
    let verb = match verb {
        MonitorVerb::Start => "start",
        MonitorVerb::Restart => "restart",
        MonitorVerb::Stop => "stop",
    };
    format!(
        "{START}p=; [ \"$(id -u)\" = 0 ] || p=\"{sudo}\"; o=$($p systemctl {scope} --no-ask-password {verb} -- \"{name}\" 2>&1); s=$?\n\
         echo \"$o\" | head -n 20; echo \"@rh status $s\"\n"
    )
}

/// Only a name systemd could have given goes into a command. Its characters need no quoting but
/// a backslash, which stays one inside double quotes.
fn is_service(name: &str) -> bool {
    name.len() <= 256
        && name.ends_with(".service")
        && !name.starts_with('-')
        && name.chars().all(|char| char.is_ascii_alphanumeric() || ":_.\\@-".contains(char))
}

fn service_state(active: &str, sub: &str) -> MonitorServiceState {
    match (active, sub) {
        ("failed", _) => MonitorServiceState::Failed,
        ("activating", _) => MonitorServiceState::Starting,
        ("active", "exited") => MonitorServiceState::Finished,
        ("active" | "reloading", _) => MonitorServiceState::Running,
        _ => MonitorServiceState::Stopped,
    }
}

/// Splits an answer into its marked parts. Lines before the first mark are a login script's own.
fn sections(text: &str) -> HashMap<&str, Vec<&str>> {
    let mut parts: HashMap<&str, Vec<&str>> = HashMap::new();
    let mut current: Option<&str> = None;
    for line in text.lines() {
        if let Some(name) = line.strip_prefix(MARK) {
            current = Some(name);
            parts.entry(name).or_default();
        } else if let Some(lines) = current.and_then(|name| parts.get_mut(name)) {
            lines.push(line);
        }
    }
    parts
}

/// Busy and all ticks of a line of /proc/stat. Idle and its I/O wait are not busy; guests are within user.
fn cpu_times(line: &str) -> Option<(u64, u64)> {
    let fields: Vec<u64> = line.split_whitespace().skip(1).take(8).map(|word| word.parse().unwrap_or(0)).collect();
    if fields.len() < 4 {
        return None;
    }
    let all = fields.iter().fold(0u64, |sum, &ticks| sum.saturating_add(ticks));
    let idle = fields[3].saturating_add(fields.get(4).copied().unwrap_or(0));
    Some((all.saturating_sub(idle), all))
}

/// The processor as a whole, and each of its cores.
fn cpu(lines: &[&str]) -> (u64, u64, Vec<MonitorCoreTicks>) {
    let (busy, ticks) = lines.iter().find(|line| line.split_whitespace().next() == Some("cpu")).and_then(|line| cpu_times(line)).unwrap_or_default();
    let cores = lines
        .iter()
        .filter_map(|line| {
            let (label, _) = line.split_once(' ')?;
            let number: u32 = label.strip_prefix("cpu")?.parse().ok()?;
            let (busy, ticks) = cpu_times(line)?;
            Some(MonitorCoreTicks { number, busy, ticks })
        })
        .take(MOST_CORES)
        .collect();
    (busy, ticks, cores)
}

/// Used is what isn't available to a new program, as `free` counts it. Then what is free, and the swap.
fn memory(lines: &[&str]) -> (MonitorSpace, u64, MonitorSpace) {
    let field = |name: &str| -> u64 {
        lines
            .iter()
            .find_map(|line| {
                let (key, rest) = line.split_once(':')?;
                if key.trim() == name { rest.split_whitespace().next()?.parse::<u64>().ok() } else { None }
            })
            .unwrap_or(0)
            .saturating_mul(1024)
    };
    let (total, available) = (field("MemTotal"), field("MemAvailable"));
    let (swap_total, swap_free) = (field("SwapTotal"), field("SwapFree"));
    (
        MonitorSpace { used: total.saturating_sub(available), total },
        field("MemFree").min(available),
        MonitorSpace { used: swap_total.saturating_sub(swap_free), total: swap_total },
    )
}

/// Only the drives that are real hardware, from /sys/block. Partitions would count the same bytes again.
fn drives(lines: &[&str], real: &HashSet<String>) -> Vec<MonitorDriveCount> {
    lines
        .iter()
        .filter_map(|line| {
            let words: Vec<&str> = line.split_whitespace().collect();
            if words.len() <= 12 || !real.contains(words[2]) {
                return None;
            }
            let number = |index: usize| words[index].parse::<u64>().unwrap_or(0);
            Some(MonitorDriveCount {
                name: words[2].to_owned(),
                read: number(5).saturating_mul(SECTOR),
                written: number(9).saturating_mul(SECTOR),
                busy: number(12),
            })
        })
        .collect()
}

/// The cards that are real hardware. Where none is, as in a container, every card but the loopback counts.
fn cards(lines: &[&str], real: &HashSet<String>) -> Vec<MonitorCardCount> {
    let filter = !real.is_empty();
    lines
        .iter()
        .filter_map(|line| {
            let (name, rest) = line.split_once(':')?;
            let name = name.trim();
            let wanted = if filter { real.contains(name) } else { name != "lo" };
            if !wanted {
                return None;
            }
            let fields: Vec<u64> = rest.split_whitespace().map(|word| word.parse().unwrap_or(0)).collect();
            (fields.len() > 8).then(|| MonitorCardCount { name: name.to_owned(), received: fields[0], sent: fields[8] })
        })
        .collect()
}

/// The mounted real disks, each device once. Mount points come as `df` writes them.
fn disks(lines: &[&str]) -> Vec<MonitorDisk> {
    let mut devices: HashSet<&str> = HashSet::new();
    lines
        .iter()
        .filter_map(|line| {
            let words: Vec<&str> = line.split_whitespace().collect();
            if words.len() < 6 || !words[0].starts_with("/dev/") || words[0].starts_with("/dev/loop") {
                return None;
            }
            let mount = words[5..].join(" ");
            if mount.starts_with("/boot") || !devices.insert(words[0]) {
                return None;
            }
            let number = |index: usize| words[index].parse::<u64>().ok();
            Some(MonitorDisk {
                mount,
                space: MonitorSpace { used: number(2)?.saturating_mul(1024), total: number(1)?.saturating_mul(1024) },
            })
        })
        .collect()
}

/// What people call the thing a chip sits in. Another one keeps its own name.
fn known(chip: &str) -> String {
    match chip {
        "k10temp" | "coretemp" | "zenpower" | "cpu_thermal" | "cpu-thermal" | "x86_pkg_temp" => "Processor".into(),
        "amdgpu" | "nouveau" | "i915" | "xe" | "radeon" => "Graphics".into(),
        "nvme" | "drivetemp" => "Disk".into(),
        "acpitz" => "Board".into(),
        other if other.starts_with("iwlwifi") => "Wi-Fi".into(),
        other => other.chars().filter(|char| !char.is_control()).take(40).collect::<String>().trim().to_owned(),
    }
}

/// Temperatures from the chips, or from the thermal zones where there are no chips. One of each name,
/// the warmest; a processor first.
fn temperatures(lines: &[&str]) -> Vec<MonitorTemperature> {
    let read = |kind: &str| -> Vec<MonitorTemperature> {
        lines
            .iter()
            .filter_map(|line| {
                let mut words = line.strip_prefix(kind)?.strip_prefix(' ')?.splitn(4, ' ');
                let thousandths: i64 = words.next()?.parse().ok()?;
                let (max, critical) = (words.next()?, words.next()?);
                let name = known(words.next()?);
                if name.is_empty() || !(-40_000..=150_000).contains(&thousandths) {
                    return None;
                }
                let celsius = thousandths as f64 / 1000.0;
                // Some sensors give a limit that says nothing.
                let limit = [max, critical]
                    .into_iter()
                    .filter_map(|word| word.parse::<i64>().ok())
                    .map(|value| value as f64 / 1000.0)
                    .find(|&limit| limit > 0.0);
                Some(MonitorTemperature { name, celsius, hot: limit.is_some_and(|limit| celsius >= limit) })
            })
            .collect()
    };
    let mut found = read("t");
    if found.is_empty() {
        found = read("z");
    }
    let mut unique: Vec<MonitorTemperature> = Vec::new();
    for new in found {
        match unique.iter().position(|old| old.name == new.name) {
            Some(index) => {
                if unique[index].celsius < new.celsius {
                    unique[index] = new;
                }
            }
            None => unique.push(new),
        }
    }
    unique.sort_by_key(|temperature| ["Processor", "Graphics"].iter().position(|name| *name == temperature.name).unwrap_or(2));
    unique.truncate(MOST_TEMPERATURES);
    unique
}

/// Lines of /proc/[pid]/stat, trimmed to `pid ppid utime stime start rss name`. Processes without
/// memory are the kernel's own and are left out.
fn processes(lines: &[&str], page: u64) -> Vec<Seen> {
    lines
        .iter()
        .filter_map(|line| {
            let mut words = line.splitn(7, ' ');
            let pid: i32 = words.next()?.parse().ok()?;
            let parent: i32 = words.next()?.parse().ok()?;
            let user: u64 = words.next()?.parse().ok()?;
            let system: u64 = words.next()?.parse().ok()?;
            let started: u64 = words.next()?.parse().ok()?;
            let memory = words.next()?.parse::<u64>().ok()?.saturating_mul(page);
            let name = words.next().unwrap_or_default().to_owned();
            (memory > 0).then(|| Seen { pid, parent, started, name, ticks: user.saturating_add(system), memory })
        })
        .collect()
}

/// Who owns each process, from `ls -ldn /proc/[pid]`: the owner is the third word, the pid the last.
fn owners(lines: &[&str]) -> HashMap<i32, u32> {
    lines
        .iter()
        .filter_map(|line| {
            let words: Vec<&str> = line.split_whitespace().collect();
            let uid: u32 = words.get(2)?.parse().ok()?;
            let pid: i32 = words.last()?.rsplit('/').next()?.parse().ok()?;
            Some((pid, uid))
        })
        .collect()
}

fn parse_reading(output: &[u8]) -> Result<Reading, String> {
    if output.len() > LIMIT {
        return Err("This server’s answer is too long for the monitor.".into());
    }
    let text = String::from_utf8_lossy(output);
    let parts = sections(&text);
    let lines = |name: &str| parts.get(name).cloned().unwrap_or_default();
    let first = |name: &str| lines(name).first().copied().unwrap_or_default();
    if parts.contains_key("other") && !parts.contains_key("uptime") {
        let system: String = first("other").chars().filter(char::is_ascii_alphanumeric).take(20).collect();
        return Err(match system.as_str() {
            "" => NO_ANSWER.into(),
            "Linux" => "The monitor needs /proc, which can’t be read on this server.".into(),
            _ => format!("The monitor needs Linux. This server runs {system}."),
        });
    }
    let uptime_lines = lines("uptime");
    let uptime = uptime_lines
        .first()
        .and_then(|line| line.split(' ').next()?.parse::<f64>().ok())
        .filter(|seconds| seconds.is_finite() && *seconds >= 0.0);
    let mut load: Vec<f64> = uptime_lines
        .get(1)
        .map(|line| line.split_whitespace().take(3).filter_map(|word| word.parse::<f64>().ok().filter(|value| value.is_finite() && *value >= 0.0)).collect())
        .unwrap_or_default();
    if load.len() < 3 {
        load.clear();
    }
    let (busy, ticks, cores) = cpu(&lines("cpu"));
    let Some(uptime) = uptime else { return Err(NO_ANSWER.into()) };
    if ticks == 0 || !parts.contains_key("end") {
        return Err(NO_ANSWER.into());
    }
    let page: u64 = first("page").trim().parse().ok().filter(|size: &u64| *size > 0).unwrap_or(4096);
    let disk_names: HashSet<String> = lines("blocks")
        .iter()
        .filter_map(|line| line.strip_prefix("/sys/block/")?.strip_suffix("/device"))
        .map(str::to_owned)
        .collect();
    let card_names: HashSet<String> = lines("cards")
        .iter()
        .filter_map(|line| line.strip_prefix("/sys/class/net/")?.strip_suffix("/device"))
        .map(str::to_owned)
        .collect();
    let (memory, memory_free, swap) = memory(&lines("memory"));
    let seen = processes(&lines("procs"), page);
    let core_count = cores.len().max(1) as u32;
    let look = MonitorLook {
        uptime,
        boot: uptime_lines.get(2).map(|line| line.trim().to_owned()).unwrap_or_default(),
        busy,
        ticks,
        cores,
        drives: drives(&lines("disk"), &disk_names),
        cards: cards(&lines("network"), &card_names),
        processes: seen.iter().map(|process| MonitorProcessTicks { pid: process.pid, started: process.started, ticks: process.ticks }).collect(),
    };
    Ok(Reading {
        look,
        load,
        cores: core_count,
        memory,
        memory_free,
        swap,
        disks: disks(&lines("space")),
        temperatures: temperatures(&lines("heat")),
        processes: seen,
        owners: owners(&lines("owners")),
        user: first("me").trim().parse().unwrap_or(u32::MAX),
        shell: first("shell").trim().parse().unwrap_or(0),
    })
}

/// The shell that made the reading and every process above it. The connection runs in these.
fn connection(now: &Reading) -> HashSet<i32> {
    let parents: HashMap<i32, i32> = now.processes.iter().map(|process| (process.pid, process.parent)).collect();
    let mut found = HashSet::new();
    let mut pid = now.shell;
    while pid > 0 && found.insert(pid) {
        pid = parents.get(&pid).copied().unwrap_or_default();
    }
    found
}

/// What happened between two looks. A process or a drive that is only in one of them has nothing to compare with.
fn between(before: &MonitorLook, now: &Reading) -> MonitorSample {
    let new = &now.look;
    let seconds = (new.uptime - before.uptime).max(0.01);
    let ticks = new.ticks.saturating_sub(before.ticks);
    let rate = |now: u64, was: u64| now.saturating_sub(was) as f64 / seconds;
    let share = |used: u64, all: u64| (used as f64 / all.max(1) as f64 * 100.0).min(100.0);
    let cpu = share(new.busy.saturating_sub(before.busy), ticks);
    let core_shares = new
        .cores
        .iter()
        .filter_map(|core| {
            let was = before.cores.iter().find(|old| old.number == core.number)?;
            Some(share(core.busy.saturating_sub(was.busy), core.ticks.saturating_sub(was.ticks)))
        })
        .collect();
    let drives: Vec<MonitorDriveRate> = new
        .drives
        .iter()
        .filter_map(|drive| {
            let was = before.drives.iter().find(|old| old.name == drive.name)?;
            Some(MonitorDriveRate {
                name: drive.name.clone(),
                read: rate(drive.read, was.read),
                written: rate(drive.written, was.written),
                // Milliseconds of each second, as a percent.
                busy: (rate(drive.busy, was.busy) / 10.0).min(100.0),
            })
        })
        .collect();
    let cards: Vec<MonitorCardRate> = new
        .cards
        .iter()
        .filter_map(|card| {
            let was = before.cards.iter().find(|old| old.name == card.name)?;
            Some(MonitorCardRate { name: card.name.clone(), received: rate(card.received, was.received), sent: rate(card.sent, was.sent) })
        })
        .collect();
    let old: HashMap<(i32, u64), u64> = before.processes.iter().map(|process| ((process.pid, process.started), process.ticks)).collect();
    let connection = connection(now);
    let processes = now
        .processes
        .iter()
        // The sample's own shell and the commands it ran are gone by the time it is shown.
        .filter(|process| process.pid != now.shell && process.parent != now.shell)
        .map(|process| {
            let used = process.ticks.saturating_sub(old.get(&(process.pid, process.started)).copied().unwrap_or(0));
            MonitorProcess {
                pid: process.pid,
                parent: process.parent,
                started: process.started,
                name: process.name.clone(),
                cpu: share(used, ticks),
                memory: process.memory,
                can_end: process.pid > 1 && now.owners.get(&process.pid) == Some(&now.user) && !connection.contains(&process.pid),
            }
        })
        .collect();
    MonitorSample {
        cpu,
        core_shares,
        cores: now.cores,
        load: now.load.clone(),
        uptime: Some(new.uptime),
        memory: now.memory,
        memory_free: now.memory_free,
        swap: now.swap,
        disks: now.disks.clone(),
        disk_read: drives.iter().map(|drive| drive.read).sum(),
        disk_written: drives.iter().map(|drive| drive.written).sum(),
        received: cards.iter().map(|card| card.received).sum(),
        sent: cards.iter().map(|card| card.sent).sum(),
        drives,
        cards,
        temperatures: now.temperatures.clone(),
        processes,
        look: new.clone(),
    }
}

fn parse_services(output: &[u8]) -> Result<Option<MonitorServices>, String> {
    let text = String::from_utf8_lossy(output);
    let (mut root, mut user, mut answered, mut ended) = (false, false, false, false);
    let mut found = Vec::new();
    for line in text.lines() {
        match line {
            "@rh uid 0" => root = true,
            "@rh system" => user = false,
            "@rh user" => user = true,
            "@rh ok" => answered = true,
            "@rh end" => ended = true,
            _ if line.starts_with(MARK) => {}
            _ => found.extend(service_line(line, user)),
        }
    }
    if !ended {
        return Err("The monitor couldn’t read the services.".into());
    }
    Ok(answered.then_some(MonitorServices { root, services: found }))
}

/// A line of `systemctl list-units --plain`: the name, its load, active and sub state, then the description.
fn service_line(line: &str, user: bool) -> Option<MonitorService> {
    let mut words = line.trim_start_matches(|char: char| char == '●' || char == ' ').split_whitespace();
    let name = words.next()?;
    let (load, active, sub) = (words.next()?, words.next()?, words.next()?);
    if !is_service(name) || load == "not-found" {
        return None;
    }
    Some(MonitorService { name: name.to_owned(), user, state: service_state(active, sub), description: words.collect::<Vec<_>>().join(" ") })
}

/// Hides control characters, such as the colours a journal may hold.
fn printable(line: &str) -> String {
    line.chars().filter(|char| !char.is_control()).collect()
}

fn parse_report(output: &[u8]) -> Result<MonitorServiceReport, String> {
    let text = String::from_utf8_lossy(output);
    let mut part = "";
    let mut ended = false;
    let mut details = Vec::new();
    let mut log = Vec::new();
    let mut denied = false;
    for line in text.lines() {
        if let Some(next) = line.strip_prefix(MARK) {
            if next == "end" {
                ended = true;
                break;
            }
            part = next;
            continue;
        }
        match part {
            "details" => {
                if let Some((name, value)) = line.split_once('=') {
                    details.push(MonitorDetail { name: name.to_owned(), value: value.to_owned() });
                }
            }
            "log" => log.push(printable(line)),
            "hint" => denied |= line.contains("insufficient permissions") || line.contains("not seeing messages"),
            _ => {}
        }
    }
    if !ended {
        return Err("The monitor couldn’t read this service.".into());
    }
    let said = |name: &str| details.iter().find(|detail| detail.name == name).map(|detail| detail.value.clone());
    let state = said("ActiveState").map(|active| service_state(&active, &said("SubState").unwrap_or_default()));
    Ok(MonitorServiceReport { state, details, log, denied })
}

fn parse_act(output: &[u8]) -> Result<MonitorActed, String> {
    let text = String::from_utf8_lossy(output);
    let lines: Vec<&str> = text.lines().collect();
    let Some(code) = lines.iter().rev().find_map(|line| line.strip_prefix("@rh status ")).and_then(|code| code.trim().parse::<i32>().ok()) else {
        return Err(ACT_UNKNOWN.into());
    };
    if code == 0 {
        return Ok(MonitorActed::Done);
    }
    let said = lines.iter().filter(|line| !line.starts_with(MARK)).copied().collect::<Vec<_>>().join("\n").trim().to_owned();
    if said.contains("password is required") || said.contains("terminal is required") {
        return Ok(MonitorActed::NeedsSudo);
    }
    Ok(MonitorActed::Failed { said })
}

/// What the end script said, as an error when the process wasn't ended.
fn end_answer(output: &[u8]) -> Result<(), String> {
    let text = String::from_utf8_lossy(output);
    match text.lines().rev().find_map(|line| line.strip_prefix(MARK)) {
        Some("ended") => Ok(()),
        Some("gone") => Err(GONE.into()),
        Some("other") => Err("It belongs to another user, so it can’t be ended from here.".into()),
        Some("own") => Err("The connection to this server runs in it.".into()),
        _ => Err("It couldn’t be ended.".into()),
    }
}

fn end_script(pid: i32, started: u64, force: bool) -> String {
    let signal = if force { "KILL" } else { "TERM" };
    format!("{START}{}", END.replace("@P@", &pid.to_string()).replace("@T@", &started.to_string()).replace("@K@", signal))
}

impl Connection {
    /// Runs a script on the server and returns what it printed.
    fn monitor_script(&self, script: String) -> Result<Vec<u8>, CoreError> {
        Ok(self.run("sh -s".into(), Some(script.into_bytes()))?.stdout)
    }
}

#[uniffi::export]
impl Connection {
    /// A sample of the server. Rates are worked out from `before`, the look of the sample before, when it
    /// is recent enough; otherwise the server is looked at twice, half a second apart.
    pub fn system_sample(&self, before: Option<MonitorLook>) -> Result<MonitorSample, CoreError> {
        let read = || self.monitor_script(SAMPLE.to_owned()).and_then(|output| parse_reading(&output).map_err(CoreError::Failed));
        let mut now = read()?;
        let before = match before {
            Some(look) if look.boot == now.look.boot && (SHORTEST..=LONGEST).contains(&(now.look.uptime - look.uptime)) => look,
            _ => {
                let first = now.look.clone();
                std::thread::sleep(FIRST_GAP);
                now = read()?;
                first
            }
        };
        Ok(between(&before, &now))
    }

    /// The systemd services, failed ones only unless `all`. None where the server has no systemd.
    pub fn system_services(&self, all: bool) -> Result<Option<MonitorServices>, CoreError> {
        let output = self.monitor_script(list_script(all))?;
        parse_services(&output).map_err(CoreError::Failed)
    }

    /// What systemd says about a service, and the newest lines of its journal.
    pub fn service_report(&self, name: String, user: bool) -> Result<MonitorServiceReport, CoreError> {
        if !is_service(&name) {
            return Err(CoreError::Failed(NOT_A_SERVICE.into()));
        }
        let output = self.monitor_script(report_script(&name, user))?;
        parse_report(&output).map_err(CoreError::Failed)
    }

    /// Starts, restarts or stops a service.
    pub fn service_act(&self, name: String, user: bool, verb: MonitorVerb) -> Result<MonitorActed, CoreError> {
        if !is_service(&name) {
            return Err(CoreError::Failed(NOT_A_SERVICE.into()));
        }
        let output = self.monitor_script(act_script(&name, user, verb))?;
        parse_act(&output).map_err(CoreError::Failed)
    }

    /// Ends a process with TERM, or with KILL when `force`. It is ended only if it still has the start
    /// time that was shown, so a pid that has been given to another process is never signalled.
    pub fn end_process(&self, pid: i32, started: u64, force: bool) -> Result<(), CoreError> {
        if pid <= 1 {
            return Err(CoreError::Failed(GONE.into()));
        }
        let output = self.monitor_script(end_script(pid, started, force))?;
        end_answer(&output).map_err(CoreError::Failed)
    }
}

#[cfg(test)]
mod tests {
    use std::io::Write;
    use std::process::{Command, Stdio};

    use super::*;

    /// Runs a script with the local shell, as the server's shell would.
    fn local(script: &str) -> Vec<u8> {
        let mut child = Command::new("sh").arg("-s").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        child.stdin.take().unwrap().write_all(script.as_bytes()).unwrap();
        child.wait_with_output().unwrap().stdout
    }

    const BEFORE: &str = "Welcome, made-up banner\n\
        @rh shell\n50\n@rh me\n1000\n@rh uptime\n100.00 5.0\n0.50 0.40 0.30 1/90 77\nboot-a\n\
        @rh cpu\ncpu  10 0 10 80 0 0 0 0 0 0\ncpu0 5 0 5 40 0 0 0 0 0\ncpu1 5 0 5 40 0 0 0 0 0\n\
        @rh disk\n 8 0 sda 1 0 10 0 1 0 20 0 0 0 0\n 8 1 sda1 1 0 10 0 1 0 20 0 0 0 0\n\
        @rh blocks\n/sys/block/sda/device\n\
        @rh network\n    lo: 7 0 0 0 0 0 0 0 7 0\n  eth0: 100 0 0 0 0 0 0 0 200 0\n\
        @rh cards\n/sys/class/net/eth0/device\n\
        @rh memory\nMemTotal: 100 kB\nMemFree: 5 kB\nMemAvailable: 60 kB\nSwapTotal: 8 kB\nSwapFree: 6 kB\n\
        @rh page\n4096\n\
        @rh space\nFilesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000 400 600 40% /\n\
        /dev/sda1 1000 400 600 40% /var\n/dev/sdb1 10 5 5 50% /media/my stick\nproc 1 1 1 1% /proc\n\
        @rh heat\nt 45000 90000 100000 k10temp\nt 50000 - - k10temp\nz 30000 - - acpitz\n\
        @rh owners\ndr-xr-xr-x 9 0 0 0 Dec 27 09:00 1\ndr-xr-xr-x 9 1000 1000 0 Dec 27 09:00 40\n\
        dr-xr-xr-x 9 1000 1000 0 Dec 27 09:00 50\ndr-xr-xr-x 9 1000 1000 0 Dec 27 09:00 51\ndr-xr-xr-x 9 1000 1000 0 Dec 27 09:00 60\n\
        @rh procs\n1 0 5 5 1 10 init\n2 0 0 0 1 0 kthreadd\n40 1 1 1 7 10 sshd-session\n\
        50 40 0 0 90 1 sh\n51 50 0 0 90 1 cat\n60 1 10 10 555 3 a-long-name\n@rh end\n";

    fn after() -> String {
        BEFORE
            .replace("100.00 5.0", "102.00 5.0")
            .replace("cpu  10 0 10 80", "cpu  40 0 20 140")
            .replace("cpu0 5 0 5 40", "cpu0 15 0 5 70")
            .replace("sda 1 0 10 0 1 0 20 0 0 0 0", "sda 1 0 14 0 1 0 28 0 0 700 0")
            .replace("eth0: 100 0 0 0 0 0 0 0 200", "eth0: 300 0 0 0 0 0 0 0 600")
    }

    #[test]
    fn reads_a_made_up_look_and_works_out_the_rates_from_the_one_before() {
        let before = parse_reading(BEFORE.as_bytes()).unwrap();
        let now = parse_reading(after().as_bytes()).unwrap();
        let sample = between(&before.look, &now);
        assert_eq!(sample.cpu, 40.0);
        assert_eq!(sample.core_shares, [25.0, 0.0]);
        assert_eq!(sample.cores, 2);
        assert_eq!(sample.load, [0.5, 0.4, 0.3]);
        assert_eq!(sample.memory, MonitorSpace { used: 40 * 1024, total: 100 * 1024 });
        assert_eq!(sample.memory_free, 5 * 1024);
        assert_eq!(sample.swap, MonitorSpace { used: 2 * 1024, total: 8 * 1024 });
        assert_eq!(sample.disks.iter().map(|disk| disk.mount.as_str()).collect::<Vec<_>>(), ["/", "/media/my stick"]);
        assert_eq!(sample.drives, [MonitorDriveRate { name: "sda".into(), read: 1024.0, written: 2048.0, busy: 35.0 }]);
        assert_eq!((sample.received, sample.sent), (100.0, 200.0));
        assert_eq!(sample.temperatures, [MonitorTemperature { name: "Processor".into(), celsius: 50.0, hot: false }]);
    }

    #[test]
    fn leaves_out_the_shell_its_children_and_kernel_threads_and_never_offers_the_connection() {
        let now = parse_reading(BEFORE.as_bytes()).unwrap();
        let sample = between(&now.look, &now);
        let shown: Vec<(i32, bool)> = sample.processes.iter().map(|process| (process.pid, process.can_end)).collect();
        // 1 is init and 40 is the connection's own daemon; 60 is the user's and may be ended.
        assert_eq!(shown, [(1, false), (40, false), (60, true)]);
        assert!(sample.processes.iter().all(|process| process.memory > 0));
    }

    #[test]
    fn a_login_banner_and_a_missing_end_are_not_an_answer() {
        assert!(parse_reading(b"@rh other\nFreeBSD\n@rh end\n").err().unwrap().contains("runs FreeBSD"));
        assert!(parse_reading(BEFORE.replace("@rh end", "").as_bytes()).is_err());
        assert!(parse_reading(b"").is_err());
    }

    #[test]
    fn a_real_look_of_this_machine_parses() {
        let first = parse_reading(&local(SAMPLE)).unwrap();
        assert!(first.look.ticks > 0 && first.cores >= 1);
        assert!(first.processes.iter().any(|process| process.pid == std::process::id() as i32));
        std::thread::sleep(Duration::from_millis(300));
        let second = parse_reading(&local(SAMPLE)).unwrap();
        let sample = between(&first.look, &second);
        assert!((0.0..=100.0).contains(&sample.cpu));
        assert!(sample.memory.used <= sample.memory.total);
    }

    fn start_time(pid: i32) -> u64 {
        let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).unwrap();
        stat.rsplit(") ").next().unwrap().split(' ').nth(19).unwrap().parse().unwrap()
    }

    #[test]
    fn ends_only_the_process_that_was_shown() {
        let mut child = Command::new("sleep").arg("60").spawn().unwrap();
        let pid = child.id() as i32;
        let started = start_time(pid);
        let wrong = local(&end_script(pid, started + 1, false));
        assert_eq!(end_answer(&wrong), Err(GONE.into()));
        assert!(child.try_wait().unwrap().is_none());
        let right = local(&end_script(pid, started, false));
        assert_eq!(end_answer(&right), Ok(()));
        assert!(!child.wait().unwrap().success());
        let own = local(&end_script(std::process::id() as i32, start_time(std::process::id() as i32), true));
        assert!(end_answer(&own).is_err());
    }

    #[test]
    fn only_a_name_systemd_could_give_goes_into_a_command() {
        for name in ["web.service", r"fsck@dev-disk-by\x2duuid.service", "user@1000.service"] {
            assert!(is_service(name), "{name}");
        }
        for name in ["web", "-web.service", "a b.service", "a;reboot.service", "$(x).service", "a\".service", "a'.service", "a\n.service"] {
            assert!(!is_service(name), "{name}");
        }
    }

    #[test]
    fn lists_services_and_leaves_out_what_makes_no_sense() {
        let answer = "@rh uid 0\n@rh system\n● web.service loaded failed failed The web server\n\
            once.service loaded active exited Ran once\ngone.service not-found inactive dead gone\nrubbish\n@rh ok\n\
            @rh user\nsync.service loaded activating start Sync of مرحبا\n@rh end\n";
        let list = parse_services(answer.as_bytes()).unwrap().unwrap();
        assert!(list.root);
        let shown: Vec<_> = list.services.iter().map(|service| (service.name.as_str(), service.user, service.state, service.description.as_str())).collect();
        assert_eq!(
            shown,
            [
                ("web.service", false, MonitorServiceState::Failed, "The web server"),
                ("once.service", false, MonitorServiceState::Finished, "Ran once"),
                ("sync.service", true, MonitorServiceState::Starting, "Sync of مرحبا"),
            ]
        );
        assert_eq!(parse_services(b"@rh system\n").unwrap_err(), "The monitor couldn’t read the services.");
        assert_eq!(parse_services(b"@rh system\n@rh end\n").unwrap(), None);
    }

    #[test]
    fn reads_a_report_and_says_when_the_journal_may_not_be_read() {
        let answer = "@rh details\nDescription=The web\nActiveState=active\nSubState=running\n\
            @rh log\n2026-01-01T00:00:00+0000 h web[7]: started\n\u{1b}[31mred\n\
            @rh hint\nHint: You are currently not seeing messages from other users.\n@rh end\n";
        let report = parse_report(answer.as_bytes()).unwrap();
        assert_eq!(report.state, Some(MonitorServiceState::Running));
        assert_eq!(report.details[0], MonitorDetail { name: "Description".into(), value: "The web".into() });
        assert_eq!(report.log, ["2026-01-01T00:00:00+0000 h web[7]: started", "[31mred"]);
        assert!(report.denied);
        assert!(parse_report(b"@rh details\n").is_err());
    }

    #[test]
    fn reads_what_an_action_said() {
        assert_eq!(parse_act(b"\n@rh status 0\n").unwrap(), MonitorActed::Done);
        assert_eq!(parse_act(b"sudo: a password is required\n@rh status 1\n").unwrap(), MonitorActed::NeedsSudo);
        assert_eq!(parse_act(b"Job failed.\n@rh status 1\n").unwrap(), MonitorActed::Failed { said: "Job failed.".into() });
        assert_eq!(parse_act(b"").unwrap_err(), ACT_UNKNOWN);
    }

    #[test]
    fn a_service_script_quotes_only_a_checked_name() {
        assert!(!is_service("a\"b.service"));
        let script = act_script("web.service", false, MonitorVerb::Restart);
        assert!(script.contains("p=\"sudo -n \""));
        assert!(script.contains("systemctl --system --no-ask-password restart -- \"web.service\""));
        assert!(report_script("web.service", true).contains("--unit=\"web.service\""));
    }

    #[test]
    fn temperatures_pick_the_warmest_and_name_the_chips() {
        let lines = ["t 40000 - - nvme", "t 55000 - - nvme", "t 30000 - - iwlwifi_1", "t 70000 60000 - x86_pkg_temp", "t 9999999 - - junk"];
        let found = temperatures(&lines);
        let shown: Vec<_> = found.iter().map(|t| (t.name.as_str(), t.celsius, t.hot)).collect();
        assert_eq!(shown, [("Processor", 70.0, true), ("Disk", 55.0, false), ("Wi-Fi", 30.0, false)]);
    }
}
