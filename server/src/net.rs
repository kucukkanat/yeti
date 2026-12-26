//! Connections to the outside, and randomness.
use crate::Result;
use ring::rand::{SecureRandom, SystemRandom};
use rustls::client::Resumption;
use rustls::pki_types::ServerName;
use rustls::{ClientConfig, RootCertStore};
use std::pin::Pin;
use std::sync::Arc;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpStream;
use tokio_rustls::TlsConnector;
use url::Url;

pub trait Io: AsyncRead + AsyncWrite {}
impl<T: AsyncRead + AsyncWrite> Io for T {}
pub type Stream = Pin<Box<dyn Io>>;

pub struct Net {
    tls: TlsConnector,
}
impl Net {
    // Ring is smaller than what rustls would rather use; it is what signs and encrypts here too.
    #[allow(deprecated)]
    pub fn new() -> Net {
        let mut config = ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider())).with_safe_default_protocol_versions().unwrap().with_root_certificates(RootCertStore::from_iter(webpki_roots::TLS_SERVER_ROOTS.iter().cloned())).with_no_client_auth();
        config.resumption = Resumption::in_memory_sessions(8);
        Net { tls: Arc::new(config).into() }
    }
    /// Encrypted, unless the address says otherwise; whoever calls has checked whether it may.
    pub async fn connect(&self, u: &Url) -> Result<Stream> {
        let host = u.host_str().ok_or("No host")?;
        let tcp = TcpStream::connect((host, u.port_or_known_default().ok_or("No port")?)).await?;
        tcp.set_nodelay(true)?;
        Ok(match u.scheme() {
            "wss" | "https" => Box::pin(self.tls.connect(ServerName::try_from(host.to_owned())?, tcp).await?),
            _ => Box::pin(tcp),
        })
    }
}

pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut b = [0; N];
    SystemRandom::new().fill(&mut b).expect("randomness");
    b
}
/// From 0 to 1.
pub fn random() -> f64 {
    f64::from(u32::from_le_bytes(random_bytes())) / f64::from(u32::MAX)
}
