"use client";
import { useEffect, useState } from "react";
import type { ChannelStatus } from "@/lib/live";

/**
 * Official channels confirmed live right now, read in the browser from
 * /api/live (shared CDN cache, about a minute). Server pages never wait on
 * Twitch, Kick or YouTube, so they stay static or ISR.
 *
 * One request is shared by every caller (navbar badge, homepage banner) and
 * reused for a minute. Anything that fails yields an empty list: nothing is
 * shown, and nothing moves, until a channel is confirmed live.
 */
const MEMO_MS = 60_000;
let pending: { at: number; promise: Promise<ChannelStatus[]> } | null = null;

function fetchLive(): Promise<ChannelStatus[]> {
  if (pending && Date.now() - pending.at < MEMO_MS) return pending.promise;
  const promise = fetch("/api/live")
    .then((r) => (r.ok ? r.json() : { channels: [] }))
    .then((body: { channels?: unknown }) =>
      Array.isArray(body.channels)
        ? (body.channels as ChannelStatus[]).filter((c) => c?.state === "live")
        : [],
    )
    .catch(() => [] as ChannelStatus[]);
  pending = { at: Date.now(), promise };
  return promise;
}

export function useLiveChannels(enabled = true) {
  const [live, setLive] = useState<ChannelStatus[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void fetchLive().then((channels) => {
      if (active) setLive(channels);
    });
    return () => {
      active = false;
    };
  }, [enabled]);
  return live;
}
