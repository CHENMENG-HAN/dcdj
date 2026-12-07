# syntax=docker/dockerfile:1
# Build context is the repository root (the proto lives in ../proto):
#   docker build -f music-server/Dockerfile .

FROM rust:1-bookworm AS chef
RUN cargo install cargo-chef --locked
RUN apt-get update \
    && apt-get install -y --no-install-recommends cmake pkg-config libopus-dev \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# 1) Work out the dependency recipe so dependency compilation is cached between source edits.
FROM chef AS planner
COPY music-server ./music-server
COPY proto ./proto
WORKDIR /app/music-server
RUN cargo chef prepare --recipe-path recipe.json

# 2) Compile dependencies, then the server itself.
FROM chef AS builder
WORKDIR /app/music-server
COPY --from=planner /app/music-server/recipe.json recipe.json
RUN cargo chef cook --release --recipe-path recipe.json
COPY music-server ./
COPY proto ../proto
RUN cargo build --release --bin music-server

# 3) Runtime: yt-dlp (+ a JS runtime it needs for YouTube), ffmpeg (for /seek), libopus.
FROM debian:bookworm-slim AS runtime
ARG YTDLP_VERSION=2026.11.23
ARG DENO_VERSION=2.9.8
# Set by BuildKit to the platform being built (amd64 or arm64); picks the matching downloads below.
ARG TARGETARCH
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl unzip ffmpeg libopus0 \
    && rm -rf /var/lib/apt/lists/*
# yt-dlp lives in its own directory: `yt-dlp -U` writes `yt-dlp.new` next to the binary and renames
# it over, so the app user must own the directory as well as the file (not root-owned /usr/local/bin).
ENV PATH=/opt/yt-dlp:$PATH
RUN case "${TARGETARCH:-amd64}" in \
        amd64) ytdlp_asset=yt-dlp_linux; deno_arch=x86_64 ;; \
        arm64) ytdlp_asset=yt-dlp_linux_aarch64; deno_arch=aarch64 ;; \
        *) echo "unsupported architecture: ${TARGETARCH}" >&2; exit 1 ;; \
    esac \
    && mkdir -p /opt/yt-dlp \
    && curl -fsSL "https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}/${ytdlp_asset}" \
        -o /opt/yt-dlp/yt-dlp \
    && chmod 0755 /opt/yt-dlp/yt-dlp \
    && curl -fsSL "https://github.com/denoland/deno/releases/download/v${DENO_VERSION}/deno-${deno_arch}-unknown-linux-gnu.zip" \
        -o /tmp/deno.zip \
    && unzip -q /tmp/deno.zip -d /usr/local/bin \
    && rm /tmp/deno.zip \
    && yt-dlp --version && deno --version | head -n1

# Run unprivileged; the app user owns /opt/yt-dlp so the built-in `yt-dlp -U` self-update works.
RUN useradd --system --create-home --uid 10001 app \
    && chown -R app:app /opt/yt-dlp
# MUSIC_AUTH_TOKEN_FILE goes here: a volume shared with the bot (see docker-compose.yml).
RUN mkdir -p /secrets && chown app:app /secrets
USER app
WORKDIR /home/app

COPY --from=builder /app/music-server/target/release/music-server /usr/local/bin/music-server

ENV MUSIC_LISTEN_ADDR=0.0.0.0:50051
EXPOSE 50051
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
    CMD bash -c 'exec 3<>/dev/tcp/127.0.0.1/50051' || exit 1
CMD ["music-server"]
