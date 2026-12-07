import { describe, expect, it, vi } from "vitest";
import type { TrackInfo } from "./musicClient.js";
import { ClearUndoStore, restoreCleared, UNDO_TTL_MS } from "./undoStore.js";

const track = (id: string): TrackInfo => ({ id, title: id, url: `https://y/${id}`, durationMs: 1, requestedBy: "u", thumbnailUrl: "", searchQuery: "q" });

describe("ClearUndoStore", () => {
  it("hands out a random opaque token and returns the batch once", () => {
    const store = new ClearUndoStore();
    const a = store.save("g", [track("a")]);
    const b = new ClearUndoStore().save("g", [track("a")]);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(a).not.toBe(b);
    expect(store.take("g", a)?.tracks).toEqual([track("a")]);
    expect(store.take("g", a)).toBeNull();
  });

  it("rejects a wrong token without consuming the batch", () => {
    const store = new ClearUndoStore();
    const token = store.save("g", [track("a")]);
    expect(store.take("g", "wrong")).toBeNull();
    expect(store.take("g", token)).not.toBeNull();
  });

  it("keeps guilds apart", () => {
    const store = new ClearUndoStore();
    const token = store.save("g1", [track("a")]);
    expect(store.take("g2", token)).toBeNull();
  });

  it("is valid for 60 seconds", () => {
    let now = 0;
    const store = new ClearUndoStore(() => now);
    const token = store.save("g", [track("a")]);
    now = UNDO_TTL_MS - 1;
    expect(store.take("g", token)).not.toBeNull();
    const token2 = store.save("g", [track("a")]);
    now += UNDO_TTL_MS;
    expect(store.take("g", token2)).toBeNull();
  });

  it("a newer clear replaces the older batch", () => {
    const store = new ClearUndoStore();
    const old = store.save("g", [track("a")]);
    const fresh = store.save("g", [track("b")]);
    expect(store.take("g", old)).toBeNull();
    expect(store.take("g", fresh)?.tracks).toEqual([track("b")]);
  });

  it("putBack returns an entry unless a newer clear took its place", () => {
    const store = new ClearUndoStore();
    const token = store.save("g", [track("a")]);
    const entry = store.take("g", token)!;
    store.putBack("g", entry);
    expect(store.take("g", token)).not.toBeNull();

    const taken = store.take("g", store.save("g", [track("a")]))!;
    const newer = store.save("g", [track("b")]);
    store.putBack("g", taken);
    expect(store.take("g", newer)?.tracks).toEqual([track("b")]);
  });
});

describe("restoreCleared", () => {
  it("enqueues the stored tracks at the end, untouched", async () => {
    const store = new ClearUndoStore();
    const tracks = [track("a"), track("b")];
    const token = store.save("g", tracks);
    const enqueueTracks = vi.fn().mockResolvedValue({ added: 2 });
    expect(await restoreCleared({ enqueueTracks }, store, "g", token)).toBe(2);
    expect(enqueueTracks).toHaveBeenCalledWith("g", tracks, "PLACEMENT_END", "");
  });

  it("returns null for an unknown token", async () => {
    const enqueueTracks = vi.fn();
    expect(await restoreCleared({ enqueueTracks }, new ClearUndoStore(), "g", "x")).toBeNull();
    expect(enqueueTracks).not.toHaveBeenCalled();
  });

  it("keeps the undo when enqueueing fails", async () => {
    const store = new ClearUndoStore();
    const token = store.save("g", [track("a")]);
    const enqueueTracks = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue({ added: 1 });
    await expect(restoreCleared({ enqueueTracks }, store, "g", token)).rejects.toThrow("down");
    expect(await restoreCleared({ enqueueTracks }, store, "g", token)).toBe(1);
  });
});
