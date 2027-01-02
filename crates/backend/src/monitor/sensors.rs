//! Temperatures, graphics cards and pressure of this computer or a pane's server, read from what Linux
//! itself shows in /sys and /proc. No driver's program is run and a sleeping card isn't woken.

use std::process::Command;

use serde::Serialize;
use ts_rs::TS;

use super::{ANSWER, Space};
use crate::launch::quote;
use crate::share::{Shares, blocking, finish};

const MOST: u64 = 64 * 1024;
/// Letters of a sensor's name that are kept.
const LONGEST: usize = 40;
const MARK: &str = "@rh ";

/// Its words are a folder to look in instead of the root, then whether to read the graphics cards and
/// the temperatures; a dash is none and no. It is one line without single quotes, double backslashes or
/// exclamation marks, for any login shell, and starts no program of its own.
const SCRIPT: &str = concat!(
    r#"exec 2>/dev/null; r=${1#-}; "#,
    r#"get() { v=; [ -r "$1" ] && IFS= read -r v < "$1"; [ -n "$v" ]; }; "#,
    r#"asleep() { get "$1/power/runtime_status" && [ "$v" = suspended ]; }; "#,
    r#"for p in cpu memory io; do [ -r "$r/proc/pressure/$p" ] && IFS= read -r l < "$r/proc/pressure/$p" && printf "%s\n" "@rh p $p $l"; done; "#,
    r#"if [ "$2" = g ]; then for c in "$r"/sys/class/drm/card[0-9] "$r"/sys/class/drm/card[0-9][0-9]; do d=$c/device; "#,
    r#"[ -e "$d/gpu_busy_percent" ] || [ -e "$d/mem_info_vram_total" ] || continue; "#,
    r#"if asleep "$d"; then echo "@rh g asleep"; continue; fi; "#,
    r#"b=-; get "$d/gpu_busy_percent" && b=$v; u=-; get "$d/mem_info_vram_used" && u=$v; t=-; get "$d/mem_info_vram_total" && t=$v; "#,
    r#"printf "%s\n" "@rh g $b $u $t"; done; fi; "#,
    // Only the first sensor of each chip that answers, which is its main one.
    r#"if [ "$3" = t ]; then for h in "$r"/sys/class/hwmon/hwmon*; do asleep "$h/device" && continue; "#,
    r#"for i in 1 2 3 4; do get "$h/temp${i}_input" || continue; t=$v; "#,
    r#"m=-; get "$h/temp${i}_max" && m=$v; k=-; get "$h/temp${i}_crit" && k=$v; "#,
    r#"get "$h/name"; printf "%s\n" "@rh t $t $m $k $v"; break; done; done; "#,
    r#"for z in "$r"/sys/class/thermal/thermal_zone*; do get "$z/temp" || continue; t=$v; get "$z/type"; printf "%s\n" "@rh z $t - - $v"; done; fi; "#,
    r#"echo "@rh end""#,
);

/// What a machine can't tell is left empty.
#[derive(Debug, PartialEq, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct Sensors {
    /// Nothing when they weren't asked for.
    pub temperatures: Option<Vec<Temperature>>,
    pub gpus: Vec<Gpu>,
    pub pressure: Option<Pressure>,
}

#[derive(Debug, PartialEq, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct Temperature {
    pub name: String,
    pub celsius: f64,
    /// At or above what the sensor itself calls too hot.
    pub hot: bool,
}

#[derive(Debug, PartialEq, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct Gpu {
    /// It sleeps, and nothing else was read.
    pub asleep: bool,
    /// Percent of the time it had something to do.
    pub busy: Option<f64>,
    pub memory: Option<Space>,
}

/// Percent of the last ten seconds in which at least one program had to wait for it.
#[derive(Debug, PartialEq, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct Pressure {
    pub cpu: f64,
    pub memory: f64,
    pub disk: f64,
}

/// What people call the thing a chip sits in. Another one keeps its own name.
fn known(chip: &str) -> String {
    let name = match chip {
        "k10temp" | "coretemp" | "zenpower" | "cpu_thermal" | "cpu-thermal" | "x86_pkg_temp" => "Processor",
        "amdgpu" | "nouveau" | "i915" | "xe" | "radeon" => "Graphics",
        "nvme" | "drivetemp" => "Disk",
        "acpitz" => "Board",
        other if other.starts_with("iwlwifi") => "Wi-Fi",
        other => {
            let shown = |c: &char| !c.is_control() && !matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}');
            return other.chars().filter(shown).take(LONGEST).collect::<String>().trim().to_owned();
        }
    };
    name.to_owned()
}

/// A line of `t` or `z`, in thousandths of a degree. A reading no machine can have is none.
fn temperature(line: &str) -> Option<Temperature> {
    let mut words = line.splitn(4, ' ');
    let degrees = |word: &str| word.parse::<i64>().ok().filter(|thousandths| (-40_000..=150_000).contains(thousandths)).map(|thousandths| thousandths as f64 / 1000.0);
    let celsius = degrees(words.next()?)?;
    let (max, critical) = (words.next()?, words.next()?);
    // Some give a limit that says nothing.
    let limit = [max, critical].into_iter().filter_map(degrees).find(|&limit| limit > 0.0);
    let name = known(words.next()?);
    (!name.is_empty()).then(|| Temperature { name, celsius, hot: limit.is_some_and(|limit| celsius >= limit) })
}

/// One of each name, the warmest, and a processor first.
fn temperatures<'a>(lines: impl Iterator<Item = &'a str>) -> Vec<Temperature> {
    let mut found: Vec<Temperature> = Vec::new();
    for new in lines.filter_map(temperature) {
        match found.iter_mut().find(|old| old.name == new.name) {
            Some(old) if old.celsius < new.celsius => *old = new,
            Some(_) => {}
            None => found.push(new),
        }
    }
    found.sort_by_key(|temperature| ["Processor", "Graphics"].iter().position(|name| *name == temperature.name).unwrap_or(2));
    found.truncate(8);
    found
}

fn gpu(line: &str) -> Option<Gpu> {
    if line == "asleep" {
        return Some(Gpu { asleep: true, busy: None, memory: None });
    }
    let mut words = line.split(' ').map(|word| word.parse::<u64>().ok());
    let (busy, used, total) = (words.next()?, words.next()?, words.next()?);
    let busy = busy.filter(|&busy| busy <= 100).map(|busy| busy as f64);
    let memory = used.zip(total).filter(|&(used, total)| total > 0 && used <= total && total < 1 << 50).map(|(used, total)| Space { used, total });
    (busy.is_some() || memory.is_some()).then_some(Gpu { asleep: false, busy, memory })
}

/// “some avg10=1.23 avg60=…”.
fn share(line: &str) -> Option<f64> {
    let value: f64 = line.strip_prefix("some avg10=")?.split(' ').next()?.parse().ok()?;
    (0.0..=100.0).contains(&value).then_some(value)
}

fn parse(output: &[u8], asked_temperatures: bool) -> Result<Sensors, String> {
    let text = String::from_utf8_lossy(output);
    // What a login script prints has no mark.
    let lines: Vec<&str> = text.lines().filter_map(|line| line.strip_prefix(MARK)).collect();
    if !lines.contains(&"end") {
        return Err("The monitor couldn’t read this server.".into());
    }
    let of = |kind: &'static str| lines.iter().filter_map(move |line| line.strip_prefix(kind)?.strip_prefix(' '));
    let pressure = |name: &str| of("p").find_map(|line| share(line.strip_prefix(name)?.strip_prefix(' ')?));
    let zones = || if of("t").next().is_some() { temperatures(of("t")) } else { temperatures(of("z")) };
    Ok(Sensors {
        temperatures: asked_temperatures.then(zones),
        gpus: of("g").filter_map(gpu).take(8).collect(),
        pressure: pressure("cpu").zip(pressure("memory")).zip(pressure("io")).map(|((cpu, memory), disk)| Pressure { cpu, memory, disk }),
    })
}

fn words(root: &str, gpus: bool, temperatures: bool) -> [String; 7] {
    ["sh", "-c", SCRIPT, "sh", root, if gpus { "g" } else { "-" }, if temperatures { "t" } else { "-" }].map(String::from)
}

pub async fn machine_sensors(shares: &Shares, machine: Option<String>, gpus: bool, temperatures: bool) -> Result<Sensors, String> {
    let server = machine.map(|id| shares.find(&id)).transpose()?;
    let words = words("-", gpus, temperatures);
    blocking(move || {
        let output = match server {
            Some(server) => server.run(&words.iter().map(|word| quote(word)).collect::<Vec<_>>().join(" "), MOST, ANSWER)?,
            None => {
                let mut command = Command::new(&words[0]);
                command.args(&words[1..]);
                finish(command, MOST, ANSWER).map_err(|_| "The sensors took too long to answer.".to_owned())?
            }
        };
        parse(&output.out, temperatures)
    })
    .await
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;

    use super::*;

    fn put(root: &Path, file: &str, text: &str) {
        let path = root.join(file);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    /// Every shell a server may have, as its login shell would hand the script over.
    fn look(root: &Path, gpus: bool, temperatures: bool) -> Sensors {
        let line = words(root.to_str().unwrap(), gpus, temperatures).map(|word| quote(&word)).join(" ");
        let mut answers = Vec::new();
        for shell in [&["/bin/sh"][..], &["dash"], &["bash"], &["busybox", "sh"], &["zsh"], &["fish"], &["tcsh"]] {
            let Ok(done) = Command::new(shell[0]).args(&shell[1..]).args(["-c", &line]).output() else { continue };
            answers.push(parse(&done.stdout, temperatures).unwrap_or_else(|error| panic!("{shell:?}: {error}")));
        }
        let first = answers.pop().unwrap();
        assert!(answers.iter().all(|answer| *answer == first), "{answers:?} {first:?}");
        first
    }

    #[test]
    fn reads_what_a_machine_has_and_nothing_it_has_not() {
        let folder = tempfile::Builder::new().prefix("a folder").tempdir().unwrap();
        let root = folder.path();
        assert_eq!(look(root, true, true), Sensors { temperatures: Some(vec![]), gpus: vec![], pressure: None });
        for (kind, share) in [("cpu", "9.08"), ("memory", "0.00"), ("io", "100.00")] {
            put(root, &format!("proc/pressure/{kind}"), &format!("some avg10={share} avg60=1.00 avg300=1.00 total=1\nfull avg10=55.00 avg60=0.00 avg300=0.00 total=0\n"));
        }
        put(root, "sys/class/drm/card1/device/gpu_busy_percent", "14\n");
        put(root, "sys/class/drm/card1/device/mem_info_vram_used", "1000\n");
        put(root, "sys/class/drm/card1/device/mem_info_vram_total", "8000\n");
        // A screen's plug on the card, and a card that says nothing of itself.
        put(root, "sys/class/drm/card1-DP-1/device/gpu_busy_percent", "50\n");
        put(root, "sys/class/drm/card2/device/vendor", "0x8086\n");
        put(root, "sys/class/hwmon/hwmon2/name", "nvme\n");
        put(root, "sys/class/hwmon/hwmon2/temp1_input", "41850\n");
        put(root, "sys/class/hwmon/hwmon2/temp1_max", "85850\n");
        put(root, "sys/class/hwmon/hwmon2/temp2_input", "99000\n");
        put(root, "sys/class/hwmon/hwmon7/name", "k10temp\n");
        put(root, "sys/class/hwmon/hwmon7/temp1_input", "73375\n");
        put(root, "sys/class/hwmon/hwmon8/name", "fan only\n");
        put(root, "sys/class/thermal/thermal_zone0/temp", "99000\n");
        put(root, "sys/class/thermal/thermal_zone0/type", "acpitz\n");
        let found = look(root, true, true);
        let at = |name: &str, celsius, hot| Temperature { name: name.into(), celsius, hot };
        assert_eq!(found.temperatures, Some(vec![at("Processor", 73.375, false), at("Disk", 41.85, false)]));
        assert_eq!(found.gpus, [Gpu { asleep: false, busy: Some(14.0), memory: Some(Space { used: 1000, total: 8000 }) }]);
        assert_eq!(found.pressure, Some(Pressure { cpu: 9.08, memory: 0.0, disk: 100.0 }));
        let without = look(root, false, false);
        assert_eq!((without.temperatures, without.gpus.len(), without.pressure.is_some()), (None, 0, true));
        // A card asleep is left so, and its sensor is not asked.
        put(root, "sys/class/drm/card1/device/power/runtime_status", "suspended\n");
        put(root, "sys/class/hwmon/hwmon7/device/power/runtime_status", "suspended\n");
        let found = look(root, true, true);
        assert_eq!(found.gpus, [Gpu { asleep: true, busy: None, memory: None }]);
        assert_eq!(found.temperatures, Some(vec![at("Disk", 41.85, false)]));
    }

    #[test]
    fn thermal_zones_stand_in_and_nonsense_is_left_out() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        let zone = |number: u32, kind: &str, temp: &str| {
            put(root, &format!("sys/class/thermal/thermal_zone{number}/type"), kind);
            put(root, &format!("sys/class/thermal/thermal_zone{number}/temp"), temp);
        };
        zone(0, "cpu-thermal\n", "48000\n");
        zone(1, "huge", "99999999999999999999\n");
        zone(2, "frozen", "-273000\n");
        zone(3, "words", "hot\n");
        zone(4, "a\u{202e}b\u{1b}[31m\nsecond line", "-5000\n");
        zone(5, "@rh end", "1000\n");
        zone(6, &"x".repeat(10_000), "2000\n");
        zone(7, "", "3000\n");
        put(root, "sys/class/drm/card0/device/gpu_busy_percent", "250\n");
        put(root, "sys/class/drm/card0/device/mem_info_vram_used", "9\n");
        put(root, "sys/class/drm/card0/device/mem_info_vram_total", "8\n");
        put(root, "proc/pressure/cpu", "some avg10=nan total=1\n");
        let found = look(root, true, true);
        let names: Vec<_> = found.temperatures.as_ref().unwrap().iter().map(|one| (one.name.as_str(), one.celsius)).collect();
        assert_eq!(names, [("Processor", 48.0), ("ab[31m", -5.0), ("@rh end", 1.0), (&*"x".repeat(LONGEST), 2.0)]);
        assert_eq!((found.gpus, found.pressure), (vec![], None));
    }

    #[test]
    fn a_limit_makes_it_hot_and_a_senseless_one_does_not() {
        let hot = |line: &str| temperature(line).unwrap().hot;
        assert!(hot("90000 85000 - nvme") && hot("101000 - 100000 coretemp") && !hot("41000 65261850 - nvme") && !hot("41000 0 - nvme"));
    }

    #[test]
    fn an_answer_cut_short_is_no_answer() {
        assert!(parse(b"@rh t 1000 - - x\n", true).is_err());
        assert!(parse(b"@rh en", false).is_err());
        assert!(parse(b"welcome\n@rh g 1\n@rh p cpu\n@rh end\n", false).is_ok());
        assert!(!SCRIPT.contains(['\'', '\n', '!']) && !SCRIPT.contains("\\\\"));
    }
}
