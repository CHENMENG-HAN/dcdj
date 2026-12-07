//! gRPC surface: maps requests onto `Music` and errors onto gRPC status codes.
use std::{pin::Pin, sync::Arc};

use tokio_stream::{wrappers::BroadcastStream, Stream, StreamExt};
use tonic::{Request, Response, Status};
use tracing::warn;

use crate::{
    pb::{self, music_service_server::MusicService},
    player::{Music, PlayOutcome, PlayerError},
    queue::Placement,
    source::{SearchHit, SourceError, MAX_WARM_URLS},
};

pub struct Service {
    pub music: Arc<Music>,
}

fn status(e: PlayerError) -> Status {
    match e {
        PlayerError::InvalidId(_) => Status::invalid_argument(e.to_string()),
        PlayerError::NotConnected => Status::failed_precondition(e.to_string()),
        PlayerError::QueueFull => Status::resource_exhausted(e.to_string()),
        PlayerError::NothingPlaying => Status::failed_precondition(e.to_string()),
        PlayerError::Voice | PlayerError::Stream => Status::unavailable(e.to_string()),
        PlayerError::OutOfRange(_) => Status::out_of_range(e.to_string()),
        PlayerError::InvalidArgument(_) => Status::invalid_argument(e.to_string()),
        PlayerError::Source(SourceError::NotFound) => Status::not_found(e.to_string()),
        PlayerError::Source(SourceError::Live | SourceError::TooLong) => {
            Status::invalid_argument(e.to_string())
        }
        PlayerError::Source(SourceError::Failed | SourceError::Blocked) => Status::unavailable(e.to_string()),
    }
}

fn placement(raw: i32) -> Result<Placement, Status> {
    pb::Placement::try_from(raw).map(Placement::from).map_err(|_| Status::invalid_argument("unknown placement"))
}

fn play_response(out: PlayOutcome) -> pb::PlayResponse {
    pb::PlayResponse {
        track: Some((&out.first).into()),
        position: out.position,
        added: out.added,
        skipped: out.skipped,
        playlist_title: out.playlist_title.unwrap_or_default(),
    }
}

fn search_result(h: SearchHit) -> pb::SearchResult {
    pb::SearchResult {
        id: h.id,
        title: h.title,
        url: h.url,
        duration_ms: h.duration_ms,
        channel: h.channel,
        thumbnail_url: h.thumbnail_url.unwrap_or_default(),
    }
}

type EventStream = Pin<Box<dyn Stream<Item = Result<pb::Event, Status>> + Send>>;

#[tonic::async_trait]
impl MusicService for Service {
    async fn update_voice(&self, req: Request<pb::UpdateVoiceRequest>) -> Result<Response<pb::Empty>, Status> {
        self.music.update_voice(req.into_inner()).await.map_err(status)?;
        Ok(Response::new(pb::Empty {}))
    }

    async fn leave_voice(&self, req: Request<pb::GuildRequest>) -> Result<Response<pb::Empty>, Status> {
        self.music.leave_voice(&req.into_inner().guild_id).await.map_err(status)?;
        Ok(Response::new(pb::Empty {}))
    }

    async fn play(&self, req: Request<pb::PlayRequest>) -> Result<Response<pb::PlayResponse>, Status> {
        let r = req.into_inner();
        if r.query.trim().is_empty() {
            return Err(Status::invalid_argument("query is empty"));
        }
        let placement = placement(r.placement)?;
        let out = self.music.play(&r.guild_id, r.query.trim(), &r.requested_by, placement).await.map_err(status)?;
        Ok(Response::new(play_response(out)))
    }

    async fn enqueue_tracks(
        &self,
        req: Request<pb::EnqueueTracksRequest>,
    ) -> Result<Response<pb::PlayResponse>, Status> {
        let r = req.into_inner();
        let placement = placement(r.placement)?;
        let out =
            self.music
            .enqueue_tracks(&r.guild_id, &r.tracks, placement, &r.playlist_title, r.start_position_ms, r.start_timeout_ms)
            .await
            .map_err(status)?;
        Ok(Response::new(play_response(out)))
    }

    async fn clear_queue(&self, req: Request<pb::GuildRequest>) -> Result<Response<pb::ClearQueueResponse>, Status> {
        let cleared = self.music.clear_queue(&req.into_inner().guild_id).await.map_err(status)?;
        Ok(Response::new(pb::ClearQueueResponse { cleared: cleared.iter().map(Into::into).collect() }))
    }

    async fn play_queued(
        &self,
        req: Request<pb::PlayQueuedRequest>,
    ) -> Result<Response<pb::PlayQueuedResponse>, Status> {
        let r = req.into_inner();
        let track = self.music.play_queued(&r.guild_id, r.position).await.map_err(status)?;
        Ok(Response::new(pb::PlayQueuedResponse { track: Some((&track).into()) }))
    }

    async fn pause(&self, req: Request<pb::GuildRequest>) -> Result<Response<pb::Empty>, Status> {
        self.music.set_paused(&req.into_inner().guild_id, true).await.map_err(status)?;
        Ok(Response::new(pb::Empty {}))
    }

    async fn resume(&self, req: Request<pb::GuildRequest>) -> Result<Response<pb::Empty>, Status> {
        self.music.set_paused(&req.into_inner().guild_id, false).await.map_err(status)?;
        Ok(Response::new(pb::Empty {}))
    }

    async fn skip(&self, req: Request<pb::GuildRequest>) -> Result<Response<pb::SkipResponse>, Status> {
        let skipped = self.music.skip(&req.into_inner().guild_id).await.map_err(status)?;
        Ok(Response::new(pb::SkipResponse { skipped: skipped.as_ref().map(Into::into) }))
    }

    async fn previous(&self, req: Request<pb::GuildRequest>) -> Result<Response<pb::PreviousResponse>, Status> {
        let out = self.music.previous(&req.into_inner().guild_id).await.map_err(status)?;
        Ok(Response::new(pb::PreviousResponse { track: Some((&out.track).into()), restarted: out.restarted }))
    }

    async fn stop(&self, req: Request<pb::GuildRequest>) -> Result<Response<pb::Empty>, Status> {
        self.music.stop(&req.into_inner().guild_id).await.map_err(status)?;
        Ok(Response::new(pb::Empty {}))
    }

    async fn get_queue(&self, req: Request<pb::GuildRequest>) -> Result<Response<pb::QueueSnapshot>, Status> {
        let snap = self.music.queue(&req.into_inner().guild_id).await.map_err(status)?;
        Ok(Response::new(snap))
    }

    async fn set_volume(&self, req: Request<pb::SetVolumeRequest>) -> Result<Response<pb::Empty>, Status> {
        let r = req.into_inner();
        self.music.set_volume(&r.guild_id, r.volume).await.map_err(status)?;
        Ok(Response::new(pb::Empty {}))
    }

    async fn set_loop(&self, req: Request<pb::SetLoopRequest>) -> Result<Response<pb::Empty>, Status> {
        let r = req.into_inner();
        let mode = pb::LoopMode::try_from(r.mode).map_err(|_| Status::invalid_argument("unknown loop mode"))?;
        self.music.set_loop(&r.guild_id, mode).await.map_err(status)?;
        Ok(Response::new(pb::Empty {}))
    }

    async fn shuffle(&self, req: Request<pb::GuildRequest>) -> Result<Response<pb::Empty>, Status> {
        self.music.shuffle(&req.into_inner().guild_id).await.map_err(status)?;
        Ok(Response::new(pb::Empty {}))
    }

    async fn remove_track(
        &self,
        req: Request<pb::RemoveTrackRequest>,
    ) -> Result<Response<pb::RemoveTrackResponse>, Status> {
        let r = req.into_inner();
        let removed = self.music.remove(&r.guild_id, r.position).await.map_err(status)?;
        Ok(Response::new(pb::RemoveTrackResponse { removed: Some((&removed).into()) }))
    }

    async fn move_track(
        &self,
        req: Request<pb::MoveTrackRequest>,
    ) -> Result<Response<pb::MoveTrackResponse>, Status> {
        let r = req.into_inner();
        let moved = self.music.move_track(&r.guild_id, r.from, r.to).await.map_err(status)?;
        Ok(Response::new(pb::MoveTrackResponse { moved: Some((&moved).into()) }))
    }

    async fn seek(&self, req: Request<pb::SeekRequest>) -> Result<Response<pb::Empty>, Status> {
        let r = req.into_inner();
        self.music.seek(&r.guild_id, r.position_ms).await.map_err(status)?;
        Ok(Response::new(pb::Empty {}))
    }

    async fn search(&self, req: Request<pb::SearchRequest>) -> Result<Response<pb::SearchResponse>, Status> {
        let r = req.into_inner();
        if r.query.trim().is_empty() {
            return Err(Status::invalid_argument("query is empty"));
        }
        let hits = self.music.search(&r.query, r.limit as usize).await.map_err(status)?;
        Ok(Response::new(pb::SearchResponse { results: hits.into_iter().map(search_result).collect() }))
    }

    async fn related(&self, req: Request<pb::RelatedRequest>) -> Result<Response<pb::SearchResponse>, Status> {
        let r = req.into_inner();
        let hits = self.music.related(&r.url, r.limit as usize).await.map_err(status)?;
        Ok(Response::new(pb::SearchResponse { results: hits.into_iter().map(search_result).collect() }))
    }

    async fn resolve(&self, req: Request<pb::ResolveRequest>) -> Result<Response<pb::ResolveResponse>, Status> {
        let r = req.into_inner();
        let out = self.music.resolve(r.url.trim(), r.limit as usize, r.background).await.map_err(status)?;
        Ok(Response::new(pb::ResolveResponse {
            tracks: out.tracks,
            playlist_title: out.playlist_title.unwrap_or_default(),
            skipped: out.skipped,
        }))
    }

    async fn warm(&self, req: Request<pb::WarmRequest>) -> Result<Response<pb::Empty>, Status> {
        let mut urls = req.into_inner().urls;
        urls.truncate(MAX_WARM_URLS);
        self.music.warm(urls);
        Ok(Response::new(pb::Empty {}))
    }

    async fn prepare(&self, req: Request<pb::PrepareRequest>) -> Result<Response<pb::PrepareResponse>, Status> {
        let tracks = self.music.prepare(req.into_inner().urls).await.map_err(status)?;
        Ok(Response::new(pb::PrepareResponse { tracks }))
    }

    async fn get_subtitles(
        &self,
        req: Request<pb::SubtitlesRequest>,
    ) -> Result<Response<pb::SubtitlesResponse>, Status> {
        let r = req.into_inner();
        let tracks = self.music.subtitles(r.url.trim()).await.map_err(status)?;
        Ok(Response::new(pb::SubtitlesResponse {
            tracks: tracks
                .into_iter()
                .map(|t| pb::SubtitleTrack { lang: t.lang, name: t.name, url: t.url, ext: t.ext })
                .collect(),
        }))
    }

    async fn get_info(&self, _req: Request<pb::Empty>) -> Result<Response<pb::ServerInfo>, Status> {
        let l = self.music.limits();
        Ok(Response::new(pb::ServerInfo {
            version: env!("CARGO_PKG_VERSION").to_string(),
            ytdlp_version: self.music.ytdlp_version(),
            limits: Some(pb::Limits {
                max_queue: u32::try_from(l.max_queue).unwrap_or(u32::MAX),
                max_track_duration_ms: u64::try_from(l.max_track_duration.as_millis()).unwrap_or(u64::MAX),
                max_playlist_tracks: u32::try_from(l.max_playlist_tracks).unwrap_or(u32::MAX),
            }),
        }))
    }

    async fn set_limits(&self, req: Request<pb::Limits>) -> Result<Response<pb::Empty>, Status> {
        self.music.set_limits(&req.into_inner()).map_err(status)?;
        Ok(Response::new(pb::Empty {}))
    }

    async fn set_guild_options(
        &self,
        req: Request<pb::SetGuildOptionsRequest>,
    ) -> Result<Response<pb::Empty>, Status> {
        let r = req.into_inner();
        self.music.set_guild_options(&r.guild_id, r.loudnorm).await.map_err(status)?;
        Ok(Response::new(pb::Empty {}))
    }

    async fn get_state(&self, _req: Request<pb::Empty>) -> Result<Response<pb::ServerState>, Status> {
        Ok(Response::new(self.music.state().await))
    }

    type EventsStream = EventStream;

    async fn events(&self, _req: Request<pb::Empty>) -> Result<Response<Self::EventsStream>, Status> {
        let stream = BroadcastStream::new(self.music.subscribe()).filter_map(|item| match item {
            Ok(ev) => Some(Ok(ev)),
            Err(e) => {
                // Lagged: the client missed events and can detect it via `seq` gaps.
                warn!(error = %e, "event subscriber lagged");
                None
            }
        });
        Ok(Response::new(Box::pin(stream)))
    }
}

/// Constant-time-ish bearer token check.
pub fn auth_interceptor(token: String) -> impl Fn(Request<()>) -> Result<Request<()>, Status> + Clone {
    let expected = format!("Bearer {token}");
    move |req: Request<()>| {
        let provided = req.metadata().get("authorization").and_then(|v| v.to_str().ok()).unwrap_or("");
        if provided.len() == expected.len()
            && provided.bytes().zip(expected.bytes()).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0
        {
            Ok(req)
        } else {
            Err(Status::unauthenticated("invalid or missing token"))
        }
    }
}
