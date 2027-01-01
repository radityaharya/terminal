//! Logging in with a Kerberos ticket. The system's own library does it, and is looked for only when
//! a server takes tickets, so that nobody has to install it.

use std::ffi::{CStr, c_int, c_void};
use std::ptr::{null, null_mut};
use std::sync::OnceLock;

use nix::libc;
use russh::{GssapiAuthenticator, GssapiStep, SendError};

/// Kerberos 5 as GSSAPI names it, and the same as SSH sends it.
const KERBEROS: [u8; 9] = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x12, 0x01, 0x02, 0x02];
const SERVICE: [u8; 10] = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x12, 0x01, 0x02, 0x01, 0x04];
const DELEGATE: u32 = 1;
const MUTUAL: u32 = 2;
const INTEGRITY: u32 = 32;
const INITIATE: c_int = 1;
const CONTINUE: u32 = 1;

pub(super) fn mechanism() -> Vec<u8> {
    [&[6, KERBEROS.len() as u8], &KERBEROS[..]].concat()
}

#[repr(C)]
struct Buffer {
    length: usize,
    value: *mut c_void,
}

impl Buffer {
    const EMPTY: Self = Self { length: 0, value: null_mut() };

    fn of(data: &[u8]) -> Self {
        Self { length: data.len(), value: data.as_ptr() as *mut c_void }
    }
}

#[repr(C)]
struct Oid {
    length: u32,
    elements: *const c_void,
}

type Handle = *mut c_void;

#[allow(clippy::type_complexity)]
struct Library {
    import_name: unsafe extern "C" fn(*mut u32, *const Buffer, *const Oid, *mut Handle) -> u32,
    acquire: unsafe extern "C" fn(*mut u32, Handle, u32, *const c_void, c_int, *mut Handle, *mut *mut c_void, *mut u32) -> u32,
    init: unsafe extern "C" fn(*mut u32, Handle, *mut Handle, Handle, *const Oid, u32, u32, *const c_void, *const Buffer, *mut *const Oid, *mut Buffer, *mut u32, *mut u32) -> u32,
    get_mic: unsafe extern "C" fn(*mut u32, Handle, u32, *const Buffer, *mut Buffer) -> u32,
    release_buffer: unsafe extern "C" fn(*mut u32, *mut Buffer) -> u32,
    release_name: unsafe extern "C" fn(*mut u32, *mut Handle) -> u32,
    release_cred: unsafe extern "C" fn(*mut u32, *mut Handle) -> u32,
    delete: unsafe extern "C" fn(*mut u32, *mut Handle, *mut Buffer) -> u32,
}

fn library() -> Option<&'static Library> {
    static FOUND: OnceLock<Option<Library>> = OnceLock::new();
    let load = || {
        // SAFETY: the library is never unloaded, and each function has the type that its C header gives it.
        unsafe {
            let library = libc::dlopen(c"libgssapi_krb5.so.2".as_ptr(), libc::RTLD_NOW | libc::RTLD_LOCAL);
            if library.is_null() {
                return None;
            }
            let find = |name: &CStr| Some(libc::dlsym(library, name.as_ptr())).filter(|found| !found.is_null());
            Some(Library {
                import_name: std::mem::transmute::<*mut c_void, _>(find(c"gss_import_name")?),
                acquire: std::mem::transmute::<*mut c_void, _>(find(c"gss_acquire_cred")?),
                init: std::mem::transmute::<*mut c_void, _>(find(c"gss_init_sec_context")?),
                get_mic: std::mem::transmute::<*mut c_void, _>(find(c"gss_get_mic")?),
                release_buffer: std::mem::transmute::<*mut c_void, _>(find(c"gss_release_buffer")?),
                release_name: std::mem::transmute::<*mut c_void, _>(find(c"gss_release_name")?),
                release_cred: std::mem::transmute::<*mut c_void, _>(find(c"gss_release_cred")?),
                delete: std::mem::transmute::<*mut c_void, _>(find(c"gss_delete_sec_context")?),
            })
        }
    };
    FOUND.get_or_init(load).as_ref()
}

struct Context {
    library: &'static Library,
    name: Handle,
    context: Handle,
    flags: u32,
}

// SAFETY: GSSAPI lets a context be used from any thread, one at a time.
unsafe impl Send for Context {}

impl Drop for Context {
    fn drop(&mut self) {
        let mut minor = 0;
        // SAFETY: both are ours, and a null one is left alone.
        unsafe {
            (self.library.delete)(&mut minor, &mut self.context, null_mut());
            (self.library.release_name)(&mut minor, &mut self.name);
        }
    }
}

impl Context {
    /// `None` without a ticket.
    fn new(host: &str, delegate: bool) -> Option<Self> {
        let library = library()?;
        let mut minor = 0;
        let mut ticket = null_mut();
        // SAFETY: all pointers are to values that outlive the calls.
        unsafe {
            if (library.acquire)(&mut minor, null_mut(), 0, null(), INITIATE, &mut ticket, null_mut(), null_mut()) != 0 {
                return None;
            }
            (library.release_cred)(&mut minor, &mut ticket);
            let service = format!("host@{host}");
            let kind = Oid { length: SERVICE.len() as u32, elements: SERVICE.as_ptr().cast() };
            let mut name = null_mut();
            if (library.import_name)(&mut minor, &Buffer::of(service.as_bytes()), &kind, &mut name) != 0 {
                return None;
            }
            let flags = MUTUAL | INTEGRITY | if delegate { DELEGATE } else { 0 };
            Some(Self { library, name, context: null_mut(), flags })
        }
    }

    /// What a call gave, which is then given back.
    fn take(&self, mut buffer: Buffer) -> Vec<u8> {
        if buffer.value.is_null() {
            return Vec::new();
        }
        let mut minor = 0;
        // SAFETY: the library filled the buffer, and it isn't used after it was given back.
        unsafe {
            let data = std::slice::from_raw_parts(buffer.value.cast::<u8>(), buffer.length).to_vec();
            (self.library.release_buffer)(&mut minor, &mut buffer);
            data
        }
    }

    fn step(&mut self, token: &[u8], sign: &[u8]) -> Result<GssapiStep, Failed> {
        let (mut minor, mut given) = (0, 0);
        let mut out = Buffer::EMPTY;
        let kind = Oid { length: KERBEROS.len() as u32, elements: KERBEROS.as_ptr().cast() };
        // SAFETY: all pointers are to values that outlive the call.
        let status = unsafe {
            (self.library.init)(&mut minor, null_mut(), &mut self.context, self.name, &kind, self.flags, 0, null(), &Buffer::of(token), null_mut(), &mut out, &mut given, null_mut())
        };
        let token = self.take(out);
        match status {
            CONTINUE => Ok(GssapiStep::Continue { token }),
            0 if given & (MUTUAL | INTEGRITY) == MUTUAL | INTEGRITY => {
                let mut signed = Buffer::EMPTY;
                // SAFETY: as above, and the context is established.
                if unsafe { (self.library.get_mic)(&mut minor, self.context, 0, &Buffer::of(sign), &mut signed) } != 0 {
                    return Err(Failed);
                }
                Ok(GssapiStep::Complete { token: Some(token).filter(|token| !token.is_empty()), mic: Some(self.take(signed)) })
            }
            _ => Err(Failed),
        }
    }
}

#[derive(Debug)]
pub(super) struct Failed;

impl From<SendError> for Failed {
    fn from(_: SendError) -> Self {
        Self
    }
}

pub(super) struct Kerberos(Option<Context>);

impl Kerberos {
    pub async fn new(host: &str, delegate: bool) -> Option<Self> {
        let host = host.to_owned();
        // The library reads files and asks the network.
        let context = tokio::task::spawn_blocking(move || Context::new(&host, delegate)).await.ok()??;
        Some(Self(Some(context)))
    }
}

impl GssapiAuthenticator for Kerberos {
    type Error = Failed;

    async fn gssapi_step(&mut self, selected: Option<Vec<u8>>, token: Option<Vec<u8>>, sign: Vec<u8>) -> Result<GssapiStep, Failed> {
        if selected.is_some_and(|selected| selected != mechanism()) {
            return Err(Failed);
        }
        let mut context = self.0.take().ok_or(Failed)?;
        let (context, step) = tokio::task::spawn_blocking(move || {
            let step = context.step(&token.unwrap_or_default(), &sign);
            (context, step)
        })
        .await
        .map_err(|_| Failed)?;
        self.0 = Some(context);
        step
    }
}
