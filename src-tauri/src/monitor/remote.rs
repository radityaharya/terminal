//! What a Linux server is doing, in the same form as this computer's sample. The caller brings
//! the way to run a command there. Nothing is installed or written on the server, and its
//! answers are not trusted: they are limited in size, and a line that makes no sense is left out.

use std::collections::{HashMap, HashSet};
use std::thread::sleep;
use std::time::{Duration, Instant};

use super::{Between, Counters, Disk, LONGEST, Process, SHORTEST, Seen, Space, SystemSample, core_ticks, cpu_ticks, full_name, load, memory, numbers, parse_process, uptime};

/// The most a command's output may hold. Whoever runs one should stop reading there.
pub const LIMIT: usize = 4 << 20;

const MARK: &str = "@rh ";
const NO_ANSWER: &str = "The monitor couldn’t read this server.";

/// Disk space, the user and the page size hardly change, and cost the server a program each.
const SLOW: Duration = Duration::from_secs(30);
/// The kernel cuts names at this many bytes.
const SHORT: usize = 15;
/// More names than this wait for the next reading, as a command can't be endlessly long.
const MOST_NAMES: usize = 1000;

/// Leaves of each line of /proc/*/stat only what is used: the pid, the name in brackets, the parent, both
/// times, the start and the memory. Processes without memory are the kernel's own. A name may hold brackets
/// and line breaks, so the fields count from the last bracket, and what follows a broken line is its other half.
const TRIM: &str = concat!(
    r#"awk "{ n = split(\$0, part, /[)]/); k = split(part[n], f, \" \"); "#,
    r#"if (k < 22 || n < 2) broken = 1; else if (broken) broken = 0; "#,
    r#"else if (f[22] > 0 && \$0 ~ /^[0-9]+ [(]/) print substr(\$0, 1, length(\$0) - length(part[n])), f[2], f[12], f[13], f[20], f[22] }""#
);

/// Prints one reading. The login shell that gets it may be fish or csh, so it is one line that
/// hands plain `sh` a text without single quotes, double backslashes or exclamation marks.
/// What processes call themselves comes last: it may hold line breaks, and so could pose as a later part.
/// Only numbers go into the text, so nothing the server said can.
fn command(slow: bool, names: &[i32]) -> String {
    let mut parts = vec![
        "exec sh -c '",
        r#"exec 2>/dev/null; export LC_ALL=C; s() { echo "@rh $1"; }; "#,
        if slow { r#"k=$(uname -s); [ "$k" = Linux ] && [ -r /proc/stat ] || { s other; echo "$k"; exit; }; "# } else { "" },
        "cd /proc; ",
        r#"s uptime; cat uptime loadavg sys/kernel/random/boot_id; "#,
        r#"s cpu; grep "^cpu" stat; "#,
        r#"s disk; cat diskstats; "#,
        r#"s network; cat net/dev; "#,
        r#"s memory; grep -E "^(Mem|Swap)" meminfo; "#,
        r#"s devices; ls -d /sys/block/*/device /sys/class/net/*/device; "#,
        r#"s shell; echo $$; "#,
        r#"s owners; o=$(stat -c "%u %n" [0-9]*); if [ -n "$o" ]; then echo "$o"; else ls -ldn [0-9]*; fi; "#,
    ];
    if slow {
        parts.extend([
            r#"s user; id -u; "#,
            r#"s page; getconf PAGESIZE || sed -n "/^KernelPageSize/{p;q;}" self/smaps; "#,
            // Only real disks are asked for their space, because a lost network one would never answer.
            r#"s space; while read -r d m t r; do "#,
            r#"case "$d" in /dev/loop*) continue;; /dev/*) ;; *) continue;; esac; "#,
            r#"case "$t $m" in squashfs*|*" /boot"*) continue;; esac; "#,
            r#"case " $seen " in *" $d "*) continue;; esac; seen="$seen $d"; "#,
            r#"p=$(printf "%b" "$(printf "%s" "$m" | sed "s/[\]/&0/g")"); "#,
            r#"printf "%s %s\n" "$m" "$(df -Pk "$p" | sed -n 2p)"; done < self/mounts; "#,
        ]);
    }
    parts.extend([r#"if command -v awk >/dev/null; then s trimmed; cat [0-9]*/stat | "#, TRIM, r#"; else s processes; cat [0-9]*/stat; fi; "#]);
    let files: String = names.iter().map(|pid| format!("{pid}/cmdline ")).collect();
    if !names.is_empty() {
        parts.extend([r#"s names; head -n 1 $$/cmdline "#, &files, r#"| tr "\000" "\011" | cut -b 1-300; echo; "#]);
    }
    parts.push("s end'");
    parts.concat()
}

/// What only some readings ask for. The others take it over from the one before.
#[derive(Clone)]
struct Slow {
    at: Instant,
    page: u64,
    user: Option<u32>,
    disks: Vec<Disk>,
}

/// One answer of the server. Each server needs its own.
pub struct Reading {
    counters: Counters,
    /// The server's own clock, in seconds since it started, so a slow connection changes no rate.
    uptime: f64,
    /// Another one after every start of the machine.
    boot: String,
    load: Option<[f64; 3]>,
    cores: usize,
    memory: Space,
    memory_free: u64,
    swap: Space,
    slow: Slow,
    processes: Vec<Seen>,
    /// The cut and the whole name of each process whose command line was asked for.
    names: HashMap<(i32, u64), (String, String)>,
    owners: HashMap<i32, u32>,
    /// The shell that made this reading.
    shell: i32,
}

impl Reading {
    /// The processes whose names may be cut, and that weren't asked about yet.
    fn unnamed(&self) -> Vec<i32> {
        let cut = self.processes.iter().filter(|process| process.name.len() == SHORT);
        let new = cut.filter(|process| self.names.get(&(process.pid, process.started)).is_none_or(|(short, _)| *short != process.name));
        new.map(|process| process.pid).take(MOST_NAMES).collect()
    }
}

/// The parts of an output by name. What a login script prints before the first is left out.
fn parts(text: &str) -> HashMap<&str, Vec<&str>> {
    let mut parts: HashMap<&str, Vec<&str>> = HashMap::new();
    let mut current = None;
    for line in text.lines() {
        match line.strip_prefix(MARK) {
            Some(name) if current != Some("names") || name == "end" => {
                current = (!parts.contains_key(name)).then_some(name);
                parts.entry(name).or_default();
            }
            _ => {
                if let Some(lines) = current.and_then(|name| parts.get_mut(name)) {
                    lines.push(line);
                }
            }
        }
    }
    parts
}

/// The mount point as /proc writes it, then the line of `df` for it.
fn disk(line: &str) -> Option<Disk> {
    let mut words = line.split_whitespace();
    let (mount, _device) = (words.next()?, words.next()?);
    let mut bytes = || words.next()?.parse::<u64>().ok().map(|blocks| blocks.saturating_mul(1024));
    let (total, used) = (bytes()?, bytes()?);
    Some(Disk { mount: mount.replace("\\040", " "), space: Space { used, total } })
}

/// Lines of `head`: the file's name, then the start of its command line.
fn command_lines(lines: &[&str]) -> HashMap<i32, String> {
    let pid = |line: &str| line.strip_prefix("==> ")?.strip_suffix("/cmdline <==")?.parse().ok();
    lines.windows(2).filter_map(|pair| Some((pid(pair[0])?, pair[1].split('\t').next()?.to_owned()))).collect()
}

/// Whole lines of /proc/*/stat, from a server that has no awk to trim them.
fn whole(lines: &[&str], page: u64) -> Vec<Seen> {
    let mut broken = false;
    let mut found = Vec::new();
    for line in lines {
        if line.rsplit_once(')').is_none_or(|(_, rest)| rest.split_whitespace().count() < 22) {
            broken = true;
        } else if !std::mem::take(&mut broken) {
            found.extend(line.split_once(" (").and_then(|(pid, _)| parse_process(pid.parse().ok()?, line, page)));
        }
    }
    found.retain(|process| process.memory > 0);
    found
}

/// A line that `TRIM` has left.
fn trimmed(line: &str, page: u64) -> Option<Seen> {
    let (pid, rest) = line.split_once(" (")?;
    let (name, fields) = rest.rsplit_once(')')?;
    let [parent, user, system, started, memory] = numbers(fields)[..] else { return None };
    Some(Seen {
        pid: pid.parse().ok()?,
        parent: parent.try_into().ok()?,
        started,
        name: name.to_owned(),
        ticks: user.saturating_add(system),
        memory: memory.saturating_mul(page),
    })
}

/// Without `old` everything that is slow was asked for too, and `asked` are the processes whose names were.
fn read(output: &[u8], old: Option<&Reading>, slow: bool, asked: &[i32]) -> Result<Reading, String> {
    if output.len() > LIMIT {
        return Err("This server’s answer is too long for the monitor.".into());
    }
    let text = String::from_utf8_lossy(output);
    let parts = parts(&text);
    let lines = |name: &str| parts.get(name).map(Vec::as_slice).unwrap_or_default();
    let first = |name: &str| lines(name).first().copied().unwrap_or_default();
    if parts.contains_key("other") && !parts.contains_key("uptime") {
        let system: String = first("other").chars().filter(char::is_ascii_alphanumeric).take(20).collect();
        return Err(match system.as_str() {
            "" => NO_ANSWER.into(),
            "Linux" => "The monitor needs /proc, which can’t be read on this server.".into(),
            _ => format!("The monitor needs Linux. This server runs {system}."),
        });
    }
    let (busy, ticks) = cpu_ticks(first("cpu"));
    let (Some(uptime), true, true) = (uptime(first("uptime")), ticks > 0, parts.contains_key("end")) else { return Err(NO_ANSWER.into()) };

    let slow = match old {
        Some(old) if !slow => old.slow.clone(),
        _ => Slow {
            at: Instant::now(),
            // Bytes from getconf, and "KernelPageSize: 4 kB" where there is none.
            page: numbers(first("page")).first().map_or(4096, |&size| if first("page").ends_with("kB") { size.saturating_mul(1024) } else { size }),
            user: first("user").parse().ok(),
            disks: lines("space").iter().filter_map(|line| disk(line)).collect(),
        },
    };
    let devices: HashSet<&str> = lines("devices").iter().filter_map(|line| line.strip_suffix("/device")).collect();
    let is_disk = |name: &str| devices.contains(format!("/sys/block/{name}").as_str());
    let is_card = |name: &str| devices.contains(format!("/sys/class/net/{name}").as_str());
    // In a container no card is a real one, but what it has is its own.
    let no_cards = !devices.iter().any(|device| device.starts_with("/sys/class/net/"));
    let mut processes = whole(lines("processes"), slow.page);
    processes.extend(lines("trimmed").iter().filter_map(|line| trimmed(line, slow.page)));
    let owner = |line: &&str| {
        let words: Vec<&str> = line.split_whitespace().collect();
        let (owner, pid) = if words.len() == 2 { (words[0], words[1]) } else { (*words.get(2)?, *words.last()?) };
        Some((pid.parse().ok()?, owner.parse().ok()?))
    };
    let lines_of = if asked.is_empty() { HashMap::new() } else { command_lines(lines("names")) };
    let name = |process: &Seen| {
        let key = (process.pid, process.started);
        let known = old.and_then(|old| old.names.get(&key)).filter(|(short, _)| *short == process.name).cloned();
        let answer = || {
            let line = lines_of.get(&process.pid).map(String::as_bytes).unwrap_or_default();
            (process.name.clone(), full_name(process.name.clone(), line))
        };
        Some((key, known.or_else(|| asked.contains(&process.pid).then(answer))?))
    };
    let (memory, memory_free, swap) = memory(&lines("memory").join("\n"));
    Ok(Reading {
        counters: Counters {
            at: Instant::now(),
            busy,
            ticks,
            cores: core_ticks(&lines("cpu").join("\n")),
            drives: super::drives(&lines("disk").join("\n"), is_disk),
            cards: super::cards(&lines("network").join("\n"), |name| if no_cards { name != "lo" } else { is_card(name) }),
            processes: processes.iter().map(|process| ((process.pid, process.started), process.ticks)).collect(),
        },
        uptime,
        boot: lines("uptime").get(2).copied().unwrap_or_default().to_owned(),
        load: lines("uptime").get(1).and_then(|line| load(line)),
        cores: lines("cpu").len().saturating_sub(1).max(1),
        memory,
        memory_free,
        swap,
        slow,
        names: processes.iter().filter_map(name).collect(),
        owners: lines("owners").iter().filter_map(owner).collect(),
        shell: first("shell").parse().unwrap_or_default(),
        processes,
    })
}

/// The shell of a reading and all it runs under, which is the connection itself.
fn connection(reading: &Reading) -> HashSet<i32> {
    let parents: HashMap<i32, i32> = reading.processes.iter().map(|process| (process.pid, process.parent)).collect();
    let mut found = HashSet::new();
    let mut pid = reading.shell;
    while pid > 0 && found.insert(pid) {
        pid = parents.get(&pid).copied().unwrap_or_default();
    }
    found
}

fn between(before: &Reading, now: &Reading) -> SystemSample {
    let (old, new) = (&before.counters, &now.counters);
    let ticks = new.ticks.saturating_sub(old.ticks).max(1) as f64;
    let seconds = (now.uptime - before.uptime).max(0.01);
    let share = |used: u64| (used as f64 / ticks * 100.0).min(100.0);
    let Between { cpu, core_shares, drives, cards } = super::between(old, new, seconds);
    let connection = connection(now);
    let processes = now
        .processes
        .iter()
        // The reading's own shell and commands are gone by now.
        .filter(|process| process.pid != now.shell && process.parent != now.shell)
        .map(|process| {
            let &Seen { pid, parent, started, ticks, memory, .. } = process;
            let used = ticks.saturating_sub(old.processes.get(&(pid, started)).copied().unwrap_or(0));
            let can_end = pid > 1 && now.slow.user.is_some() && now.owners.get(&pid).copied() == now.slow.user && !connection.contains(&pid);
            let known = now.names.get(&(pid, started)).filter(|(short, _)| *short == process.name);
            let name = known.map_or(&process.name, |(_, whole)| whole).clone();
            Process { pid, parent, started, name, cpu: share(used), memory, can_end }
        })
        .collect();
    SystemSample {
        cpu,
        core_shares,
        load: now.load,
        uptime: Some(now.uptime),
        cores: now.cores,
        memory: now.memory,
        memory_free: now.memory_free,
        swap: now.swap,
        disks: now.slow.disks.clone(),
        disk_read: drives.iter().map(|drive| drive.read).sum(),
        disk_written: drives.iter().map(|drive| drive.written).sum(),
        received: cards.iter().map(|card| card.received).sum(),
        sent: cards.iter().map(|card| card.sent).sum(),
        drives,
        cards,
        processes,
        away: None,
    }
}

/// A sample since the reading before, which stays in `last` for the next. Blocks, and runs a
/// command twice when there is no recent reading. `run` returns what the command printed.
pub fn sample(last: &mut Option<Reading>, mut run: impl FnMut(&str) -> Result<Vec<u8>, String>) -> Result<SystemSample, String> {
    let (before, away) = match last.take() {
        Some(before) if before.counters.at.elapsed() < LONGEST => (before, None),
        old => {
            let before = read(&run(&command(true, &[]))?, None, true, &[])?;
            let since = old.filter(|old| old.boot == before.boot && before.uptime > old.uptime);
            let away = since.map(|old| super::away(&old.counters, &before.counters, before.uptime - old.uptime));
            (before, away)
        }
    };
    sleep(SHORTEST.saturating_sub(before.counters.at.elapsed()));
    let slow = before.slow.at.elapsed() >= SLOW;
    let names = before.unnamed();
    let now = read(&run(&command(slow, &names))?, Some(&before), slow, &names)?;
    let result = SystemSample { away, ..between(&before, &now) };
    *last = Some(now);
    Ok(result)
}

/// Only numbers and a fixed word go into the text, so nothing the server said can.
fn end_command(pid: i32, started: u64, force: bool) -> String {
    let signal = if force { "KILL" } else { "TERM" };
    [
        "exec sh -c '",
        &format!("p={pid}; t={started}; k={signal}; "),
        r#"exec 2>/dev/null; export LC_ALL=C; say() { echo "@rh $1"; exit; }; "#,
        // The name stands in brackets and may hold anything; only numbers follow the last one.
        r#"fields() { r=$(cat /proc/$1/stat) || r=; r=${r##*") "}; }; "#,
        r#"q=$$; while [ "$q" -gt 1 ]; do [ "$q" = "$p" ] && say own; fields $q; set -- $r; q=${2:-0}; done; "#,
        r#"set -- $(ls -ldn /proc/$p); o=$3; "#,
        r#"fields $p; set -- $r; [ "${20}" = "$t" ] || say gone; "#,
        r#"[ "$o" = "$(id -u)" ] || say other; "#,
        r#"kill -s $k $p && say ended; say refused"#,
        "'",
    ]
    .concat()
}

/// Asks a process on the server to end, or with `force` ends it. The server checks that it is
/// still the same one right before the signal; a shell has no handle that would close the gap.
pub fn end_process(pid: i32, started: u64, force: bool, run: impl FnOnce(&str) -> Result<Vec<u8>, String>) -> Result<(), String> {
    const GONE: &str = "It has already ended.";
    if pid <= 1 {
        return Err(GONE.into());
    }
    let output = run(&end_command(pid, started, force))?;
    let text = String::from_utf8_lossy(&output);
    match text.lines().rev().find_map(|line| line.strip_prefix(MARK)) {
        Some("ended") => Ok(()),
        Some("gone") => Err(GONE.into()),
        Some("other") => Err("It belongs to another user, so it can’t be ended from here.".into()),
        Some("own") => Err("The connection to this server runs in it.".into()),
        _ => Err("It couldn’t be ended.".into()),
    }
}

#[cfg(test)]
mod tests {
    use std::io::Read;
    use std::os::unix::fs::symlink;
    use std::os::unix::process::CommandExt;
    use std::process::{Child, Command, Stdio};

    use super::*;

    const BEFORE: &str = "Welcome!\n@rh uptime\n100.00 5.0\n0.50 0.40 0.30 1/90 77\n@rh cpu\ncpu  10 0 10 80 0 0 0 0 0 0\ncpu0 5 0 5 40\ncpu1 5 0 5 40\n\
        @rh disk\n 8 0 sda 1 0 10 0 1 0 20 0 0 0 0\n 8 1 sda1 1 0 10 0 1 0 20 0 0 0 0\n\
        @rh network\n    lo: 7 0 0 0 0 0 0 0 7 0\n  eth0: 100 0 0 0 0 0 0 0 200 0\n\
        @rh memory\nMemTotal: 100 kB\nMemAvailable: 60 kB\nSwapTotal: 8 kB\nSwapFree: 6 kB\n\
        @rh devices\n/sys/block/sda/device\n/sys/class/net/eth0/device\n@rh shell\n50\n@rh user\n1000\n@rh page\n4096\n\
        @rh owners\ndr-xr-xr-x 9 0 0 0 Dec 27 09:00 1\ndr-xr-xr-x 9 1000 1000 0 Dec 27 09:00 40\ndr-xr-xr-x 9 1000 1000 0 Dec 27 09:00 50\ndr-xr-xr-x 9 1000 1000 0 Dec 27 09:00 60\n\
        @rh space\n/ /dev/sda1 1000 400 600 40% /\n/media/my\\040stick /dev/sdb1 10 5 5 50% /media/my stick\n/gone \n\
        @rh processes\n1 (init) S 0 1 1 0 -1 0 0 0 0 0 5 5 0 0 20 0 1 0 1 1000 10 0\n2 (kthreadd) S 0 0 0 0 -1 0 0 0 0 0 5 5 0 0 20 0 1 0 1 0 0 0\n\
        40 (sshd-session) S 1 1 1 0 -1 0 0 0 0 0 1 1 0 0 20 0 1 0 7 1000 10 0\n50 (sh) S 40 1 1 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 90 1000 1 0\n\
        51 (cat) R 50 1 1 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 90 1000 1 0\n60 (a-name-that-is-) S 1 1 1 0 -1 0 0 0 0 0 10 10 0 0 20 0 1 0 555 1000 3 0\n\
        @rh names\n==> 50/cmdline <==\nsh\t-c\n\n==> 60/cmdline <==\n/opt/a-name-that-is-long\t-x\n@rh cpu\n\n@rh end\n";

    fn after() -> String {
        BEFORE
            .replace("100.00 5.0", "102.00 5.0")
            .replace("cpu  10 0 10 80", "cpu  40 0 20 140")
            .replace("sda 1 0 10 0 1 0 20", "sda 1 0 14 0 1 0 28")
            .replace("eth0: 100 0 0 0 0 0 0 0 200", "eth0: 300 0 0 0 0 0 0 0 600")
            .replace("0 0 0 0 0 10 10 0 0 20 0 1 0 555", "0 0 0 0 0 20 15 0 0 20 0 1 0 555")
    }

    /// A reading of its own, with every part asked for.
    fn first(output: &[u8]) -> Result<Reading, String> {
        read(output, None, true, &[50, 60])
    }

    #[test]
    fn two_readings_make_a_sample() {
        let sample = between(&first(BEFORE.as_bytes()).unwrap(), &first(after().as_bytes()).unwrap());
        assert_eq!((sample.cpu, sample.cores), (40.0, 2));
        assert_eq!((sample.memory, sample.swap), (Space { used: 40 << 10, total: 100 << 10 }, Space { used: 2 << 10, total: 8 << 10 }));
        assert_eq!((sample.load, sample.uptime, sample.core_shares.len()), (Some([0.5, 0.4, 0.3]), Some(102.0), 2));
        assert_eq!((sample.drives.len(), sample.cards.len()), (1, 1));
        assert_eq!((sample.disk_read, sample.disk_written, sample.received, sample.sent), (1024.0, 2048.0, 100.0, 200.0));
        let disks: Vec<_> = sample.disks.iter().map(|disk| (disk.mount.as_str(), disk.space.used, disk.space.total)).collect();
        assert_eq!(disks, [("/", 400 << 10, 1000 << 10), ("/media/my stick", 5 << 10, 10 << 10)]);
        let processes: Vec<_> = sample.processes.iter().map(|process| (process.pid, process.name.as_str(), process.cpu, process.can_end)).collect();
        assert_eq!(processes, [(1, "init", 0.0, false), (40, "sshd-session", 0.0, false), (60, "a-name-that-is-long", 15.0, true)]);
        assert_eq!((sample.processes[2].started, sample.processes[2].memory), (555, 3 * 4096));
    }

    #[test]
    fn a_long_pause_gives_an_average_unless_the_machine_started_again() {
        let look = |old: Option<Reading>, text: String| {
            let mut last = old.map(|mut old| {
                old.counters.at = old.counters.at.checked_sub(LONGEST).unwrap();
                old
            });
            sample(&mut last, |_| Ok(text.clone().into_bytes())).unwrap().away
        };
        let booted = |text: String, boot: &str| text.replace("0.30 1/90 77\n", &format!("0.30 1/90 77\n{boot}\n"));
        let old = || first(booted(BEFORE.into(), "a").as_bytes()).unwrap();
        let later = booted(after().replace("102.00 5.0", "160.00 5.0"), "a");
        let away = look(Some(old()), later.clone()).unwrap();
        assert_eq!((away.seconds, away.cpu, away.network, away.disk), (60.0, 40.0, 10.0, 6144.0 / 60.0));
        assert_eq!(look(Some(old()), later.replace("\na\n", "\nb\n")), None);
        assert_eq!(look(Some(old()), booted(BEFORE.replace("100.00 5.0", "3.00 5.0"), "a")), None);
        assert_eq!(look(None, later), None);
    }

    #[test]
    fn a_container_counts_the_card_it_has() {
        let reading = first(BEFORE.replace("/sys/class/net/eth0/device\n", "").as_bytes()).unwrap();
        assert_eq!(reading.counters.cards, [super::super::Card { name: "eth0".into(), received: 100, sent: 200 }]);
    }

    #[test]
    fn reads_the_page_size_without_getconf() {
        let reading = first(BEFORE.replace("@rh page\n4096", "@rh page\nKernelPageSize:       16 kB").as_bytes()).unwrap();
        assert_eq!(reading.processes[0].memory, 10 * 16384);
    }

    #[test]
    fn a_process_cannot_pose_as_another_part() {
        let posing = BEFORE.replace("50 (sh)", "49 (x\n@rh space\n/ /dev/x 1 1 1\n@rh other\nDarwin) S 1\n@rh processes\n50 (sh)");
        let reading = first(posing.as_bytes()).unwrap();
        assert_eq!(reading.slow.disks.len(), 2);
    }

    #[test]
    fn says_what_is_missing() {
        let error = |text: &str| first(text.as_bytes()).err().unwrap();
        assert_eq!(error("@rh other\nDarwin\n"), "The monitor needs Linux. This server runs Darwin.");
        assert_eq!(error("hello\n@rh other\nLinux\n"), "The monitor needs /proc, which can’t be read on this server.");
        for text in ["", "sh: not found", "@rh other\n", &BEFORE.replace("@rh end", ""), &BEFORE.replace("100.00", "NaN")] {
            assert_eq!(error(text), NO_ANSWER);
        }
        assert!(first(&vec![b'x'; LIMIT + 1]).err().unwrap().contains("too long"));
    }

    #[test]
    fn odd_answers_never_panic() {
        let whole = first(BEFORE.as_bytes()).unwrap();
        let mut odd = vec![BEFORE.replace("(a-name-that-is-)", ")x("), BEFORE.replace("50 (sh) S 40", "50 (sh) S 50")];
        for number in ["18446744073709551615", "-1", "99999999999999999999999", "é", ""] {
            odd.extend(["10", "100", "4096", "1000", "555", "80", "60"].map(|old| BEFORE.replace(old, number)));
        }
        let lines: Vec<&str> = BEFORE.lines().collect();
        odd.extend((0..lines.len()).map(|gone| [&lines[..gone], &lines[gone + 1..]].concat().join("\n")));
        odd.extend(BEFORE.char_indices().map(|(end, _)| format!("{}\n@rh end\n", &BEFORE[..end])));
        for text in odd {
            if let Ok(reading) = first(text.as_bytes()) {
                for sample in [between(&whole, &reading), between(&reading, &whole), between(&reading, &reading)] {
                    assert!((0.0..=100.0).contains(&sample.cpu) && sample.received.is_finite());
                }
            }
        }
        assert!(first(&[0xff; 100]).is_err());
    }

    #[test]
    fn commands_pass_through_any_login_shell() {
        for command in [command(true, &[1, i32::MAX]), command(false, &[]), end_command(i32::MAX, u64::MAX, true)] {
            let inner = command.strip_prefix("exec sh -c '").unwrap().strip_suffix('\'').unwrap();
            assert!(!inner.contains(['\'', '\n', '!']) && !inner.contains("\\\\"));
        }
    }

    /// Names that hold brackets, spaces, line breaks and what looks like another process or part.
    const HOSTILE: [&str; 9] = ["bash", "a) b (c", ") S 1 1 1", "x\n1 (init", "y)\n1 (init", "\n\n2 (z", "\n@rh end", "\u{202e}مرحبا", "(((" ];

    fn hostile() -> String {
        let line = |(index, name): (usize, &&str)| {
            let (pid, memory) = (100 + index, if index == 0 { 0 } else { 40 + index });
            format!("{pid} ({name}) S 7 1 1 0 -1 0 0 0 0 0 {index} 18446744073709551615 0 0 20 0 1 0 555{index} 1000 {memory} 0 9 9\n900 (after) S 1 1 1 0 -1 0 0 0 0 0 3 4 0 0 20 0 1 0 9 1000 5 0\n")
        };
        HOSTILE.iter().enumerate().map(line).collect()
    }

    fn trims_like_the_whole(path: Option<String>) {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("stat");
        let real: Vec<u8> = Command::new("sh").args(["-c", "cat /proc/[0-9]*/stat 2>/dev/null"]).output().unwrap().stdout;
        for text in [hostile().into_bytes(), real, b"7 (cut".to_vec(), b"\xff\xfe (\xff) S".to_vec(), Vec::new()] {
            std::fs::write(&file, &text).unwrap();
            let out = runner(path.clone())(&format!("export LC_ALL=C; cat {} | {TRIM}", file.display())).unwrap();
            let (text, out) = (String::from_utf8_lossy(&text), String::from_utf8_lossy(&out));
            let fields = |seen: Seen| (seen.pid, seen.parent, seen.started, seen.name, seen.ticks, seen.memory);
            let short: Vec<_> = out.lines().map(|line| fields(trimmed(line, 4096).expect(line))).collect();
            let long: Vec<_> = whole(&text.lines().collect::<Vec<_>>(), 4096).into_iter().map(fields).collect();
            assert_eq!(short, long);
            assert!(!out.contains(MARK));
        }
    }

    #[test]
    fn trimmed_lines_say_the_same_as_whole_ones() {
        trims_like_the_whole(None);
        if let Some((_folder, path)) = busybox() {
            trims_like_the_whole(Some(path));
        }
    }

    #[test]
    fn a_name_with_a_line_break_cannot_pose_as_another_process() {
        let text = hostile();
        let found = whole(&text.lines().collect::<Vec<_>>(), 1);
        let names: Vec<_> = found.iter().map(|process| (process.pid, process.name.as_str())).filter(|(pid, _)| *pid != 900).collect();
        assert_eq!(names, [(101, "a) b (c"), (102, ") S 1 1 1"), (107, "\u{202e}مرحبا"), (108, "(((")]);
        assert_eq!(found.iter().filter(|process| process.pid == 900).count(), HOSTILE.len());
    }

    #[test]
    fn what_changes_slowly_is_read_first_and_then_seldom() {
        let mut last = None;
        let mut asked = Vec::new();
        let mut look = |last: &mut Option<Reading>| {
            sample(last, |line| {
                asked.push(line.contains("s space;"));
                runner(None)(line)
            })
            .unwrap()
        };
        let first = look(&mut last);
        assert!(!first.disks.is_empty());
        assert_eq!(look(&mut last).disks, first.disks);
        let slow = &mut last.as_mut().unwrap().slow;
        slow.at = slow.at.checked_sub(SLOW).unwrap();
        slow.disks.clear();
        assert!(!look(&mut last).disks.is_empty());
        assert_eq!(asked, [true, false, false, true]);
    }

    #[test]
    fn a_cut_name_is_asked_for_once_and_again_when_it_changes() {
        let before = read(BEFORE.as_bytes(), None, true, &[]).unwrap();
        assert_eq!(before.unnamed(), [60]);
        let now = read(after().as_bytes(), Some(&before), false, &[60]).unwrap();
        assert!(now.unnamed().is_empty());
        let bare = BEFORE.split("@rh names").next().unwrap().to_owned() + "@rh end\n";
        let later = read(bare.as_bytes(), Some(&now), false, &[]).unwrap();
        assert_eq!(between(&now, &later).processes[2].name, "a-name-that-is-long");
        let other = read(bare.replace("(a-name-that-is-)", "(b-name-that-is-)").as_bytes(), Some(&now), false, &[]).unwrap();
        assert_eq!((other.unnamed(), between(&now, &other).processes[2].name.as_str()), (vec![60], "b-name-that-is-"));
    }

    /// Runs commands as a server would, in a shell that finds only the programs in `path`.
    fn runner(path: Option<String>) -> impl Fn(&str) -> Result<Vec<u8>, String> {
        move |command| {
            let mut shell = Command::new("/bin/sh");
            if let Some(path) = &path {
                shell.env("PATH", path);
            }
            let output = shell.args(["-c", command]).output().map_err(|error| error.to_string())?;
            Ok(output.stdout)
        }
    }

    /// Every program from busybox alone, or nothing where it isn't installed.
    fn busybox() -> Option<(tempfile::TempDir, String)> {
        let list = Command::new("busybox").arg("--list").output().ok()?;
        let program = ["/usr/bin/busybox", "/bin/busybox"].into_iter().find(|path| std::path::Path::new(path).exists())?;
        let folder = tempfile::tempdir().unwrap();
        for name in String::from_utf8_lossy(&list.stdout).lines() {
            symlink(program, folder.path().join(name)).unwrap();
        }
        let path = folder.path().to_str().unwrap().to_owned();
        Some((folder, path))
    }

    /// Names for processes of the test's own. The long one is cut by the kernel, so it has to be asked for.
    const IDLERS: [&str; 5] = ["rh-idle", "rh idle) S 1", "rh-idle (2", "rh-idle-with-a-long-name", "rh-idle-last"];

    /// A process that keeps its name and its memory: it has named itself and said so, and now only waits.
    fn idler(name: &str) -> Child {
        let script = r#"printf %s "$1" > /proc/$$/comm; echo; read line"#;
        let mut command = Command::new("/bin/sh");
        command.arg0(name).args(["-c", script, name, &name[..name.len().min(SHORT)]]);
        let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        child.stdout.as_mut().unwrap().read_exact(&mut [0]).unwrap();
        child
    }

    /// Both read a moment apart. Other programs come, go and grow meanwhile, so only what stays is compared.
    fn agrees_with_the_local_monitor(run: impl Fn(&str) -> Result<Vec<u8>, String>) {
        let mut idlers = IDLERS.map(idler);
        let here = super::super::sample(&mut None);
        let mut last = None;
        let there = sample(&mut last, &run).unwrap();
        assert_eq!((there.cores, there.memory.total, there.swap.total), (here.cores, here.memory.total, here.swap.total));
        assert!(there.memory.used > 0 && there.memory.used < there.memory.total);
        let sizes = |sample: &SystemSample| sample.disks.iter().map(|disk| (disk.mount.clone(), disk.space.total)).collect::<Vec<_>>();
        assert_eq!(sizes(&there), sizes(&here));
        let found = |sample: &SystemSample, pid: u32| sample.processes.iter().find(|process| process.pid == pid as i32).cloned().expect("an idle process");
        for (name, child) in IDLERS.iter().zip(&idlers) {
            let (here, there) = (found(&here, child.id()), found(&there, child.id()));
            assert_eq!((here.name.as_str(), there.name.as_str()), (*name, *name));
            assert_eq!((there.started, there.memory), (here.started, here.memory), "{name}");
            assert!(here.memory > 0 && here.can_end && there.can_end, "{name}");
        }
        let own = std::process::id();
        assert!(!found(&there, own).can_end);

        let child = &mut idlers[0];
        let (pid, started) = (child.id() as i32, found(&there, child.id()).started);
        assert_eq!(end_process(pid, started + 1, true, &run).unwrap_err(), "It has already ended.");
        assert!(child.try_wait().unwrap().is_none());
        end_process(pid, started, false, &run).unwrap();
        assert!(!child.wait().unwrap().success());
        assert_eq!(end_process(pid, started, false, &run).unwrap_err(), "It has already ended.");
        let started = found(&there, own).started;
        assert!(end_process(own as i32, started, true, &run).unwrap_err().contains("connection"));
        assert!(end_process(1, 1, true, |_| panic!("nothing is run for this")).is_err());
        // One of root's that both saw.
        let root = |process: &&Process| process.pid > 1 && super::super::owner(process.pid) == Some(0);
        if let Some(other) = here.processes.iter().filter(root).find_map(|one| there.processes.iter().find(|other| other.pid == one.pid))
            && !nix::unistd::Uid::current().is_root()
        {
            assert!(!other.can_end);
        }
        assert!(sample(&mut last, &run).is_ok());
        for mut child in idlers {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    #[test]
    fn a_server_without_awk_or_stat_agrees_too() {
        let Some((folder, path)) = busybox() else { return eprintln!("busybox isn't installed") };
        for name in ["awk", "stat"] {
            std::fs::remove_file(folder.path().join(name)).unwrap();
        }
        agrees_with_the_local_monitor(runner(Some(path)));
    }

    #[test]
    fn plain_sh_agrees_with_the_local_monitor() {
        agrees_with_the_local_monitor(runner(None));
    }

    #[test]
    fn busybox_agrees_with_the_local_monitor() {
        let Some((_folder, path)) = busybox() else { return eprintln!("busybox isn't installed") };
        agrees_with_the_local_monitor(runner(Some(path)));
    }
}
