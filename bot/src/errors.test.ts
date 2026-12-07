import { status } from "@grpc/grpc-js";
import { describe, expect, it } from "vitest";
import { httpStatusFor, isNotConnected, userMessage } from "./errors.js";
import { messages } from "./messages.js";
import { SpotifyError } from "./spotify.js";

const msg = messages("zh-TW");

describe("userMessage", () => {
  it("maps source errors to friendly text without leaking details", () => {
    expect(userMessage({ code: status.NOT_FOUND, details: "no results found" }, "zh-TW")).toBe(msg.errors.notFound);
    expect(userMessage({ code: status.INVALID_ARGUMENT, details: "live streams are not supported" }, "zh-TW")).toBe(
      msg.errors.live,
    );
    expect(userMessage({ code: status.INVALID_ARGUMENT, details: "track is too long" }, "zh-TW")).toBe(
      msg.errors.tooLong,
    );
    expect(userMessage({ code: status.RESOURCE_EXHAUSTED, details: "queue is full" }, "zh-TW")).toBe(msg.errors.queueFull);
    expect(userMessage({ code: status.UNAVAILABLE, details: "connect ECONNREFUSED 127.0.0.1" }, "zh-TW")).toBe(
      msg.errors.unavailable,
    );
  });

  it("answers in English for the en locale", () => {
    expect(userMessage({ code: status.NOT_FOUND, details: "no results found" }, "en")).toBe(messages("en").errors.notFound);
    expect(userMessage({ code: status.NOT_FOUND }, "en")).not.toBe(msg.errors.notFound);
  });

  it("maps Spotify errors to localized messages and HTTP statuses", () => {
    expect(userMessage(new SpotifyError("not_found", "HTTP 404"), "zh-TW")).toBe(msg.errors.notFound);
    expect(userMessage(new SpotifyError("failed", "HTTP 500"), "zh-TW")).toBe(msg.errors.spotifyFailed);
    expect(userMessage(new SpotifyError("failed", "HTTP 500"), "en")).toBe(messages("en").errors.spotifyFailed);
    expect(httpStatusFor(new SpotifyError("not_found", "x"))).toBe(404);
    expect(httpStatusFor(new SpotifyError("failed", "x"))).toBe(502);
  });

  it("falls back to a generic message for unknown errors", () => {
    expect(userMessage(new Error("boom"), "zh-TW")).toBe(msg.genericError);
  });

  it("detects a lost voice connection", () => {
    expect(
      isNotConnected({ code: status.FAILED_PRECONDITION, details: "not connected to a voice channel" }),
    ).toBe(true);
    expect(isNotConnected({ code: status.FAILED_PRECONDITION, details: "nothing is playing" })).toBe(false);
  });
});
