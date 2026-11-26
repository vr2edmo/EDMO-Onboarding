/** Every non-2xx API response has this body. */
export interface ApiErrorBody {
  error: {
    /** Stable machine-readable code, e.g. "validation_error", "unauthorized". */
    code: string;
    /** Human-readable message safe to show in the UI. */
    message: string;
    /** Field-level issues for validation errors. */
    issues?: { path: string; message: string }[];
  };
}

export interface HealthResponse {
  ok: boolean;
  db: 'connected' | 'disconnected';
  /** The Agenda worker, judged by its one-minute heartbeat job: running if seen in the last 3 minutes. */
  worker: 'running' | 'stale' | 'unknown';
  workerLastSeenAt: string | null;
  uptimeSeconds: number;
  version: string;
}
