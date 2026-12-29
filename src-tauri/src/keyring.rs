//! Where secrets are kept: the desktop's Secret Service, or Android's Keystore.

#[cfg(target_os = "android")]
pub use android_native_keyring_store::Store as Keyring;
#[cfg(not(target_os = "android"))]
pub use zbus_secret_service_keyring_store::Store as Keyring;
