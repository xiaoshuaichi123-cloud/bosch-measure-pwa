import type { AppSettings } from '../types/measure';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  return sharedAudioCtx;
}

/** 播放清脆短促的“滴”声（纯 Web Audio API 离线合成） */
export function playMeasureBeep(freq = 1320, durationMs = 75): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.32, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationMs / 1000);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationMs / 1000 + 0.015);
  } catch {
    // 忽略受限环境音频错误
  }
}

/** 触发手机短震动反馈 */
export function vibrateMeasure(ms = 80): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(ms);
    }
  } catch {
    // 忽略不支持震动的设备
  }
}

/** 按用户设置触发声光/震动反馈 */
export function triggerFeedback(settings: Pick<AppSettings, 'soundEnabled' | 'vibrateEnabled'>): void {
  if (settings.vibrateEnabled) {
    vibrateMeasure(80);
  }
  if (settings.soundEnabled) {
    playMeasureBeep();
  }
}

/** 屏幕常亮 Wake Lock 控制器（切回前台自动续期） */
export class WakeLockController {
  private sentinel: WakeLockSentinel | null = null;
  private active = false;
  private onStateChange?: (locked: boolean) => void;

  constructor(onStateChange?: (locked: boolean) => void) {
    this.onStateChange = onStateChange;
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
  }

  private handleVisibilityChange = (): void => {
    if (document.visibilityState === 'visible' && this.active) {
      void this.acquire();
    }
  };

  private async acquire(): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.wakeLock?.request) {
      this.onStateChange?.(false);
      return;
    }
    if (this.sentinel && !this.sentinel.released) {
      this.onStateChange?.(true);
      return;
    }
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      this.sentinel = sentinel;
      this.onStateChange?.(true);
      sentinel.addEventListener('release', () => {
        if (this.sentinel === sentinel) {
          this.sentinel = null;
        }
        this.onStateChange?.(false);
      });
    } catch {
      this.onStateChange?.(false);
    }
  }

  async enable(): Promise<void> {
    this.active = true;
    await this.acquire();
  }

  async disable(): Promise<void> {
    this.active = false;
    if (this.sentinel && !this.sentinel.released) {
      try {
        await this.sentinel.release();
      } catch {
        // 忽略释放异常
      }
    }
    this.sentinel = null;
    this.onStateChange?.(false);
  }

  isLocked(): boolean {
    return Boolean(this.sentinel && !this.sentinel.released);
  }

  dispose(): void {
    this.active = false;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    void this.disable();
  }
}
