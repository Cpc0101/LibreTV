import {
  checkAvailability,
  clearAvailabilityCache,
  isUnavailable,
  suspendAvailabilityProbes,
} from "./availability";

it("aborts active and queued catalog probes while playback is mounted, without marking sources broken", async () => {
  clearAvailabilityCache();
  const original = globalThis.fetch;
  const fetcher = jest.fn<typeof fetch>(
    (_, options) =>
      new Promise<Response>((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () =>
          reject(new Error("abort")),
        );
      }),
  );
  globalThis.fetch = fetcher;
  const urls = [
    "https://cdn.test/a",
    "https://cdn.test/b",
    "https://cdn.test/c",
  ];
  const pending = urls.map(checkAvailability);
  const resume = suspendAvailabilityProbes();
  const resumeSecond = suspendAvailabilityProbes();
  try {
    expect(fetcher).toHaveBeenCalledTimes(2);
    await expect(Promise.all(pending)).resolves.toEqual([
      "unknown",
      "unknown",
      "unknown",
    ]);
    resume();
    await expect(checkAvailability(urls[0])).resolves.toBe("unknown");
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(urls.some(isUnavailable)).toBe(false);
    resumeSecond();
    fetcher.mockResolvedValueOnce({ status: 404 } as Response);
    await expect(checkAvailability(urls[0])).resolves.toBe("unavailable");
    expect(fetcher).toHaveBeenCalledTimes(3);
  } finally {
    resume();
    resumeSecond();
    globalThis.fetch = original;
    clearAvailabilityCache();
  }
});
