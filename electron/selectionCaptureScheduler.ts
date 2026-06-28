export type SelectionCaptureMode = 'dictation' | 'instruction'

export const SELECTION_CAPTURE_DELAY_MS = 550

type TimeoutHandle = ReturnType<typeof setTimeout>

interface TimerHost {
  setTimeout(callback: () => void, delayMs: number): TimeoutHandle
  clearTimeout(handle: TimeoutHandle): void
}

interface PendingCapture {
  sessionId: string
  mode: SelectionCaptureMode
}

export class SelectionCaptureScheduler {
  private timer: TimeoutHandle | null = null
  private pending: PendingCapture | null = null

  constructor(
    private readonly capture: (mode: SelectionCaptureMode, sessionId: string) => void | Promise<void>,
    private readonly getCurrentSessionId: () => string | null,
    private readonly isCaptureAllowed: (sessionId: string) => boolean,
    private readonly timers: TimerHost = globalThis,
    private readonly delayMs: number = SELECTION_CAPTURE_DELAY_MS
  ) {}

  schedule(sessionId: string, mode: SelectionCaptureMode): void {
    this.cancel()
    this.pending = { sessionId, mode }
    this.timer = this.timers.setTimeout(() => this.runPendingCapture(), this.delayMs)
  }

  cancel(sessionId?: string): void {
    if (sessionId && this.pending?.sessionId !== sessionId) return

    if (this.timer) {
      this.timers.clearTimeout(this.timer)
      this.timer = null
    }
    this.pending = null
  }

  hasPending(sessionId?: string): boolean {
    if (!this.pending) return false
    return sessionId ? this.pending.sessionId === sessionId : true
  }

  private runPendingCapture(): void {
    const pending = this.pending
    this.timer = null
    this.pending = null

    if (!pending) return
    if (this.getCurrentSessionId() !== pending.sessionId) return
    if (!this.isCaptureAllowed(pending.sessionId)) return

    void this.capture(pending.mode, pending.sessionId)
  }
}
