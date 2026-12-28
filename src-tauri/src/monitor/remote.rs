//! What a Linux server is doing, in the same form as this computer's sample. The caller brings
//! the way to run a command there. Nothing is installed or written on the server, and its
//! answers are not trusted: they are limited in size, and a line that makes no sense is left out.

use std::collections::{HashMap, HashSet};
use std::thread::sleep;
use std::time::Instant;

use super::{Between, Counters, Disk, LONGEST, Process, SHORTEST, Seen, Space, SystemSample, core_ticks, cpu_ticks, full_name, load, memory, numbers, parse_process, uptime};

/// The most a command's output may hold. Whoever runs one should stop reading there.
pub const LIMIT: usize = 4 << 20;

const MARK: &str = "@rh ";
const NO_ANSWER: &str = "The monitor couldn’t read this server.";

/// Prints one reading. The login shell that gets it may be fish or csh, so it is one line that
/// hands plain `sh` a text without single quotes, double backslashes or exclamation marks.
/// What processes call themselves comes last: it may hold line breaks, and so could pose as a later part.
pub const COMMAND: &str = concat!(
    "exec sh -c '",
    r#"exec 2>/dev/null; export LC_ALL=C; s() { echo "@rh $1"; }; k=$(uname -s); "#,
    r#"if [ "$k" = Linux ] && [ -r /proc/stat ]; then "#,
    r#"s uptime; cat /proc/uptime /proc/loadavg; "#,
    r#"s cpu; grep "^cpu" /proc/stat; "#,
    r#"s disk; cat /proc/diskstats; "#,
    r#"s network; cat /proc/net/dev; "#,
    r#"s memory; cat /proc/meminfo; "#,
    r#"s devices; ls -d /sys/block/*/device /sys/class/net/*/device; "#,
    r#"s page; getconf PAGESIZE || sed -n "/^KernelPageSize/{p;q;}" /proc/self/smaps; "#,
    r#"s me; echo "$(id -u) $$"; "#,
    r#"s owners; ls -ldn /proc/[0-9]*; "#,
    // Only real disks are asked for their space, because a lost network one would never answer.
    r#"s space; while read -r d m t r; do "#,
    r#"case "$d" in /dev/loop*) continue;; /dev/*) ;; *) continue;; esac; "#,
    r#"case "$t $m" in squashfs*|*" /boot"*) continue;; esac; "#,
    r#"case " $seen " in *" $d "*) continue;; esac; seen="$seen $d"; "#,
    r#"p=$(printf "%b" "$(printf "%s" "$m" | sed "s/[\]/&0/g")"); "#,
    r#"printf "%s %s\n" "$m" "$(df -Pk "$p" | sed -n 2p)"; done < /proc/self/mounts; "#,
    r#"s processes; cat /proc/[0-9]*/stat; "#,
    // The kernel cuts names at 15 bytes, so only those of that length need their command line.
    r#"s names; f=$(grep -l "^...............$" /proc/[0-9]*/comm | sed "s/comm$/cmdline/"); "#,
    r#"head -n 1 /proc/$$/cmdline $f | tr "\000" "\011" | cut -b 1-300; "#,
    r#"echo; s end; else s other; echo "$k"; fi"#,
    "'"
);

/// One answer of the server. Each server needs its own.
pub struct Reading {
    counters: Counters,
    /// The server's own clock, in seconds since it started, so a slow connection changes no rate.
    uptime: f64,
    load: Option<[f64; 3]>,
    cores: usize,
    memory: Space,
    memory_free: u64,
    swap: Space,
    disks: Vec<Disk>,
    processes: Vec<Seen>,
    names: HashMap<i32, String>,
    owners: HashMap<i32, u32>,
    user: Option<u32>,
    /// The shell that made this reading.
    shell: i32,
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
    let pid = |line: &str| line.strip_prefix("==> /proc/")?.strip_suffix("/cmdline <==")?.parse().ok();
    lines.windows(2).filter_map(|pair| Some((pid(pair[0])?, pair[1].split('\t').next()?.to_owned()))).collect()
}

fn read(output: &[u8]) -> Result<Reading, String> {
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

    // Bytes from getconf, and "KernelPageSize: 4 kB" where there is none.
    let page = numbers(first("page")).first().map_or(4096, |&size| if first("page").ends_with("kB") { size.saturating_mul(1024) } else { size });
    let devices: HashSet<&str> = lines("devices").iter().filter_map(|line| line.strip_suffix("/device")).collect();
    let is_disk = |name: &str| devices.contains(format!("/sys/block/{name}").as_str());
    let is_card = |name: &str| devices.contains(format!("/sys/class/net/{name}").as_str());
    // In a container no card is a real one, but what it has is its own.
    let no_cards = !devices.iter().any(|device| device.starts_with("/sys/class/net/"));
    let processes: Vec<Seen> = lines("processes")
        .iter()
        .filter_map(|line| parse_process(line.split(' ').next()?.parse().ok()?, line, page))
        .filter(|process| process.memory > 0)
        .collect();
    let owner = |line: &&str| {
        let words: Vec<&str> = line.split_whitespace().collect();
        Some((words.last()?.strip_prefix("/proc/")?.parse().ok()?, words.get(2)?.parse().ok()?))
    };
    let me = numbers(first("me"));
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
        load: lines("uptime").get(1).and_then(|line| load(line)),
        cores: lines("cpu").len().saturating_sub(1).max(1),
        memory,
        memory_free,
        swap,
        disks: lines("space").iter().filter_map(|line| disk(line)).collect(),
        names: command_lines(lines("names")),
        owners: lines("owners").iter().filter_map(owner).collect(),
        user: me.first().and_then(|&id| id.try_into().ok()),
        shell: me.get(1).and_then(|&pid| pid.try_into().ok()).unwrap_or_default(),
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
            let &Seen { pid, started, ticks, memory, .. } = process;
            let used = ticks.saturating_sub(old.processes.get(&(pid, started)).copied().unwrap_or(0));
            let can_end = pid > 1 && now.user.is_some() && now.owners.get(&pid).copied() == now.user && !connection.contains(&pid);
            let line = now.names.get(&pid).map(String::as_bytes).unwrap_or_default();
            Process { pid, started, name: full_name(process.name.clone(), line), cpu: share(used), memory, can_end }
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
        disks: now.disks.clone(),
        disk_read: drives.iter().map(|drive| drive.read).sum(),
        disk_written: drives.iter().map(|drive| drive.written).sum(),
        received: cards.iter().map(|card| card.received).sum(),
        sent: cards.iter().map(|card| card.sent).sum(),
        drives,
        cards,
        processes,
    }
}

/// A sample since the reading before, which stays in `last` for the next. Blocks, and runs the
/// command twice when there is no recent reading. `run` returns what the command printed.
pub fn sample(last: &mut Option<Reading>, mut run: impl FnMut(&str) -> Result<Vec<u8>, String>) -> Result<SystemSample, String> {
    let before = match last.take().filter(|last| last.counters.at.elapsed() < LONGEST) {
        Some(before) => before,
        None => read(&run(COMMAND)?)?,
    };
    sleep(SHORTEST.saturating_sub(before.counters.at.elapsed()));
    let now = read(&run(COMMAND)?)?;
    let result = between(&before, &now);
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
    use std::os::unix::fs::symlink;
    use std::process::{Child, Command};

    use super::*;

    const BEFORE: &str = "Welcome!\n@rh uptime\n100.00 5.0\n0.50 0.40 0.30 1/90 77\n@rh cpu\ncpu  10 0 10 80 0 0 0 0 0 0\ncpu0 5 0 5 40\ncpu1 5 0 5 40\n\
        @rh disk\n 8 0 sda 1 0 10 0 1 0 20 0 0 0 0\n 8 1 sda1 1 0 10 0 1 0 20 0 0 0 0\n\
        @rh network\n    lo: 7 0 0 0 0 0 0 0 7 0\n  eth0: 100 0 0 0 0 0 0 0 200 0\n\
        @rh memory\nMemTotal: 100 kB\nMemAvailable: 60 kB\nSwapTotal: 8 kB\nSwapFree: 6 kB\n\
        @rh devices\n/sys/block/sda/device\n/sys/class/net/eth0/device\n@rh page\n4096\n@rh me\n1000 50\n\
        @rh owners\ndr-xr-xr-x 9 0 0 0 Dec 27 09:00 /proc/1\ndr-xr-xr-x 9 1000 1000 0 Dec 27 09:00 /proc/40\ndr-xr-xr-x 9 1000 1000 0 Dec 27 09:00 /proc/50\ndr-xr-xr-x 9 1000 1000 0 Dec 27 09:00 /proc/60\n\
        @rh space\n/ /dev/sda1 1000 400 600 40% /\n/media/my\\040stick /dev/sdb1 10 5 5 50% /media/my stick\n/gone \n\
        @rh processes\n1 (init) S 0 1 1 0 -1 0 0 0 0 0 5 5 0 0 20 0 1 0 1 1000 10 0\n2 (kthreadd) S 0 0 0 0 -1 0 0 0 0 0 5 5 0 0 20 0 1 0 1 0 0 0\n\
        40 (sshd-session) S 1 1 1 0 -1 0 0 0 0 0 1 1 0 0 20 0 1 0 7 1000 10 0\n50 (sh) S 40 1 1 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 90 1000 1 0\n\
        51 (cat) R 50 1 1 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 90 1000 1 0\n60 (a-name-that-is-) S 1 1 1 0 -1 0 0 0 0 0 10 10 0 0 20 0 1 0 555 1000 3 0\n\
        @rh names\n==> /proc/50/cmdline <==\nsh\t-c\n\n==> /proc/60/cmdline <==\n/opt/a-name-that-is-long\t-x\n@rh cpu\n\n@rh end\n";

    fn after() -> String {
        BEFORE
            .replace("100.00 5.0", "102.00 5.0")
            .replace("cpu  10 0 10 80", "cpu  40 0 20 140")
            .replace("sda 1 0 10 0 1 0 20", "sda 1 0 14 0 1 0 28")
            .replace("eth0: 100 0 0 0 0 0 0 0 200", "eth0: 300 0 0 0 0 0 0 0 600")
            .replace("0 0 0 0 0 10 10 0 0 20 0 1 0 555", "0 0 0 0 0 20 15 0 0 20 0 1 0 555")
    }

    #[test]
    fn two_readings_make_a_sample() {
        let sample = between(&read(BEFORE.as_bytes()).unwrap(), &read(after().as_bytes()).unwrap());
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
    fn a_container_counts_the_card_it_has() {
        let reading = read(BEFORE.replace("/sys/class/net/eth0/device\n", "").as_bytes()).unwrap();
        assert_eq!(reading.counters.cards, [super::super::Card { name: "eth0".into(), received: 100, sent: 200 }]);
    }

    #[test]
    fn reads_the_page_size_without_getconf() {
        let reading = read(BEFORE.replace("@rh page\n4096", "@rh page\nKernelPageSize:       16 kB").as_bytes()).unwrap();
        assert_eq!(reading.processes[0].memory, 10 * 16384);
    }

    #[test]
    fn a_process_cannot_pose_as_another_part() {
        let posing = BEFORE.replace("50 (sh)", "49 (x\n@rh space\n/ /dev/x 1 1 1\n@rh other\nDarwin) S 1\n@rh processes\n50 (sh)");
        let reading = read(posing.as_bytes()).unwrap();
        assert_eq!(reading.disks.len(), 2);
    }

    #[test]
    fn says_what_is_missing() {
        let error = |text: &str| read(text.as_bytes()).err().unwrap();
        assert_eq!(error("@rh other\nDarwin\n"), "The monitor needs Linux. This server runs Darwin.");
        assert_eq!(error("hello\n@rh other\nLinux\n"), "The monitor needs /proc, which can’t be read on this server.");
        for text in ["", "sh: not found", "@rh other\n", &BEFORE.replace("@rh end", ""), &BEFORE.replace("100.00", "NaN")] {
            assert_eq!(error(text), NO_ANSWER);
        }
        assert!(read(&vec![b'x'; LIMIT + 1]).err().unwrap().contains("too long"));
    }

    #[test]
    fn odd_answers_never_panic() {
        let whole = read(BEFORE.as_bytes()).unwrap();
        let mut odd = vec![BEFORE.replace("(a-name-that-is-)", ")x("), BEFORE.replace("50 (sh) S 40", "50 (sh) S 50")];
        for number in ["18446744073709551615", "-1", "99999999999999999999999", "é", ""] {
            odd.extend(["10", "100", "4096", "1000", "555", "80", "60"].map(|old| BEFORE.replace(old, number)));
        }
        let lines: Vec<&str> = BEFORE.lines().collect();
        odd.extend((0..lines.len()).map(|gone| [&lines[..gone], &lines[gone + 1..]].concat().join("\n")));
        odd.extend(BEFORE.char_indices().map(|(end, _)| format!("{}\n@rh end\n", &BEFORE[..end])));
        for text in odd {
            if let Ok(reading) = read(text.as_bytes()) {
                for sample in [between(&whole, &reading), between(&reading, &whole), between(&reading, &reading)] {
                    assert!((0.0..=100.0).contains(&sample.cpu) && sample.received.is_finite());
                }
            }
        }
        assert!(read(&[0xff; 100]).is_err());
    }

    #[test]
    fn commands_pass_through_any_login_shell() {
        for command in [COMMAND, &end_command(i32::MAX, u64::MAX, true)] {
            let inner = command.strip_prefix("exec sh -c '").unwrap().strip_suffix('\'').unwrap();
            assert!(!inner.contains(['\'', '\n', '!']) && !inner.contains("\\\\"));
        }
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

    fn sleeper() -> Child {
        Command::new("/bin/sleep").arg("60").spawn().unwrap()
    }

    /// Both read a moment apart, so sizes and lists may differ a little.
    fn agrees_with_the_local_monitor(run: impl Fn(&str) -> Result<Vec<u8>, String>) {
        let mut child = sleeper();
        let pid = child.id() as i32;
        let here = super::super::sample(&mut None);
        let mut last = None;
        let there = sample(&mut last, &run).unwrap();
        assert_eq!((there.cores, there.memory.total, there.swap.total), (here.cores, here.memory.total, here.swap.total));
        assert!(there.memory.used.abs_diff(here.memory.used) < here.memory.total / 10);
        let sizes = |sample: &SystemSample| sample.disks.iter().map(|disk| (disk.mount.clone(), disk.space.total)).collect::<Vec<_>>();
        assert_eq!(sizes(&there), sizes(&here));
        let known: HashMap<_, _> = there.processes.iter().map(|process| ((process.pid, process.started), process)).collect();
        let shared: Vec<_> = here.processes.iter().filter_map(|process| Some((process, *known.get(&(process.pid, process.started))?))).collect();
        assert!(shared.len() * 10 > here.processes.len() * 9, "{} of {}", shared.len(), here.processes.len());
        // The other tests run in this process and use its memory.
        for (here, there) in shared.iter().filter(|(here, _)| here.pid != std::process::id() as i32) {
            assert!(there.memory.abs_diff(here.memory) <= here.memory / 2 + (32 << 20), "{}: {} and {}", here.name, here.memory, there.memory);
        }
        let renamed = shared.iter().filter(|(here, there)| here.name != there.name).count();
        assert!(renamed * 50 <= shared.len(), "{renamed} of {} have another name", shared.len());
        let sleeping = shared.iter().find(|(process, _)| process.pid == pid).unwrap();
        assert!(sleeping.0.can_end && sleeping.1.can_end);
        assert!(shared.iter().all(|(here, there)| here.can_end || !there.can_end));
        let own = std::process::id() as i32;
        assert!(there.processes.iter().any(|process| process.pid == own && !process.can_end));

        let started = sleeping.1.started;
        assert_eq!(end_process(pid, started + 1, true, &run).unwrap_err(), "It has already ended.");
        assert!(child.try_wait().unwrap().is_none());
        end_process(pid, started, false, &run).unwrap();
        assert!(!child.wait().unwrap().success());
        assert_eq!(end_process(pid, started, false, &run).unwrap_err(), "It has already ended.");
        let started = there.processes.iter().find(|process| process.pid == own).unwrap().started;
        assert!(end_process(own, started, true, &run).unwrap_err().contains("connection"));
        assert!(end_process(1, 1, true, |_| panic!("nothing is run for this")).is_err());
        if let Some(other) = here.processes.iter().find(|process| process.pid > 1 && super::super::owner(process.pid) == Some(0))
            && !nix::unistd::Uid::current().is_root()
        {
            assert!(!known[&(other.pid, other.started)].can_end);
        }
        assert!(sample(&mut last, &run).is_ok());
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
