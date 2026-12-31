import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  Flashlight,
  FlashlightOff,
  Grid3x3,
  Layers,
  RefreshCw,
  RotateCcw,
  Sun,
  X,
} from 'lucide-react';

interface CameraCaptureModalProps {
  open: boolean;
  onCaptureFile: (file: File, keepOpen: boolean) => Promise<void> | void;
  onFallbackSystemCamera: () => void;
  onClose: () => void;
}

interface RangeCap {
  min: number;
  max: number;
  step?: number;
}

interface ExtendedCapabilities extends MediaTrackCapabilities {
  torch?: boolean;
  zoom?: RangeCap;
  exposureCompensation?: RangeCap;
}

interface ExtendedConstraintSet extends MediaTrackConstraintSet {
  torch?: boolean;
  zoom?: number;
  exposureCompensation?: number;
}

function classifyLensLabel(label: string, idx: number): string {
  const lower = label.toLowerCase();
  if (lower.includes('ultra') || lower.includes('0.5') || lower.includes('0.6') || lower.includes('wide2')) {
    return '超广角';
  }
  if (lower.includes('wide') || lower.includes('广角')) {
    return '广角';
  }
  if (lower.includes('tele') || lower.includes('长焦')) {
    return '长焦';
  }
  if (idx === 0) return '主摄';
  return `镜头${idx + 1}`;
}

function isRearCandidate(label: string): boolean {
  const lower = label.toLowerCase();
  if (lower.includes('front') || lower.includes('user') || lower.includes('selfie') || lower.includes('前置')) {
    return false;
  }
  return true;
}

export function CameraCaptureModal({
  open,
  onCaptureFile,
  onFallbackSystemCamera,
  onClose,
}: CameraCaptureModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);

  const [rearDevices, setRearDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [starting, setStarting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // 硬件能力
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoomRange, setZoomRange] = useState<RangeCap | null>(null);
  const [zoomValue, setZoomValue] = useState(1);
  const [exposureRange, setExposureRange] = useState<RangeCap | null>(null);

  // 拍摄控制
  const [brightnessPct, setBrightnessPct] = useState(0); // -50 ~ +80
  const [showGrid, setShowGrid] = useState(true);
  const [burstMode, setBurstMode] = useState(false);
  const [capturedCount, setCapturedCount] = useState(0);
  const [flashAnim, setFlashAnim] = useState(false);
  const [savingShot, setSavingShot] = useState(false);
  const [hintText, setHintText] = useState<string | null>(null);
  const hintTimerRef = useRef<number | null>(null);

  const showHint = useCallback((msg: string) => {
    setHintText(msg);
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
    }
    hintTimerRef.current = window.setTimeout(() => setHintText(null), 2600);
  }, []);

  const stopCamera = useCallback(() => {
    const track = trackRef.current;
    if (track) {
      try {
        const caps = (track.getCapabilities?.() ?? {}) as ExtendedCapabilities;
        if (caps.torch) {
          void track.applyConstraints({
            advanced: [{ torch: false } as ExtendedConstraintSet],
          });
        }
      } catch {
        // 忽略关闭闪光灯异常
      }
      trackRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
  }, []);

  const startCamera = useCallback(
    async (deviceId?: string) => {
      stopCamera();
      setErrorMsg(null);
      setStarting(true);

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setStarting(false);
        setErrorMsg(
          window.isSecureContext
            ? '当前浏览器不支持内置相机接口，请改用「系统相机」拍照。'
            : '内置相机需要在 HTTPS 安全地址或 localhost 下使用，请改用「系统相机」。'
        );
        return;
      }

      try {
        const videoConstraint: MediaTrackConstraints = deviceId
          ? {
              deviceId: { exact: deviceId },
              width: { ideal: 2560 },
              height: { ideal: 1920 },
            }
          : {
              facingMode: { ideal: 'environment' },
              width: { ideal: 2560 },
              height: { ideal: 1920 },
            };

        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraint,
          audio: false,
        });
        streamRef.current = stream;

        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          await videoEl.play().catch(() => {});
        }

        const track = stream.getVideoTracks()[0] || null;
        trackRef.current = track;

        // 读取硬件能力（闪光灯 / 广角变焦 / 曝光补偿）
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as ExtendedCapabilities;
          setTorchSupported(Boolean(caps.torch));
          if (caps.zoom && Number.isFinite(caps.zoom.min) && Number.isFinite(caps.zoom.max)) {
            setZoomRange(caps.zoom);
            const settings = track.getSettings() as ExtendedConstraintSet;
            const initialZoom =
              typeof settings.zoom === 'number' ? settings.zoom : Math.max(caps.zoom.min, Math.min(1, caps.zoom.max));
            setZoomValue(initialZoom);
          } else {
            setZoomRange(null);
          }
          if (
            caps.exposureCompensation &&
            Number.isFinite(caps.exposureCompensation.min) &&
            Number.isFinite(caps.exposureCompensation.max)
          ) {
            setExposureRange(caps.exposureCompensation);
          } else {
            setExposureRange(null);
          }
        } else {
          setTorchSupported(false);
          setZoomRange(null);
          setExposureRange(null);
        }

        // 枚举后置多镜头（权限授予后才能读取到真实标签）
        if (navigator.mediaDevices.enumerateDevices) {
          const all = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = all.filter((d) => d.kind === 'videoinput');
          const rears = videoInputs.filter((d) => isRearCandidate(d.label));
          const list = rears.length > 0 ? rears : videoInputs;
          setRearDevices(list);

          const activeSettingId = track?.getSettings().deviceId;
          if (activeSettingId) {
            setSelectedDeviceId(activeSettingId);
          } else if (!deviceId && list[0]) {
            setSelectedDeviceId(list[0].deviceId);
          }
        }
      } catch (err) {
        const error = err as Error;
        if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
          setErrorMsg('未获得摄像头权限，请在浏览器地址栏允许访问相机，或点击下方「系统相机」。');
        } else if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
          setErrorMsg('未检测到可用摄像头，请改用「系统相机」或从相册导入。');
        } else if (error.name === 'NotReadableError') {
          setErrorMsg('摄像头正被其他应用占用，请关闭后重试。');
        } else {
          setErrorMsg(`相机启动失败：${error.message || error.name}`);
        }
      } finally {
        setStarting(false);
      }
    },
    [stopCamera]
  );

  // 弹窗开启时启动相机，关闭时严格释放
  useEffect(() => {
    if (!open) {
      stopCamera();
      setCapturedCount(0);
      setBrightnessPct(0);
      return;
    }
    void startCamera();
    return () => {
      stopCamera();
    };
  }, [open, startCamera, stopCamera]);

  if (!open) return null;

  const handleToggleTorch = async () => {
    const track = trackRef.current;
    if (!track || !torchSupported) {
      showHint('当前镜头不支持闪光灯，可切换主摄或使用系统相机');
      return;
    }
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as ExtendedConstraintSet],
      });
      setTorchOn(next);
      showHint(next ? '闪光灯已开启' : '闪光灯已关闭');
    } catch {
      showHint('闪光灯切换失败，可能当前设备或镜头不支持');
    }
  };

  const handleApplyZoom = async (targetZoom: number) => {
    const track = trackRef.current;
    if (!track || !zoomRange) return;
    const clamped = Math.max(zoomRange.min, Math.min(zoomRange.max, targetZoom));
    try {
      await track.applyConstraints({
        advanced: [{ zoom: clamped } as ExtendedConstraintSet],
      });
      setZoomValue(clamped);
    } catch {
      showHint('当前镜头不支持该变焦倍数');
    }
  };

  const handleBrightnessChange = async (pct: number) => {
    setBrightnessPct(pct);
    const track = trackRef.current;
    if (track && exposureRange) {
      // 同步联动硬件曝光补偿（若设备支持）
      const span = exposureRange.max - exposureRange.min;
      const ratio = (pct + 50) / 130; // [-50, 80] -> [0, 1]
      const targetEv = exposureRange.min + span * Math.max(0, Math.min(1, ratio));
      try {
        await track.applyConstraints({
          advanced: [{ exposureCompensation: targetEv } as ExtendedConstraintSet],
        });
      } catch {
        // 硬件曝光不支持时依然有软件亮度滤镜兜底
      }
    }
  };

  const handleSwitchLens = (deviceId: string) => {
    if (deviceId === selectedDeviceId || starting) return;
    setSelectedDeviceId(deviceId);
    void startCamera(deviceId);
  };

  const handleShutter = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight || savingShot) return;

    setSavingShot(true);
    setFlashAnim(true);
    window.setTimeout(() => setFlashAnim(false), 140);

    try {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const canvas = document.createElement('canvas');
      canvas.width = vw;
      canvas.height = vh;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('无法创建拍照画布');

      // 将软件亮度调节同步写入实际成片
      const cssBrightness = 1 + brightnessPct / 100;
      if (brightnessPct !== 0 && 'filter' in ctx) {
        ctx.filter = `brightness(${cssBrightness.toFixed(2)})`;
      }
      ctx.drawImage(video, 0, 0, vw, vh);
      ctx.filter = 'none';

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('拍照编码失败'))),
          'image/jpeg',
          0.92
        );
      });
      canvas.width = 0;
      canvas.height = 0;

      const file = new File([blob], `量房_${Date.now()}.jpg`, { type: 'image/jpeg' });
      await onCaptureFile(file, burstMode);
      setCapturedCount((c) => c + 1);
      if (burstMode) {
        showHint(`已保存第 ${capturedCount + 1} 张`);
      }
    } catch (err) {
      const error = err as Error;
      showHint(`拍照失败：${error.message}`);
    } finally {
      setSavingShot(false);
    }
  };

  // 构建快捷变焦档位
  const zoomStops: Array<{ label: string; value: number }> = [];
  if (zoomRange) {
    if (zoomRange.min < 0.95) {
      zoomStops.push({ label: `广角 ${zoomRange.min.toFixed(1)}x`, value: zoomRange.min });
    }
    if (zoomRange.min <= 1 && zoomRange.max >= 1) {
      zoomStops.push({ label: '1x', value: 1 });
    }
    if (zoomRange.max >= 1.9) {
      zoomStops.push({ label: '2x', value: 2 });
    }
    if (zoomStops.length === 0) {
      zoomStops.push({ label: `${zoomRange.min.toFixed(1)}x`, value: zoomRange.min });
    }
  }

  const currentLensLabel = (() => {
    const idx = rearDevices.findIndex((d) => d.deviceId === selectedDeviceId);
    if (idx < 0) return '后置相机';
    return classifyLensLabel(rearDevices[idx].label, idx);
  })();

  const brightnessFilter = `brightness(${(1 + brightnessPct / 100).toFixed(2)})`;

  return (
    <div className="fixed inset-0 z-50 bg-black flex flex-col select-none">
      {/* 顶部控制条 */}
      <div className="safe-top px-3 py-2.5 bg-black/80 backdrop-blur border-b border-white/10 flex items-center justify-between gap-2 shrink-0 z-20">
        <button
          type="button"
          onClick={() => {
            stopCamera();
            onClose();
          }}
          className="h-9 px-2.5 rounded-lg bg-white/10 text-white text-xs font-bold flex items-center gap-1 active:scale-95"
        >
          <X className="w-4 h-4" />
          <span>{capturedCount > 0 ? `完成(${capturedCount})` : '关闭'}</span>
        </button>

        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-bold text-slate-300">{currentLensLabel}</span>
          <button
            type="button"
            onClick={() => setShowGrid((g) => !g)}
            className={`w-9 h-9 rounded-lg border flex items-center justify-center active:scale-95 ${
              showGrid
                ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300'
                : 'bg-white/10 border-white/15 text-slate-400'
            }`}
            title="九宫格辅助线"
          >
            <Grid3x3 className="w-4 h-4" />
          </button>
        </div>

        {/* 闪光灯开关 */}
        <button
          type="button"
          onClick={() => void handleToggleTorch()}
          className={`h-9 px-2.5 rounded-lg border text-xs font-bold flex items-center gap-1 active:scale-95 ${
            torchOn
              ? 'bg-amber-400 border-amber-200 text-[#1b1603]'
              : torchSupported
              ? 'bg-white/10 border-white/20 text-white'
              : 'bg-white/5 border-white/10 text-slate-500'
          }`}
          title={torchSupported ? '开关闪光灯/补光灯' : '当前镜头不支持闪光灯'}
        >
          {torchOn ? (
            <Flashlight className="w-4 h-4" />
          ) : (
            <FlashlightOff className="w-4 h-4" />
          )}
          <span>{torchOn ? '闪灯开' : '闪灯关'}</span>
        </button>
      </div>

      {/* 取景主体 */}
      <div className="relative flex-1 min-h-0 bg-black flex items-center justify-center overflow-hidden">
        {errorMsg ? (
          <div className="px-6 text-center space-y-4 max-w-sm">
            <AlertTriangle className="w-12 h-12 text-amber-400 mx-auto" />
            <p className="text-sm text-slate-200 leading-relaxed">{errorMsg}</p>
            <div className="flex items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => void startCamera(selectedDeviceId || undefined)}
                className="h-10 px-4 rounded-xl bg-white/10 border border-white/20 text-white text-xs font-bold flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                重试
              </button>
              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  onClose();
                  onFallbackSystemCamera();
                }}
                className="h-10 px-4 rounded-xl bg-emerald-500 text-[#052e16] text-xs font-extrabold flex items-center gap-1.5"
              >
                <Camera className="w-4 h-4" />
                改用系统相机
              </button>
            </div>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-contain transition-[filter] duration-75"
              style={{ filter: brightnessFilter }}
            />

            {/* 九宫格参考线（帮助端平墙面） */}
            {showGrid && (
              <div className="pointer-events-none absolute inset-0">
                <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/20" />
                <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/20" />
                <div className="absolute top-1/3 left-0 right-0 h-px bg-white/20" />
                <div className="absolute top-2/3 left-0 right-0 h-px bg-white/20" />
              </div>
            )}

            {/* 快门白闪动画 */}
            {flashAnim && (
              <div className="pointer-events-none absolute inset-0 bg-white/80 z-30" />
            )}

            {/* 加载提示 */}
            {starting && (
              <div className="absolute inset-0 bg-black/55 flex items-center justify-center z-20">
                <div className="px-4 py-2 rounded-full bg-black/80 border border-white/20 text-xs font-bold text-white flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                  正在启动摄像头...
                </div>
              </div>
            )}

            {/* 状态轻提示 */}
            {hintText && (
              <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 px-3.5 py-1.5 rounded-full bg-black/85 border border-emerald-500/50 text-xs font-bold text-white shadow-xl z-20 whitespace-nowrap">
                {hintText}
              </div>
            )}
          </>
        )}
      </div>

      {/* 底部拍摄控制面板 */}
      <div className="safe-bottom bg-[#0b0f14]/95 border-t border-white/10 px-3 pt-2.5 pb-3 space-y-2.5 shrink-0 z-20">
        {/* 广角 / 变焦 & 物理多镜头切换 */}
        {(zoomStops.length > 0 || rearDevices.length > 1) && (
          <div className="flex items-center justify-center gap-1.5 flex-wrap">
            {zoomStops.map((stop) => {
              const active = Math.abs(zoomValue - stop.value) < 0.12;
              return (
                <button
                  key={stop.label}
                  type="button"
                  onClick={() => void handleApplyZoom(stop.value)}
                  className={`h-8 px-3 rounded-full font-mono text-xs font-bold border active:scale-95 transition-colors ${
                    active
                      ? 'bg-emerald-500 border-emerald-300 text-[#052e16]'
                      : 'bg-white/10 border-white/15 text-slate-200'
                  }`}
                >
                  {stop.label}
                </button>
              );
            })}

            {rearDevices.length > 1 && (
              <div className="flex items-center gap-1.5 ml-1 pl-2 border-l border-white/15">
                {rearDevices.map((dev, idx) => {
                  const active = dev.deviceId === selectedDeviceId;
                  return (
                    <button
                      key={dev.deviceId}
                      type="button"
                      onClick={() => handleSwitchLens(dev.deviceId)}
                      className={`h-8 px-2.5 rounded-full text-[11px] font-bold border active:scale-95 transition-colors ${
                        active
                          ? 'bg-sky-400 border-sky-200 text-[#082f49]'
                          : 'bg-white/10 border-white/15 text-slate-200'
                      }`}
                    >
                      {classifyLensLabel(dev.label, idx)}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 单镜头无广角时的提示 */}
        {zoomStops.length === 0 && rearDevices.length <= 1 && !errorMsg && (
          <div className="text-center text-[10px] text-slate-400">
            如当前浏览器未开放超广角镜头，可点左下角「系统相机」拍完自动回传
          </div>
        )}

        {/* 图像亮度调节滑块 */}
        <div className="flex items-center gap-2.5 px-1">
          <Sun className="w-4 h-4 text-yellow-300 shrink-0" />
          <input
            type="range"
            min={-50}
            max={80}
            step={5}
            value={brightnessPct}
            onChange={(e) => void handleBrightnessChange(Number(e.target.value))}
            className="flex-1 accent-yellow-300 h-2 cursor-pointer"
            aria-label="图像亮度调节"
          />
          <span className="w-11 text-right font-mono text-xs font-bold text-yellow-200 tabular-nums">
            {brightnessPct > 0 ? `+${brightnessPct}%` : `${brightnessPct}%`}
          </span>
          {brightnessPct !== 0 && (
            <button
              type="button"
              onClick={() => void handleBrightnessChange(0)}
              className="w-7 h-7 rounded-lg bg-white/10 text-slate-300 flex items-center justify-center shrink-0"
              title="亮度归零"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* 底部快门行 */}
        <div className="flex items-center justify-between px-2 pt-0.5">
          {/* 左：系统相机兜底 */}
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
              onFallbackSystemCamera();
            }}
            className="w-20 h-11 rounded-xl bg-white/10 border border-white/15 text-slate-200 text-[11px] font-bold flex flex-col items-center justify-center active:scale-95"
          >
            <Camera className="w-4 h-4 mb-0.5 text-sky-300" />
            系统相机
          </button>

          {/* 中：大号快门按钮 */}
          <button
            type="button"
            disabled={Boolean(errorMsg) || starting || savingShot}
            onClick={() => void handleShutter()}
            className="w-16 h-16 rounded-full border-4 border-white flex items-center justify-center active:scale-90 transition-transform disabled:opacity-35"
            aria-label="拍摄"
          >
            <span className="w-12 h-12 rounded-full bg-white flex items-center justify-center">
              {capturedCount > 0 && burstMode && (
                <span className="font-mono text-sm font-extrabold text-black">
                  {capturedCount}
                </span>
              )}
            </span>
          </button>

          {/* 右：连拍开关 / 完成 */}
          <button
            type="button"
            onClick={() => {
              if (burstMode && capturedCount > 0) {
                stopCamera();
                onClose();
              } else {
                setBurstMode((b) => !b);
              }
            }}
            className={`w-20 h-11 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center active:scale-95 ${
              burstMode
                ? capturedCount > 0
                  ? 'bg-emerald-500 border-emerald-300 text-[#052e16]'
                  : 'bg-yellow-400/20 border-yellow-300/60 text-yellow-200'
                : 'bg-white/10 border-white/15 text-slate-300'
            }`}
          >
            {burstMode && capturedCount > 0 ? (
              <>
                <Check className="w-4 h-4 mb-0.5" />
                完成({capturedCount})
              </>
            ) : (
              <>
                <Layers className="w-4 h-4 mb-0.5" />
                {burstMode ? '连拍开' : '单拍模式'}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
