//! Where secrets are kept: the desktop's Secret Service, or Android's Keystore.

#[cfg(target_os = "android")]
pub use android_native_keyring_store::Store as Keyring;
#[cfg(not(target_os = "android"))]
pub use desktop::{Keyring, name_after};

#[cfg(not(target_os = "android"))]
mod desktop {
    use std::any::Any;
    use std::collections::HashMap;
    use std::sync::{Arc, OnceLock};

    use keyring_core::{Entry, Result, api::CredentialStoreApi};
    use zbus_secret_service_keyring_store::Store;

    /// What the names of this app's secrets begin with.
    const USUAL: &str = "app.terminal";
    static OWN: OnceLock<String> = OnceLock::new();

    /// Gives this process secrets of its own, apart from those of the app with this identifier's
    /// usual name. To be called before any is read.
    pub fn name_after(app: &str) {
        let _ = OWN.set(app.into());
    }

    fn named(service: &str, own: Option<&String>) -> String {
        match (own, service.strip_prefix(USUAL)) {
            (Some(own), Some(rest)) => format!("{own}{rest}"),
            _ => service.into(),
        }
    }

    pub struct Keyring(Arc<Store>);

    impl Keyring {
        pub fn new() -> Result<Self> {
            Store::new().map(Self)
        }
    }

    impl CredentialStoreApi for Keyring {
        fn vendor(&self) -> String {
            self.0.vendor()
        }

        fn id(&self) -> String {
            self.0.id()
        }

        fn build(&self, service: &str, user: &str, modifiers: Option<&HashMap<&str, &str>>) -> Result<Entry> {
            self.0.build(&named(service, OWN.get()), user, modifiers)
        }

        fn as_any(&self) -> &dyn Any {
            self
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn another_app_has_secrets_of_its_own() {
            let own = "app.terminal.gpui".to_string();
            assert_eq!(named("app.terminal", None), "app.terminal");
            assert_eq!(named("app.terminal.sudo", None), "app.terminal.sudo");
            assert_eq!(named("app.terminal", Some(&own)), "app.terminal.gpui");
            assert_eq!(named("app.terminal.sync", Some(&own)), "app.terminal.gpui.sync");
        }
    }
}
