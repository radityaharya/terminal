//! Keeps the app to one process: a second start hands over what it was asked to open.

use gtk::gio::prelude::*;
use gtk::gio::{self, BusNameOwnerFlags, BusType, Cancellable, DBusCallFlags, DBusConnection, DBusNodeInfo};
use gtk::glib::{self, VariantTy};

const INTERFACE: &str = "org.SingleInstance.DBus";
const METHOD: &str = "ExecuteCallback";
const XML: &str = "<node><interface name=\"org.SingleInstance.DBus\"><method name=\"ExecuteCallback\">\
    <arg type=\"as\" direction=\"in\"/><arg type=\"s\" direction=\"in\"/></method></interface></node>";
const TIMEOUT_MS: i32 = 10_000;
const ALREADY_THERE: u32 = 3;

type Asked = (Vec<String>, String);

/// True when another process is there already and took over `asked`. Otherwise this is the one,
/// and `again` hears of every later start. Without a session bus each start has its own window.
pub fn hand_over(id: &str, asked: &Asked, again: impl Fn(Asked) + 'static) -> Result<bool, glib::Error> {
    let Ok(bus) = gio::bus_get_sync(BusType::Session, Cancellable::NONE) else { return Ok(false) };
    claim(&bus, id, asked, again)
}

fn claim(bus: &DBusConnection, id: &str, asked: &Asked, again: impl Fn(Asked) + 'static) -> Result<bool, glib::Error> {
    let name = format!("{id}.SingleInstance");
    let path = format!("/{}", name.replace('.', "/").replace('-', "_"));
    let node = DBusNodeInfo::for_xml(XML)?;
    let interface = node.lookup_interface(INTERFACE).expect("it is in the text above");
    // Before the name, so whoever finds the name finds this too.
    let object = bus
        .register_object(&path, &interface)
        .method_call(move |_, _, _, _, _, asked, invocation| {
            if let Some(asked) = asked.get::<Asked>() {
                again(asked);
            }
            invocation.return_value(None);
        })
        .build()?;
    let flags = BusNameOwnerFlags::DO_NOT_QUEUE.bits();
    let answer = bus.call_sync(
        Some("org.freedesktop.DBus"),
        "/org/freedesktop/DBus",
        "org.freedesktop.DBus",
        "RequestName",
        Some(&(&name, flags).to_variant()),
        Some(VariantTy::new("(u)").expect("it is a type")),
        DBusCallFlags::NONE,
        TIMEOUT_MS,
        Cancellable::NONE,
    )?;
    if answer.get::<(u32,)>() != Some((ALREADY_THERE,)) {
        return Ok(false);
    }
    let _ = bus.unregister_object(object);
    bus.call_sync(Some(&name), &path, INTERFACE, METHOD, Some(&asked.to_variant()), None, DBusCallFlags::NONE, TIMEOUT_MS, Cancellable::NONE)?;
    Ok(true)
}
