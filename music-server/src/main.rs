mod config;
mod cookies;
mod player;
mod queue;
mod service;
mod source;
mod thumbnail;

pub mod pb {
    tonic::include_proto!("dcdj.music.v1");
}

use tonic::transport::Server;
use tracing::info;
use tracing_subscriber::EnvFilter;

use crate::{
    config::Config,
    pb::music_service_server::MusicServiceServer,
    player::Music,
    service::{auth_interceptor, Service},
};

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .json()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")))
        .init();

    let cfg = match Config::load() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("configuration error: {e}");
            std::process::exit(2);
        }
    };
    let addr = cfg.listen_addr;
    let token = cfg.auth_token.clone();
    cookies::remove_stale_copies(&std::env::temp_dir());
    let music = Music::new(cfg);
    music.spawn_ytdlp_updater();
    let service = Service { music };

    info!(%addr, "music server listening");
    Server::builder()
        .add_service(MusicServiceServer::with_interceptor(service, auth_interceptor(token)))
        .serve_with_shutdown(addr, async {
            let _ = tokio::signal::ctrl_c().await;
            info!("shutting down");
        })
        .await
        .expect("grpc server failed");
}
