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

const DIGIT_SPEECH_MAP = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;
let voiceTimer: number | null = null;

/** 将毫米整数转为纯逐位数字读法（如 2350 -> "二 三 五 零"，不播千百十与单位） */
export function formatDigitsForSpeech(mm: number): string {
  const clean = String(Math.max(0, Math.round(mm)));
  return clean
    .split('')
    .map((ch) => {
      const idx = Number(ch);
      return Number.isInteger(idx) && idx >= 0 && idx <= 9 ? DIGIT_SPEECH_MAP[idx] : ch;
    })
    .join(' ');
}

function getZhVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices?.() ?? [];
  return (
    voices.find((v) => v.lang.toLowerCase() === 'zh-cn') ||
    voices.find((v) => v.lang.toLowerCase().startsWith('zh')) ||
    null
  );
}

/** 停止当前语音播报 */
export function stopSpeech(): void {
  if (voiceTimer !== null) {
    window.clearTimeout(voiceTimer);
    voiceTimer = null;
  }
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  } catch {
    // 忽略受限环境异常
  }
}

/** 在用户手势内预热音频与语音引擎，降低首次播报延迟 */
export function primeSpeechSynthesis(): void {
  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume();
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.getVoices?.();
    }
  } catch {
    // 忽略
  }
}

/** 纯逐位数字中文播报（不带千/百/十与毫米单位） */
export function speakMeasureDigits(mm: number, rate = 1.15): void {
  try {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (!Number.isFinite(mm)) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const utter = new SpeechSynthesisUtterance(formatDigitsForSpeech(mm));
    utter.lang = 'zh-CN';
    utter.rate = rate;
    utter.pitch = 1;
    utter.volume = 1;
    const zhVoice = getZhVoice();
    if (zhVoice) {
      utter.voice = zhVoice;
    }
    synth.speak(utter);
  } catch {
    // 忽略受限环境语音错误
  }
}

/** 超差预警双短高音“滴滴” */
export function playAlertDoubleBeep(): void {
  playMeasureBeep(1640, 65);
  window.setTimeout(() => {
    playMeasureBeep(1240, 95);
  }, 105);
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

/** 触发超差双短震反馈 */
export function vibrateAlert(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([90, 70, 140]);
    }
  } catch {
    // 忽略不支持震动的设备
  }
}

/** 按用户设置触发声光/震动/纯数字语音反馈 */
export function triggerFeedback(
  settings: Pick<AppSettings, 'soundEnabled' | 'vibrateEnabled' | 'voiceEnabled'>,
  mm?: number,
  options?: { alert?: boolean }
): void {
  const isAlert = Boolean(options?.alert);

  if (settings.vibrateEnabled) {
    if (isAlert) vibrateAlert();
    else vibrateMeasure(80);
  }
  if (settings.soundEnabled) {
    if (isAlert) playAlertDoubleBeep();
    else playMeasureBeep();
  }

  if (typeof mm === 'number' && Number.isFinite(mm) && settings.voiceEnabled) {
    stopSpeech();
    const delayMs = settings.soundEnabled ? (isAlert ? 185 : 95) : 0;
    if (delayMs > 0) {
      voiceTimer = window.setTimeout(() => {
        voiceTimer = null;
        speakMeasureDigits(mm);
      }, delayMs);
    } else {
      speakMeasureDigits(mm);
    }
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
