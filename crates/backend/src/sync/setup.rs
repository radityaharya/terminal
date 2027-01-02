//! Starts sync, and draws the code that sets up another computer.

use std::sync::Arc;

use qrcode::{EcLevel, QrCode};
use serde::Serialize;
use ts_rs::TS;

use super::bucket::Bucket;
use super::secrets::System;
use super::service::{News, Parts, Service, Trouble};
use crate::config::{Saved, home};

/// Where everything is in the bucket. Only a test build can be told another place.
fn prefix() -> String {
    #[cfg(debug_assertions)]
    if let Ok(prefix) = std::env::var("TERMINAL_SYNC_TEST_PREFIX") {
        assert!(prefix.starts_with("test-") && prefix.ends_with('/'), "a test has its own folder");
        return prefix;
    }
    "v1/".into()
}

pub fn start(saved: Arc<Saved>, tell: impl Fn(News) + Send + Sync + 'static) -> Arc<Service> {
    let service = Arc::new(Service::new(Parts {
        saved,
        secrets: Box::new(System),
        connect: Box::new(|credentials| Ok(Arc::new(Bucket::new(credentials)?))),
        prefix: prefix(),
        home: home(),
        tell: Box::new(tell),
    }));
    let runner = service.clone();
    std::thread::spawn(move || runner.keep_going());
    service
}

#[derive(Debug, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct SetupCode {
    pub text: String,
    /// The QR code's dark squares as an SVG path, and how many there are in a row.
    pub path: String,
    pub size: usize,
}

fn drawn(text: &str) -> Option<(String, usize)> {
    let code = QrCode::with_error_correction_level(text, EcLevel::M).ok()?;
    let size = code.width();
    let dark = code.to_colors().into_iter().enumerate().filter(|(_, color)| *color == qrcode::Color::Dark);
    let path = dark.map(|(at, _)| format!("M{} {}h1v1h-1z", at % size, at / size)).collect();
    Some((path, size))
}

pub fn setup_code(sync: &Service) -> Result<SetupCode, Trouble> {
    let text = sync.setup_code()?;
    let (path, size) = drawn(&text).ok_or_else(|| "The setup code is too long for a QR code.".to_string())?;
    Ok(SetupCode { text: text.to_string(), path, size })
}
