// "Use a video already on YouTube" (content creators, 2027-01-02).
//
// The ad runs the creator's own video by its id, so nothing is uploaded to the
// AdVault channel and a viewer who subscribes subscribes to the creator.
// Google Ads can serve any public or unlisted video by id.

const ID = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"]);

export type YoutubeLink = { videoId: string; isShort: boolean };

/** The video id in a pasted link (watch, Shorts, live, embed or youtu.be), or null. */
export function parseYoutubeLink(text: string): YoutubeLink | null {
  let url: URL;
  try {
    const t = text.trim();
    url = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (!HOSTS.has(host)) return null;
  const [first, second] = url.pathname.split("/").filter(Boolean);
  let id: string | null | undefined;
  if (host === "youtu.be") id = first;
  else if (first === "watch") id = url.searchParams.get("v");
  else if (first === "shorts" || first === "live" || first === "embed") id = second;
  return id && ID.test(id) ? { videoId: id, isShort: first === "shorts" } : null;
}

export type YoutubeVideoCheck =
  | { ok: true; title: string; channelName: string; channelUrl: string | null }
  | { ok: false; error: "youtube_video_unavailable" | "youtube_check_failed" };

/**
 * Is the video there and watchable by anyone? YouTube's public oEmbed endpoint:
 * no key, no quota. It answers 4xx for a private, deleted or made-up id, and
 * for one that may not be embedded (401), which could not run as an ad well
 * either. Only the id we parsed is sent, never the pasted URL.
 */
export async function checkYoutubeVideo(videoId: string, fetchFn: typeof fetch = fetch): Promise<YoutubeVideoCheck> {
  if (!ID.test(videoId)) return { ok: false, error: "youtube_video_unavailable" };
  const url = new URL("https://www.youtube.com/oembed");
  url.searchParams.set("url", `https://www.youtube.com/watch?v=${videoId}`);
  url.searchParams.set("format", "json");
  try {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(8_000) });
    if (res.status === 429 || res.status >= 500) return { ok: false, error: "youtube_check_failed" };
    if (!res.ok) return { ok: false, error: "youtube_video_unavailable" };
    const b = (await res.json()) as { title?: unknown; author_name?: unknown; author_url?: unknown };
    return {
      ok: true,
      title: String(b.title ?? "").slice(0, 200),
      channelName: String(b.author_name ?? "").slice(0, 200),
      channelUrl: typeof b.author_url === "string" && b.author_url.startsWith("https://www.youtube.com/") ? b.author_url.slice(0, 300) : null,
    };
  } catch {
    return { ok: false, error: "youtube_check_failed" };
  }
}

export const YOUTUBE_ERROR_DETAIL = {
  not_a_youtube_link: "Paste the link of a YouTube video or Short, for example https://youtu.be/…",
  youtube_video_unavailable:
    "YouTube says this video can't be watched by everyone. Make it public or unlisted, allow embedding, then try again.",
  youtube_check_failed: "We couldn't reach YouTube to check this video. Please try again in a minute.",
} as const;
