import { describe, expect, it, vi } from "vitest";
import { checkYoutubeVideo, parseYoutubeLink } from "./existing.js";

const ID = "vGyGP4iIcho";

describe("parseYoutubeLink", () => {
  it.each([
    [`https://youtu.be/${ID}`, false],
    [`https://youtu.be/${ID}?si=abc`, false],
    [`https://www.youtube.com/watch?v=${ID}&t=10s`, false],
    [`  youtube.com/watch?v=${ID}  `, false],
    [`https://m.youtube.com/watch?v=${ID}`, false],
    [`https://www.youtube.com/live/${ID}`, false],
    [`https://www.youtube.com/shorts/${ID}?feature=share`, true],
  ])("reads %s", (url, isShort) => {
    expect(parseYoutubeLink(url)).toEqual({ videoId: ID, isShort });
  });

  it.each([
    "",
    ID,
    "https://www.youtube.com/@advaultads",
    "https://www.youtube.com/playlist?list=PL123",
    "https://www.youtube.com/watch?v=short",
    `https://youtube.com.evil.test/watch?v=${ID}`,
    `https://evil.test/?u=https://youtu.be/${ID}`,
    "javascript:alert(1)",
  ])("refuses %s", (url) => {
    expect(parseYoutubeLink(url)).toBeNull();
  });
});

describe("checkYoutubeVideo", () => {
  const answer = (status: number, body: unknown = {}) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it("returns the title and channel, and only ever asks youtube.com about the id", async () => {
    const f = answer(200, { title: "Ep 1", author_name: "StoryVault", author_url: "https://www.youtube.com/@sv" });
    expect(await checkYoutubeVideo(ID, f)).toEqual({ ok: true, title: "Ep 1", channelName: "StoryVault", channelUrl: "https://www.youtube.com/@sv" });
    const asked = String((f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
    expect(asked.startsWith("https://www.youtube.com/oembed?")).toBe(true);
  });
  it.each([400, 401, 403, 404])("%i = not watchable by everyone", async (s) => {
    expect(await checkYoutubeVideo(ID, answer(s))).toEqual({ ok: false, error: "youtube_video_unavailable" });
  });
  it.each([429, 500, 503])("%i = YouTube trouble, not the video's fault", async (s) => {
    expect(await checkYoutubeVideo(ID, answer(s))).toEqual({ ok: false, error: "youtube_check_failed" });
  });
  it("a network error is YouTube trouble too", async () => {
    const f = vi.fn(async () => Promise.reject(new Error("offline"))) as unknown as typeof fetch;
    expect(await checkYoutubeVideo(ID, f)).toEqual({ ok: false, error: "youtube_check_failed" });
  });
});
