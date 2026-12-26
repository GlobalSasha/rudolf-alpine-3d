export interface SessionMetricsSnapshot {
  /** Lifetime counters, kept in localStorage */
  runsStarted: number;
  runsFinished: number;
  instantRestarts: number;
  /** Runs started since the page was opened */
  sessionRuns: number;
  lastRunWasRestart: boolean;
}

const STORAGE_KEY = 'rudolf_alpine_metrics_v1';

/** Counters that never leave the device. */
export class SessionMetrics {
  private readonly data: SessionMetricsSnapshot = {
    ...loadTotals(), sessionRuns: 0, lastRunWasRestart: false,
  };

  public recordRunStart(): void {
    this.start(false);
  }

  /** Counts as a started run too. */
  public recordInstantRestart(): void {
    this.data.instantRestarts++;
    this.start(true);
  }

  public recordRunFinish(): void {
    this.data.runsFinished++;
    this.save();
  }

  public getSnapshot(): SessionMetricsSnapshot {
    return { ...this.data };
  }

  private start(restart: boolean): void {
    this.data.runsStarted++;
    this.data.sessionRuns++;
    this.data.lastRunWasRestart = restart;
    this.save();
  }

  private save(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const { runsStarted, runsFinished, instantRestarts } = this.data;
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ runsStarted, runsFinished, instantRestarts }));
    } catch {
      // Quota or privacy mode: counters last until the page closes.
    }
  }
}

function loadTotals() {
  let saved: Record<string, unknown> | null = null;
  try {
    if (typeof localStorage !== 'undefined') saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
  } catch {
    // Unreadable storage starts from zero.
  }
  const count = (key: string) => {
    const v = saved?.[key];
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
  };
  return {
    runsStarted: count('runsStarted'), runsFinished: count('runsFinished'), instantRestarts: count('instantRestarts'),
  };
}
