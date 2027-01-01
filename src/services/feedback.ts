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
const DIGIT_AUDIO_EXT = 'mp3';
let voiceTimer: number | null = null;
let digitBuffers: Array<AudioBuffer | null> = new Array(10).fill(null);
let digitLoadPromise: Promise<void> | null = null;
let activeVoiceSources: AudioBufferSourceNode[] = [];

export type VoiceRateMode = 'slow' | 'normal' | 'fast';

const VOICE_RATE_CONFIG: Record<
  VoiceRateMode,
  { playbackRate: number; gapSec: number; synthRate: number }
> = {
  slow: { playbackRate: 0.86, gapSec: 0.13, synthRate: 0.78 },
  normal: { playbackRate: 0.96, gapSec: 0.095, synthRate: 0.88 },
  fast: { playbackRate: 1.08, gapSec: 0.065, synthRate: 1.0 },
};

/** 将毫米整数转为纯逐位数字读法（如 2350 -> "二、三、五、零"，顿号产生真实停顿） */
export function formatDigitsForSpeech(mm: number): string {
  const clean = String(Math.max(0, Math.round(mm)));
  return clean
    .split('')
    .map((ch) => {
      const idx = Number(ch);
      return Number.isInteger(idx) && idx >= 0 && idx <= 9 ? DIGIT_SPEECH_MAP[idx] : ch;
    })
    .join('、');
}

/** 在内存中精准裁切单字 AudioBuffer 首尾静音（保留 12ms 前缓冲、24ms 后缓冲与微淡入淡出） */
function trimAudioBufferSilence(ctx: AudioContext, buf: AudioBuffer): AudioBuffer {
  const ch0 = buf.getChannelData(0);
  const len = ch0.length;
  const sr = buf.sampleRate;
  if (len < 16) return buf;

  let peak = 0;
  for (let i = 0; i < len; i++) {
    const a = Math.abs(ch0[i]);
    if (a > peak) peak = a;
  }
  if (peak < 1e-4) return buf;

  const thresh = Math.max(0.008, peak * 0.025);
  let start = 0;
  for (let i = 0; i < len; i++) {
    if (Math.abs(ch0[i]) >= thresh) {
      start = i;
      break;
    }
  }
  let end = len - 1;
  for (let i = len - 1; i >= start; i--) {
    if (Math.abs(ch0[i]) >= thresh) {
      end = i;
      break;
    }
  }

  const padLead = Math.floor(sr * 0.012);
  const padTrail = Math.floor(sr * 0.024);
  const s = Math.max(0, start - padLead);
  const e = Math.min(len, end + padTrail);
  const outLen = Math.max(1, e - s);

  const out = ctx.createBuffer(buf.numberOfChannels, outLen, sr);
  const targetAmp = 0.85; // 约 -1.4 dBFS 统一音量
  const gain = targetAmp / peak;
  const fadeN = Math.min(Math.floor(sr * 0.004), Math.floor(outLen / 6));

  for (let c = 0; c < buf.numberOfChannels; c++) {
    const src = buf.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let i = 0; i < outLen; i++) {
      let v = src[s + i] * gain;
      if (i < fadeN) v *= i / Math.max(1, fadeN);
      else if (i >= outLen - fadeN) v *= (outLen - 1 - i) / Math.max(1, fadeN);
      dst[i] = Math.max(-0.99, Math.min(0.99, v));
    }
  }
  return out;
}

/** 预加载并缓存离线 0~9 真人普通话单字 AudioBuffer */
async function ensureDigitBuffersLoaded(): Promise<boolean> {
  if (digitBuffers.every(Boolean)) return true;
  if (digitLoadPromise) {
    await digitLoadPromise;
    return digitBuffers.every(Boolean);
  }
  const ctx = getAudioContext();
  if (!ctx) return false;

  const baseUrl = import.meta.env.BASE_URL || './';
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;

  digitLoadPromise = (async () => {
    await Promise.all(
      Array.from({ length: 10 }, async (_, idx) => {
        if (digitBuffers[idx]) return;
        try {
          const resp = await fetch(`${normalizedBase}audio/digits/${idx}.${DIGIT_AUDIO_EXT}`);
          if (!resp.ok) return;
          const ab = await resp.arrayBuffer();
          const decoded = await ctx.decodeAudioData(ab.slice(0));
          digitBuffers[idx] = trimAudioBufferSilence(ctx, decoded);
        } catch {
          // 单字加载失败时保留 null，整体降级 speechSynthesis
        }
      })
    );
  })().finally(() => {
    digitLoadPromise = null;
  });

  await digitLoadPromise;
  return digitBuffers.every(Boolean);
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

/** 停止当前语音播报（立刻打断活动 AudioBufferSource 与 TTS） */
export function stopSpeech(): void {
  if (voiceTimer !== null) {
    window.clearTimeout(voiceTimer);
    voiceTimer = null;
  }
  for (const src of activeVoiceSources) {
    try {
      src.stop();
      src.disconnect();
    } catch {
      // 忽略已结束节点
    }
  }
  activeVoiceSources = [];
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  } catch {
    // 忽略受限环境异常
  }
}

/** 在用户手势内预热音频、离线数字包与语音引擎，彻底消除冷启动吞首字 */
export function primeSpeechSynthesis(): void {
  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume();
    }
    void ensureDigitBuffersLoaded();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.getVoices?.();
    }
  } catch {
    // 忽略
  }
}

/** 使用系统 TTS 兜底播报（顿号分隔 + 延迟 70ms 防吞首字） */
function fallbackSpeakWithSynthesis(mm: number, rateMode: VoiceRateMode): void {
  try {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const cfg = VOICE_RATE_CONFIG[rateMode] ?? VOICE_RATE_CONFIG.normal;
    voiceTimer = window.setTimeout(() => {
      voiceTimer = null;
      const utter = new SpeechSynthesisUtterance(formatDigitsForSpeech(mm));
      utter.lang = 'zh-CN';
      utter.rate = cfg.synthRate;
      utter.pitch = 1;
      utter.volume = 1;
      const zhVoice = getZhVoice();
      if (zhVoice) {
        utter.voice = zhVoice;
      }
      synth.speak(utter);
    }, 70);
  } catch {
    // 忽略受限环境语音错误
  }
}

/** 纯逐位数字清晰播报（优先使用离线 Xiaoxiao 真人单字 AudioBuffer，精准不漏位不吞音） */
export function speakMeasureDigits(
  mm: number,
  rateMode: VoiceRateMode = 'normal',
  startDelaySec = 0.03
): void {
  if (!Number.isFinite(mm)) return;
  stopSpeech();

  const digits = String(Math.max(0, Math.round(mm)))
    .split('')
    .map((ch) => Number(ch))
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 9);
  if (digits.length === 0) return;

  const cfg = VOICE_RATE_CONFIG[rateMode] ?? VOICE_RATE_CONFIG.normal;

  const scheduleFromBuffers = () => {
    const ctx = getAudioContext();
    if (!ctx) {
      fallbackSpeakWithSynthesis(mm, rateMode);
      return;
    }
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    let cursor = ctx.currentTime + Math.max(0.02, startDelaySec);
    const created: AudioBufferSourceNode[] = [];
    for (const d of digits) {
      const buf = digitBuffers[d];
      if (!buf) {
        fallbackSpeakWithSynthesis(mm, rateMode);
        return;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = cfg.playbackRate;
      src.connect(ctx.destination);
      src.start(cursor);
      created.push(src);
      cursor += buf.duration / cfg.playbackRate + cfg.gapSec;
    }
    activeVoiceSources = created;
    const last = created[created.length - 1];
    last.onended = () => {
      if (activeVoiceSources === created) {
        activeVoiceSources = [];
      }
    };
  };

  if (digitBuffers.every(Boolean)) {
    scheduleFromBuffers();
    return;
  }

  void ensureDigitBuffersLoaded().then((ok) => {
    if (ok) {
      scheduleFromBuffers();
    } else {
      fallbackSpeakWithSynthesis(mm, rateMode);
    }
  });
}

/** 超差预警双短高音“滴滴” */
export function playAlertDoubleBeep(): void {
  playMeasureBeep(1640, 65);
  window.setTimeout(() => {
    playMeasureBeep(1240, 95);
  }, 105);
}

/** 单次扣除机身长度选中危险警报音（离线合成三连工业下扫警报，醒目防误操作） */
export function playBodyDeductionWarningBeep(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const now = ctx.currentTime;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3200, now);
    filter.Q.setValueAtTime(1.2, now);
    filter.connect(ctx.destination);

    const pulses = [
      { start: 0, dur: 0.11, fStart: 1180, fEnd: 820 },
      { start: 0.15, dur: 0.11, fStart: 1180, fEnd: 820 },
      { start: 0.3, dur: 0.16, fStart: 1320, fEnd: 760 },
    ];

    for (const p of pulses) {
      const t0 = now + p.start;
      const t1 = t0 + p.dur;

      // 主声部：锯齿波急促下扫警报
      const saw = ctx.createOscillator();
      const sawGain = ctx.createGain();
      saw.type = 'sawtooth';
      saw.frequency.setValueAtTime(p.fStart, t0);
      saw.frequency.exponentialRampToValueAtTime(p.fEnd, t1);
      sawGain.gain.setValueAtTime(0.001, t0);
      sawGain.gain.exponentialRampToValueAtTime(0.28, t0 + 0.01);
      sawGain.gain.setValueAtTime(0.26, Math.max(t0 + 0.012, t1 - 0.018));
      sawGain.gain.exponentialRampToValueAtTime(0.001, t1);
      saw.connect(sawGain);
      sawGain.connect(filter);
      saw.start(t0);
      saw.stop(t1 + 0.015);

      // 副声部：轻微失谐方波增强危险警示感
      const sq = ctx.createOscillator();
      const sqGain = ctx.createGain();
      sq.type = 'square';
      sq.frequency.setValueAtTime(p.fStart + 35, t0);
      sq.frequency.exponentialRampToValueAtTime(p.fEnd + 35, t1);
      sqGain.gain.setValueAtTime(0.001, t0);
      sqGain.gain.exponentialRampToValueAtTime(0.09, t0 + 0.01);
      sqGain.gain.setValueAtTime(0.08, Math.max(t0 + 0.012, t1 - 0.018));
      sqGain.gain.exponentialRampToValueAtTime(0.001, t1);
      sq.connect(sqGain);
      sqGain.connect(filter);
      sq.start(t0);
      sq.stop(t1 + 0.015);
    }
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

/** 触发强三连危险警示震动（用于单次扣除机身长度选中反馈） */
export function vibrateDangerAlert(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([80, 45, 80, 45, 140]);
    }
  } catch {
    // 忽略不支持震动的设备
  }
}

/** 按用户设置触发声光/震动/纯数字语音反馈 */
export function triggerFeedback(
  settings: Pick<AppSettings, 'soundEnabled' | 'vibrateEnabled' | 'voiceEnabled' | 'voiceRate'>,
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
    const startDelaySec = settings.soundEnabled ? (isAlert ? 0.21 : 0.115) : 0.03;
    speakMeasureDigits(mm, settings.voiceRate ?? 'normal', startDelaySec);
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
