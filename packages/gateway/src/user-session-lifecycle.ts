/** Owns idle eviction and active-request retention for Gateway user pools. */
export class UserSessionLifecycle {
  private readonly entries = new Map<string, {
    active: number
    timer?: ReturnType<typeof setTimeout>
  }>();
  constructor(
    private readonly timeoutMs: number,
    private readonly onIdle: (subject: string) => void,
  ) { }

  /** Retain a subject until this request settles; the returned release is idempotent. */
  acquire(subject: string): () => void {
    let entry = this.entries.get(subject);
    if (entry === undefined) {
      entry = { active: 0 };
      this.entries.set(subject, entry);
    }
    if (entry.timer !== undefined) {
      clearTimeout(entry.timer);
    }
    entry.active += 1;
    const retained = entry;
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      if (this.entries.get(subject) !== retained) {
        return;
      }
      retained.active -= 1;
      if (retained.active !== 0) {
        return;
      }
      retained.timer = setTimeout(() => {
        if (this.entries.get(subject) !== retained || retained.active !== 0) {
          return;
        }
        this.entries.delete(subject);
        this.onIdle(subject);
      }, this.timeoutMs);
      retained.timer.unref();
    };
  }

  /** Cancel eviction without evicting users; the plugin owns resource disposal. */
  dispose(): void {
    for (const entry of this.entries.values()) {
      if (entry.timer !== undefined) {
        clearTimeout(entry.timer);
      }
    }
    this.entries.clear();
  }
}
