//! How every HTTP client of the app is started.

use reqwest::ClientBuilder;

#[cfg(not(target_os = "android"))]
pub fn client() -> ClientBuilder {
    reqwest::Client::builder()
}

/// Android's own certificate checks need code on the Java side, without which building a client
/// fails. So the certificates that browsers trust come along with the app.
#[cfg(target_os = "android")]
pub fn client() -> ClientBuilder {
    let roots = webpki_root_certs::TLS_SERVER_ROOT_CERTS.iter();
    reqwest::Client::builder().tls_certs_only(roots.filter_map(|der| reqwest::Certificate::from_der(der).ok()))
}
