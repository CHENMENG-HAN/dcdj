import * as protoLoader from "@grpc/proto-loader";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const protoPath = fileURLToPath(new URL("../../proto/music.proto", import.meta.url));

// Every RPC MusicClient calls by name. If the contract changes, this fails in CI before runtime.
const USED_BY_CLIENT = [
  "UpdateVoice",
  "LeaveVoice",
  "Play",
  "EnqueueTracks",
  "ClearQueue",
  "PlayQueued",
  "Pause",
  "Resume",
  "Skip",
  "Previous",
  "Stop",
  "GetQueue",
  "GetState",
  "Search",
  "Related",
  "GetSubtitles",
  "GetInfo",
  "SetLimits",
  "SetGuildOptions",
  "SetVolume",
  "SetLoop",
  "Shuffle",
  "RemoveTrack",
  "MoveTrack",
  "Seek",
  "Warm",
  "Prepare",
  "Resolve",
  "Events",
];

describe("proto contract", () => {
  const def = protoLoader.loadSync(protoPath, { keepCase: false, longs: Number, enums: String });
  const service = def["dcdj.music.v1.MusicService"] as unknown as Record<string, { responseStream: boolean }>;

  it("defines every RPC the bot calls", () => {
    expect(service).toBeDefined();
    for (const name of USED_BY_CLIENT) {
      expect(Object.keys(service), name).toContain(name);
    }
  });

  it("streams events and keeps everything else unary", () => {
    expect(service["Events"]?.responseStream).toBe(true);
    for (const name of USED_BY_CLIENT.filter((n) => n !== "Events")) {
      expect(service[name]?.responseStream, name).toBe(false);
    }
  });

  it("has the fields the client sends and reads for the M7 calls", () => {
    const fieldsOf = (name: string) =>
      (def[`dcdj.music.v1.${name}`] as unknown as { type: { field: { name: string }[] } }).type.field.map((f) => f.name);
    expect(fieldsOf("PlayRequest")).toContain("placement");
    expect(fieldsOf("EnqueueTracksRequest")).toEqual(expect.arrayContaining(["guildId", "tracks", "placement", "playlistTitle"]));
    expect(fieldsOf("ClearQueueResponse")).toContain("cleared");
    expect(fieldsOf("PlayQueuedRequest")).toEqual(expect.arrayContaining(["guildId", "position"]));
    expect(fieldsOf("TrackInfo")).toContain("searchQuery");
  });

  it("has the fields the client sends and reads for the M8 calls", () => {
    const fieldsOf = (name: string) =>
      (def[`dcdj.music.v1.${name}`] as unknown as { type: { field: { name: string }[] } }).type.field.map((f) => f.name);
    expect(fieldsOf("EnqueueTracksRequest")).toContain("startPositionMs");
    expect(fieldsOf("PreviousResponse")).toEqual(expect.arrayContaining(["track", "restarted"]));
  });

  it("has the fields the client sends and reads for the M9 calls", () => {
    const fieldsOf = (name: string) =>
      (def[`dcdj.music.v1.${name}`] as unknown as { type: { field: { name: string }[] } }).type.field.map((f) => f.name);
    expect(fieldsOf("RelatedRequest")).toEqual(expect.arrayContaining(["url", "limit"]));
    expect(fieldsOf("Limits")).toEqual(["maxQueue", "maxTrackDurationMs", "maxPlaylistTracks"]);
    expect(fieldsOf("ServerInfo")).toEqual(expect.arrayContaining(["version", "ytdlpVersion", "limits"]));
    expect(fieldsOf("SetGuildOptionsRequest")).toEqual(expect.arrayContaining(["guildId", "loudnorm"]));
    expect(fieldsOf("SearchResponse")).toContain("results");
  });

  it("has the fields the client sends and reads for GetSubtitles (M20)", () => {
    const fieldsOf = (name: string) =>
      (def[`dcdj.music.v1.${name}`] as unknown as { type: { field: { name: string }[] } }).type.field.map((f) => f.name);
    expect(fieldsOf("SubtitlesRequest")).toContain("url");
    expect(fieldsOf("SubtitleTrack")).toEqual(expect.arrayContaining(["lang", "name", "url", "ext"]));
    expect(fieldsOf("SubtitlesResponse")).toContain("tracks");
  });

  it("has the fields the client sends for the radio (M24)", () => {
    const fieldsOf = (name: string) =>
      (def[`dcdj.music.v1.${name}`] as unknown as { type: { field: { name: string }[] } }).type.field.map((f) => f.name);
    expect(fieldsOf("WarmRequest")).toContain("urls");
    expect(fieldsOf("ResolveRequest")).toEqual(expect.arrayContaining(["url", "limit", "background"]));
    expect(fieldsOf("EnqueueTracksRequest")).toContain("startTimeoutMs");
  });

  it("has the fields the client sends and reads for the music quiz (M25a)", () => {
    const fieldsOf = (name: string) =>
      (def[`dcdj.music.v1.${name}`] as unknown as { type: { field: { name: string }[] } }).type.field.map((f) => f.name);
    expect(fieldsOf("TrackInfo")).toEqual(expect.arrayContaining(["startPositionMs", "skipLeadingSilence", "openEarly"]));
    expect(fieldsOf("PrepareRequest")).toContain("urls");
    expect(fieldsOf("PreparedTrack")).toEqual(expect.arrayContaining(["url", "playable", "track"]));
    expect(fieldsOf("PrepareResponse")).toContain("tracks");
  });

  // Event kinds MusicClient/MusicEvent decode by field name; renaming one silently drops it.
  it("defines every event kind the bot handles", () => {
    const event = def["dcdj.music.v1.Event"] as unknown as { type: { field: { name: string }[] } };
    const fields = event.type.field.map((f) => f.name);
    for (const name of ["trackStarted", "trackEnded", "trackError", "queueEmpty", "stateChanged", "queueChanged"]) {
      expect(fields, name).toContain(name);
    }
  });
});
