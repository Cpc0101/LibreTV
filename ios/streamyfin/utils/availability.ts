export type Availability = "available" | "unavailable" | "unknown";
const cache = new Map<string, { state: Availability; until: number }>();
const inFlight = new Map<string, Promise<Availability>>();
const waiting: (() => void)[] = [];
const active = new Map<AbortController, { interrupted: boolean }>();
let playbackSessions = 0;

export function suspendAvailabilityProbes() {
  playbackSessions += 1;
  for (const [controller, probe] of active) {
    probe.interrupted = true;
    controller.abort();
  }
  for (const finish of waiting.splice(0)) finish();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    playbackSessions -= 1;
  };
}
export function isUnavailable(url: string) {
  const result = cache.get(url);
  return result?.state === "unavailable" && result.until > Date.now();
}
export function recordPlaybackFailure(url: string) {
  if (url) cache.set(url, { state: "unavailable", until: Date.now() + 30_000 });
}
export function clearAvailabilityCache() {
  cache.clear();
}

async function inspect(
  url: string,
  signal: AbortSignal,
  depth = 0,
): Promise<Availability> {
  if (signal.aborted || depth > 2) return "unknown";
  const request = new AbortController();
  const cancel = () => request.abort();
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) cancel();
  try {
    const response = await fetch(url, {
      signal: request.signal,
      headers: { Range: "bytes=0-65535" },
    });
    if ([400, 404, 410].includes(response.status)) return "unavailable";
    // Authentication, throttling and network failures are not proof of a permanently bad stream.
    if (!response.ok) return "unknown";
    const type = response.headers?.get("content-type") || "";
    if (/text\/html|application\/json/i.test(type)) return "unavailable";
    if (!/\.m3u8(?:\?|$)/i.test(url) && !/mpegurl/i.test(type))
      return "available";
    const text = await response.text();
    if (!text.trimStart().startsWith("#EXTM3U")) return "unavailable";
    const lines = text.split(/\r?\n/).map((line) => line.trim());
    const target = lines.find((line) => line && !line.startsWith("#"));
    if (!target) return "unknown";
    const base = response.url || url;
    const child = new URL(target, base).toString();
    if (text.includes("#EXT-X-STREAM-INF"))
      return inspect(child, signal, depth + 1);
    const key = text.match(/#EXT-X-KEY:.*?URI="([^"]+)"/);
    if (key) {
      const keyState = await inspect(
        new URL(key[1], base).toString(),
        signal,
        depth + 1,
      );
      if (keyState !== "available") return keyState;
    }
    return inspect(child, signal, depth + 1);
  } finally {
    // Segment and key probes stop after headers instead of downloading the media body.
    request.abort();
    signal.removeEventListener("abort", cancel);
  }
}

export function checkAvailability(url: string): Promise<Availability> {
  const existing = cache.get(url);
  if (existing && existing.until > Date.now())
    return Promise.resolve(existing.state);
  if (playbackSessions) return Promise.resolve("unknown");
  const pending = inFlight.get(url);
  if (pending) return pending;
  const work = new Promise<Availability>((resolve) => {
    const run = async () => {
      if (playbackSessions) {
        inFlight.delete(url);
        resolve("unknown");
        return;
      }
      const controller = new AbortController();
      const probe = { interrupted: false };
      active.set(controller, probe);
      const timer = setTimeout(() => controller.abort(), 6000);
      let state: Availability = "unknown";
      try {
        state = await inspect(url, controller.signal);
      } catch {
        state = "unknown";
      } finally {
        clearTimeout(timer);
        if (controller.signal.aborted) state = "unknown";
        if (!probe.interrupted) {
          cache.set(url, {
            state,
            until: Date.now() + (state === "unknown" ? 30_000 : 120_000),
          });
          if (cache.size > 256) cache.delete(cache.keys().next().value!);
        }
        inFlight.delete(url);
        active.delete(controller);
        resolve(state);
        if (!playbackSessions) waiting.shift()?.();
      }
    };
    if (active.size < 2) void run();
    else waiting.push(() => void run());
  });
  inFlight.set(url, work);
  return work;
}
