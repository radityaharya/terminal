//! Keeps profiles, settings and, if the user wants, keys the same on several computers through
//! a private bucket. docs/sync.md is the format and its rules.

mod bucket;
mod engine;
mod format;
mod keys;
mod records;
mod secrets;
pub mod state;
mod way;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Why a sync stopped, with the names docs/sync.md gives them.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "bindings.ts")]
pub enum Code {
    Offline,
    Refused,
    Clock,
    NoBucket,
    BadAddress,
    BadCode,
    WrongPassphrase,
    VaultChanged,
    VaultGone,
    Damaged,
    NewerVersion,
    TooLarge,
    Busy,
    /// Something on this computer went wrong.
    Failed,
}
