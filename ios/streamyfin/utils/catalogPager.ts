import type { CatalogPage, LibreSource, LibreVideo } from "./libretv";

type Job = { source: LibreSource; page: number };
export class CatalogPager {
  private jobs: Job[];
  private pending: LibreVideo[] = [];
  private seen = new Set<string>();
  private failures: Job[] = [];
  private running = false;
  failuresCount = 0;
  constructor(
    sources: LibreSource[],
    private read: (source: LibreSource, page: number) => Promise<CatalogPage>,
  ) {
    this.jobs = sources.map((source) => ({ source, page: 1 }));
  }
  get hasMore() {
    return this.pending.length > 0 || this.jobs.length > 0;
  }
  get canRetry() {
    return this.failures.length > 0;
  }
  retry() {
    this.jobs.push(...this.failures);
    this.failures = [];
    this.failuresCount = 0;
  }
  async next(
    size: number,
    publish: (videos: LibreVideo[]) => void,
    isCurrent: () => boolean,
  ) {
    if (this.running || !isCurrent()) return;
    this.running = true;
    let remaining = size;
    let rounds = 0;
    const drain = () => {
      if (!isCurrent() || remaining <= 0) return;
      const items = this.pending.splice(0, remaining);
      remaining -= items.length;
      if (items.length) publish(items);
    };
    try {
      drain();
      while (remaining > 0 && this.jobs.length && isCurrent() && rounds++ < 2) {
        const batch = this.jobs.splice(0, 2);
        await Promise.all(
          batch.map(async (job) => {
            try {
              const result = await this.read(job.source, job.page);
              if (!isCurrent()) return;
              let added = 0;
              for (const video of result.videos) {
                const key = `${video.sourceKey}:${video.id}`;
                if (this.seen.has(key)) continue;
                this.seen.add(key);
                added += 1;
                this.pending.push(video);
              }
              if (result.hasMore && (!result.videos.length || added > 0)) {
                this.jobs.push({ ...job, page: job.page + 1 });
              }
              drain();
            } catch {
              if (!isCurrent()) return;
              this.failures.push(job);
              this.failuresCount += 1;
            }
          }),
        );
      }
    } finally {
      this.running = false;
    }
  }
}
