import type { MetaAdsConfig } from "./env.js";

// Minimal Graph / Marketing API client. The token travels in the Authorization
// header (never the URL) and is scrubbed from any message that leaves here.

export class MetaAdsApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: number,
    readonly subcode?: number,
    readonly userMessage?: string,
  ) {
    super(message);
  }
}

type Cfg = Pick<MetaAdsConfig, "accessToken" | "apiVersion">;

function scrub(text: string, token: string): string {
  return token ? text.split(token).join("[redacted]") : text;
}

async function parse(res: Response, cfg: Cfg): Promise<Record<string, unknown>> {
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }
  if (!res.ok || json.error) {
    const e = (json.error ?? {}) as {
      message?: string;
      code?: number;
      error_subcode?: number;
      error_user_msg?: string;
    };
    throw new MetaAdsApiError(
      scrub(e.message ?? `Meta API ${res.status}`, cfg.accessToken),
      res.status,
      e.code,
      e.error_subcode,
      e.error_user_msg ? scrub(e.error_user_msg, cfg.accessToken) : undefined,
    );
  }
  return json;
}

const GRAPH = "https://graph.facebook.com";
const GRAPH_VIDEO = "https://graph-video.facebook.com";

export async function metaGet(cfg: Cfg, path: string, params: Record<string, string> = {}) {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${GRAPH}/${cfg.apiVersion}/${path}${qs ? `?${qs}` : ""}`, {
    headers: { authorization: `Bearer ${cfg.accessToken}` },
  });
  return parse(res, cfg);
}

/** POST a JSON body. `validateOnly` asks Meta to check it and create nothing. */
export async function metaPost(
  cfg: Cfg,
  path: string,
  body: Record<string, unknown>,
  opts: { validateOnly?: boolean } = {},
) {
  const payload = opts.validateOnly ? { ...body, execution_options: ["validate_only"] } : body;
  const res = await fetch(`${GRAPH}/${cfg.apiVersion}/${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${cfg.accessToken}`, "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parse(res, cfg);
}

const CHUNK_BYTES = 4 * 1024 * 1024;

/**
 * Resumable video upload (start / transfer chunks / finish). Returns the
 * video id; Meta then processes it asynchronously (see waitForVideoReady).
 */
export async function metaUploadVideo(cfg: Cfg, adAccountId: string, bytes: Buffer, name: string): Promise<string> {
  const url = `${GRAPH_VIDEO}/${cfg.apiVersion}/act_${adAccountId}/advideos`;
  const auth = { authorization: `Bearer ${cfg.accessToken}` };

  const startForm = new FormData();
  startForm.set("upload_phase", "start");
  startForm.set("file_size", String(bytes.length));
  const start = await parse(await fetch(url, { method: "POST", headers: auth, body: startForm }), cfg);
  const sessionId = String(start.upload_session_id ?? "");
  const videoId = String(start.video_id ?? "");
  if (!sessionId || !videoId) throw new MetaAdsApiError("Meta did not start the video upload", 502);
  let offset = Number(start.start_offset ?? 0);
  let end = Number(start.end_offset ?? 0);

  while (offset < bytes.length) {
    const chunk = bytes.subarray(offset, Math.min(end > offset ? end : offset + CHUNK_BYTES, bytes.length));
    const form = new FormData();
    form.set("upload_phase", "transfer");
    form.set("upload_session_id", sessionId);
    form.set("start_offset", String(offset));
    form.set("video_file_chunk", new Blob([new Uint8Array(chunk)]), "chunk.mp4");
    const r = await parse(await fetch(url, { method: "POST", headers: auth, body: form }), cfg);
    const nextStart = Number(r.start_offset);
    if (!Number.isFinite(nextStart) || nextStart <= offset) {
      if (nextStart === offset && offset + chunk.length >= bytes.length) break;
      throw new MetaAdsApiError("Meta video upload made no progress", 502);
    }
    offset = nextStart;
    end = Number(r.end_offset ?? offset + CHUNK_BYTES);
  }

  const finishForm = new FormData();
  finishForm.set("upload_phase", "finish");
  finishForm.set("upload_session_id", sessionId);
  finishForm.set("title", name.slice(0, 100));
  await parse(await fetch(url, { method: "POST", headers: auth, body: finishForm }), cfg);
  return videoId;
}

export type MetaVideoState = { state: "ready" | "processing" | "error"; thumbnailUrl: string | null };

export async function metaVideoState(cfg: Cfg, videoId: string): Promise<MetaVideoState> {
  const r = await metaGet(cfg, videoId, { fields: "status,picture" });
  const status = (r.status ?? {}) as { video_status?: string };
  const s = status.video_status;
  return {
    state: s === "ready" ? "ready" : s === "error" ? "error" : "processing",
    thumbnailUrl: typeof r.picture === "string" ? r.picture : null,
  };
}
