import { status } from "@grpc/grpc-js";
import { type Locale, messages } from "./messages.js";
import { SpotifyError } from "./spotify.js";

interface GrpcLikeError {
  code?: number;
  details?: string;
}

/** Translate a failed music-server call into a user-safe message. Details stay in logs. */
export function userMessage(err: unknown, locale: Locale): string {
  const msg = messages(locale);
  if (err instanceof SpotifyError) return err.kind === "not_found" ? msg.errors.notFound : msg.errors.spotifyFailed;
  const e = err as GrpcLikeError;
  const details = e?.details ?? "";
  switch (e?.code) {
    case status.NOT_FOUND:
      return msg.errors.notFound;
    case status.INVALID_ARGUMENT:
      if (details.includes("live")) return msg.errors.live;
      if (details.includes("too long")) return msg.errors.tooLong;
      return msg.genericError;
    case status.OUT_OF_RANGE:
      if (details.includes("volume")) return msg.errors.badVolume;
      if (details.includes("past the end")) return msg.errors.seekPastEnd;
      return msg.errors.noSuchPosition;
    case status.RESOURCE_EXHAUSTED:
      return msg.errors.queueFull;
    case status.FAILED_PRECONDITION:
      return details.includes("nothing is playing") ? msg.notPlaying : msg.joinFailed;
    case status.UNAVAILABLE:
    case status.DEADLINE_EXCEEDED:
      return msg.errors.unavailable;
    default:
      return msg.genericError;
  }
}

export function isNotConnected(err: unknown): boolean {
  const e = err as GrpcLikeError;
  return e?.code === status.FAILED_PRECONDITION && (e.details ?? "").includes("voice");
}

/** HTTP status for a failed music-server call, used by the web API. */
export function httpStatusFor(err: unknown): number {
  if (err instanceof SpotifyError) return err.kind === "not_found" ? 404 : 502;
  switch ((err as GrpcLikeError)?.code) {
    case status.NOT_FOUND:
      return 404;
    case status.INVALID_ARGUMENT:
    case status.OUT_OF_RANGE:
      return 400;
    case status.RESOURCE_EXHAUSTED:
    case status.FAILED_PRECONDITION:
      return 409;
    case status.UNAVAILABLE:
    case status.DEADLINE_EXCEEDED:
      return 503;
    default:
      return 500;
  }
}
