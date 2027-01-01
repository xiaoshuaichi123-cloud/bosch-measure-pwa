import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronUp, Delete, Plus, X } from 'lucide-react';
import { useVisualViewport } from '../hooks/useVisualViewport';
import type { TriClearanceData } from '../types/measure';
import {
  DEFAULT_CLEARANCE_TOLERANCE_MM,
  TRI_SLOT_LABELS,
  getTriClearanceStats,
  normalizeTriSamples,
} from '../utils/clearance';

interface KeypadModalProps {
  open: boolean;
  initialValueMm: number | null;
  initialLabel?: string;
  initialStepAdjusted?: boolean;
  stepMm: number;
  stepPresets: number[];
  labelPresets: string[];
  triClearance?: TriClearanceData;
  initialTriSlot?: 0 | 1 | 2;
  clearanceToleranceMm?: number;
  onStepChange: (step: number) => void;
  onQuickAddLabelPreset?: (word: string) => void;
  onRemoveLabelPreset?: (word: string) => void;
  onConfirm: (valueMm: number | null, label: string, stepAdjusted: boolean) => void;
  onConfirmTri?: (
    tri: TriClearanceData,
    minMm: number | null,
    label: string,
    stepAdjusted: boolean
  ) => void;
  onClose: () => void;
}

const KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '00', '0', 'BACK'] as const;

export function KeypadModal({
  open,
  initialValueMm,
  initialLabel = '',
  initialStepAdjusted = false,
  stepMm,
  stepPresets,
  labelPresets,
  triClearance,
  initialTriSlot = 0,
  clearanceToleranceMm = DEFAULT_CLEARANCE_TOLERANCE_MM,
  onStepChange,
  onQuickAddLabelPreset,
  onRemoveLabelPreset,
  onConfirm,
  onConfirmTri,
  onClose,
}: KeypadModalProps) {
  const [text, setText] = useState('');
  const [label, setLabel] = useState('');
  const [stepInput, setStepInput] = useState(String(stepMm));
  const [wasStepAdjusted, setWasStepAdjusted] = useState(false);
  const [stepDelta, setStepDelta] = useState(0);
  const [remarkFocused, setRemarkFocused] = useState(false);
  const [showPresets, setShowPresets] = useState(false);
  const [addingPreset, setAddingPreset] = useState(false);
  const [newPresetDraft, setNewPresetDraft] = useState('');
  const [managingPresets, setManagingPresets] = useState(false);
  const [triSamples, setTriSamples] = useState<[number | null, number | null, number | null]>([
    null,
    null,
    null,
  ]);
  const [triSlot, setTriSlot] = useState<0 | 1 | 2>(0);

  const vp = useVisualViewport(open);
  // 防 Ghost Click 护盾：拦截打开弹窗前画布 pointerup 残留的合成 click（同时覆盖遮罩与弹窗内部「确认填入/关闭/数字键」）
  const openedAtRef = useRef(0);
  const backdropDownRef = useRef(false);
  const sawPointerDownSinceOpenRef = useRef(false);
  const wasOpenRef = useRef(false);
  const stepMmRef = useRef(stepMm);
  stepMmRef.current = stepMm;

  useLayoutEffect(() => {
    if (open) {
      openedAtRef.current = performance.now();
      backdropDownRef.current = false;
      sawPointerDownSinceOpenRef.current = false;
    }
  }, [open]);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      if (triClearance) {
        const norm = normalizeTriSamples(triClearance.samples);
        setTriSamples(norm);
        setTriSlot(initialTriSlot);
        setText(norm[initialTriSlot] !== null ? String(norm[initialTriSlot]) : '');
      } else {
        setText(initialValueMm !== null ? String(initialValueMm) : '');
      }
      setLabel(initialLabel || '');
      const latestStep = stepMmRef.current;
      setStepInput(String(latestStep > 0 ? latestStep : 10));
      setWasStepAdjusted(Boolean(initialStepAdjusted));
      setStepDelta(0);
      setRemarkFocused(false);
      setShowPresets(false);
      setAddingPreset(false);
      setNewPresetDraft('');
      setManagingPresets(false);
    }
    wasOpenRef.current = open;
  }, [open, initialValueMm, initialLabel, initialStepAdjusted, triClearance, initialTriSlot]);

  if (!open) return null;

  const parseDraftText = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = parseInt(trimmed, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  };

  const liveTriSamples: [number | null, number | null, number | null] = [...triSamples];
  if (triClearance) {
    liveTriSamples[triSlot] = parseDraftText(text);
  }
  const liveTriStats = triClearance
    ? getTriClearanceStats(
        {
          samples: liveTriSamples,
          toleranceMm: triClearance.toleranceMm ?? clearanceToleranceMm,
        },
        clearanceToleranceMm
      )
    : null;

  const handleSwitchTriSlot = (nextSlot: 0 | 1 | 2) => {
    if (!triClearance || nextSlot === triSlot) return;
    const updated: [number | null, number | null, number | null] = [...triSamples];
    updated[triSlot] = parseDraftText(text);
    setTriSamples(updated);
    setTriSlot(nextSlot);
    setText(updated[nextSlot] !== null ? String(updated[nextSlot]) : '');
  };

  const activeStep = (() => {
    const n = parseInt(stepInput, 10);
    return Number.isFinite(n) && n > 0 ? Math.min(9999, n) : 10;
  })();

  const handleStepInputChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 4);
    setStepInput(digits);
    const parsed = parseInt(digits, 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      onStepChange(parsed);
    }
  };

  const applyPresetStep = (val: number) => {
    setStepInput(String(val));
    onStepChange(val);
  };

  const handleKey = (k: (typeof KEYS)[number]) => {
    if (k === 'BACK') {
      setText((prev) => prev.slice(0, -1));
      return;
    }
    setText((prev) => {
      const next = prev + k;
      if (next.length > 6) return prev;
      return next.replace(/^0+(?=\d)/, '');
    });
  };

  const handleAdjust = (delta: number) => {
    const parsedCur = parseInt(text || '0', 10);
    const cur = Number.isFinite(parsedCur) ? parsedCur : 0;
    const next = Math.max(0, Math.min(999999, cur + delta));
    setText(String(next));
    setStepDelta((d) => d + delta);
  };

  const hasValueForStep = triClearance
    ? liveTriSamples.some((v) => v !== null)
    : text.trim().length > 0;
  const isStepAdjusted = hasValueForStep && (wasStepAdjusted || stepDelta !== 0);

  const handleSubmit = () => {
    if (triClearance && onConfirmTri) {
      const updated: [number | null, number | null, number | null] = [...triSamples];
      updated[triSlot] = parseDraftText(text);
      const stats = getTriClearanceStats(
        {
          samples: updated,
          toleranceMm: triClearance.toleranceMm ?? clearanceToleranceMm,
        },
        clearanceToleranceMm
      );
      onConfirmTri(
        {
          samples: updated,
          toleranceMm: triClearance.toleranceMm ?? clearanceToleranceMm,
        },
        stats?.minMm ?? null,
        label.trim(),
        Boolean(stats?.minMm !== null && (wasStepAdjusted || stepDelta !== 0))
      );
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) {
      onConfirm(null, label.trim(), false);
      return;
    }
    const parsed = parseInt(trimmed, 10);
    if (Number.isFinite(parsed) && parsed >= 0) {
      onConfirm(parsed, label.trim(), wasStepAdjusted || stepDelta !== 0);
    }
  };

  const handleAddCustomPreset = () => {
    const w = newPresetDraft.trim();
    if (!w) return;
    onQuickAddLabelPreset?.(w);
    setLabel(w);
    setNewPresetDraft('');
    setAddingPreset(false);
  };

  // 当系统软键盘弹出（编辑备注、添加常用词或步长）时，自动收起自绘数字键区，保证全部按钮在键盘上方可见
  const compactForKeyboard = remarkFocused || addingPreset || vp.isKeyboardOpen;
  const trimmedLabel = label.trim();
  const canSaveNewPreset =
    Boolean(onQuickAddLabelPreset) &&
    trimmedLabel.length > 0 &&
    !labelPresets.includes(trimmedLabel);

  return (
    <div
      className="fixed inset-x-0 z-50 bg-black/75 backdrop-blur-sm flex items-start justify-center p-2.5 sm:items-center sm:p-4 overflow-y-auto"
      style={{ top: vp.offsetTop, height: vp.height }}
      onPointerDownCapture={() => {
        sawPointerDownSinceOpenRef.current = true;
      }}
      onClickCapture={(e) => {
        if (
          e.detail !== 0 &&
          !sawPointerDownSinceOpenRef.current &&
          performance.now() - openedAtRef.current < 450
        ) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onPointerDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        if (!backdropDownRef.current) return;
        if (performance.now() - openedAtRef.current < 380) return;
        backdropDownRef.current = false;
        onClose();
      }}
    >
      <div
        className="w-full sm:max-w-sm max-h-full flex flex-col bg-[#111720] border border-canvas-border rounded-2xl p-3.5 shadow-2xl overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-bold text-white">
            {triClearance ? '三段净空输入（自动取最小）' : '手动输入尺寸'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg bg-canvas-elevated flex items-center justify-center text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 三段净空段位切换条 */}
        {triClearance && liveTriStats && (
          <div className="mb-2 space-y-1.5">
            <div className="grid grid-cols-3 gap-1.5">
              {([0, 1, 2] as const).map((idx) => {
                const active = triSlot === idx;
                const val = liveTriStats.samples[idx];
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSwitchTriSlot(idx)}
                    className={`h-9 rounded-lg border text-xs font-bold flex items-center justify-center gap-1 transition-colors ${
                      active
                        ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                        : 'bg-canvas-elevated border-canvas-border text-slate-300'
                    }`}
                  >
                    <span>{TRI_SLOT_LABELS[idx]}</span>
                    <span className="font-mono text-[11px]">
                      {val !== null ? val : '待测'}
                    </span>
                  </button>
                );
              })}
            </div>
            <div
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center justify-between ${
                liveTriStats.isOverTolerance
                  ? 'bg-rose-500/20 border-rose-400/60 text-rose-200'
                  : 'bg-[#0b1017] border-canvas-border text-sky-200'
              }`}
            >
              <span>
                最小净空：{liveTriStats.minMm !== null ? `${liveTriStats.minMm} mm` : '--'}
              </span>
              <span className="inline-flex items-center gap-1 font-mono">
                {liveTriStats.isOverTolerance && <AlertTriangle className="w-3 h-3 text-rose-300" />}
                {liveTriStats.spreadMm !== null
                  ? `极差 ${liveTriStats.spreadMm}mm`
                  : `阈值 ${liveTriStats.toleranceMm}mm`}
              </span>
            </div>
          </div>
        )}

        {/* 读数显示：已设置减尺值时文字与边框改为红色，未设置保持默认样式 */}
        <div
          className={`rounded-xl px-3.5 py-2 mb-2 flex items-baseline justify-between border transition-colors ${
            isStepAdjusted
              ? 'bg-red-950/20 border-red-500/75'
              : 'bg-[#070a0e] border-emerald-500/40'
          }`}
        >
          <span
            className={`font-mono text-3xl font-extrabold tabular-nums tracking-tight ${
              isStepAdjusted ? 'text-red-400' : 'text-emerald-400'
            }`}
          >
            {text || '0'}
          </span>
          <div className="flex items-center gap-1.5">
            {isStepAdjusted && (
              <button
                type="button"
                onClick={() => {
                  setWasStepAdjusted(false);
                  setStepDelta(0);
                }}
                className="h-5 px-1.5 rounded bg-red-500/20 border border-red-400/60 text-[10px] font-bold text-red-300 flex items-center gap-0.5 active:scale-95"
                title="点击取消已减尺标记"
              >
                <span>已减尺</span>
                <X className="w-2.5 h-2.5" />
              </button>
            )}
            <span className="font-mono text-xs font-bold text-slate-400">mm</span>
          </div>
        </div>

        {/* 自定义减尺 / 加尺区 */}
        {!remarkFocused && (
          <>
            <div className="grid grid-cols-[1fr_78px_1fr] gap-1.5 mb-1.5">
              <button
                type="button"
                onClick={() => handleAdjust(-activeStep)}
                className="h-10 rounded-xl bg-amber-500/20 border border-amber-400/55 text-amber-200 font-mono text-sm font-extrabold active:scale-95"
              >
                -{activeStep}
              </button>

              <div className="relative">
                <input
                  type="text"
                  inputMode="numeric"
                  value={stepInput}
                  onChange={(e) => handleStepInputChange(e.target.value)}
                  placeholder="步长"
                  className="w-full h-10 px-1.5 rounded-xl bg-canvas-bg border border-canvas-border focus:border-emerald-400 focus:outline-none font-mono text-sm font-bold text-center text-white"
                />
                <span className="pointer-events-none absolute bottom-0.5 left-1/2 -translate-x-1/2 text-[8px] text-slate-500 leading-none">
                  减尺值
                </span>
              </div>

              <button
                type="button"
                onClick={() => handleAdjust(activeStep)}
                className="h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/55 text-emerald-200 font-mono text-sm font-extrabold active:scale-95"
              >
                +{activeStep}
              </button>
            </div>

            <div className="flex items-center gap-1 mb-2 overflow-x-auto">
              {stepPresets.map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => applyPresetStep(val)}
                  className={`h-7 px-2 rounded-lg font-mono text-[11px] font-bold border shrink-0 active:scale-95 ${
                    activeStep === val
                      ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                      : 'bg-canvas-elevated border-canvas-border text-slate-300'
                  }`}
                >
                  {val}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setText('');
                  setWasStepAdjusted(false);
                  setStepDelta(0);
                }}
                className="ml-auto h-7 px-2 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300 text-[11px] font-bold shrink-0 active:scale-95"
              >
                清空
              </button>
            </div>
          </>
        )}

        {/* 可选备注输入：非空时用独立亮青蓝色标记，为空时不显示特殊颜色 */}
        <div className="space-y-1.5 mb-2">
          <div className="flex items-center gap-1.5">
            {trimmedLabel.length > 0 && (
              <span className="h-9 px-2 rounded-lg bg-cyan-500/20 border border-cyan-400/60 text-[10px] font-extrabold text-cyan-200 flex items-center shrink-0">
                备注
              </span>
            )}
            <input
              type="text"
              value={label}
              onFocus={() => setRemarkFocused(true)}
              onBlur={() => {
                window.setTimeout(() => setRemarkFocused(false), 120);
              }}
              onChange={(e) => setLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  (e.target as HTMLInputElement).blur();
                }
              }}
              placeholder="可选备注（如：净宽 / 扣板厚）"
              className={`flex-1 min-w-0 h-9 px-3 rounded-lg border focus:outline-none text-xs placeholder-slate-500 transition-colors ${
                trimmedLabel.length > 0
                  ? 'bg-cyan-950/35 border-cyan-400/80 text-cyan-200 focus:border-cyan-300'
                  : 'bg-canvas-bg border-canvas-border text-slate-100 focus:border-emerald-400'
              }`}
            />
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setShowPresets((v) => !v)}
              className="h-9 px-2 rounded-lg bg-canvas-elevated border border-canvas-border text-[11px] font-bold text-slate-300 flex items-center gap-0.5 shrink-0"
            >
              常用
              {showPresets ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          </div>

          {(showPresets || remarkFocused || addingPreset) && (
            <div className="space-y-1.5 pt-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {labelPresets.map((preset) => (
                  <span
                    key={preset}
                    className="inline-flex items-center gap-1 rounded-md bg-canvas-elevated border border-canvas-border text-[11px] text-slate-200 font-medium"
                  >
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setLabel(preset);
                        if (!managingPresets) setShowPresets(false);
                      }}
                      className="px-2 py-1 active:bg-emerald-500/20"
                    >
                      {preset}
                    </button>
                    {managingPresets && onRemoveLabelPreset && (
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onRemoveLabelPreset(preset)}
                        className="pr-1.5 text-rose-300"
                        aria-label={`删除 ${preset}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                ))}

                {canSaveNewPreset && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onQuickAddLabelPreset?.(trimmedLabel)}
                    className="px-2 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/40 text-[11px] text-emerald-300 font-bold flex items-center gap-0.5"
                  >
                    <Plus className="w-3 h-3" />
                    存为常用
                  </button>
                )}

                {onQuickAddLabelPreset && !addingPreset && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setAddingPreset(true)}
                    className="px-2 py-1 rounded-md bg-sky-500/15 border border-sky-400/45 text-[11px] text-sky-300 font-bold flex items-center gap-0.5"
                  >
                    <Plus className="w-3 h-3" />
                    添加常用
                  </button>
                )}

                {onRemoveLabelPreset && labelPresets.length > 0 && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setManagingPresets((v) => !v)}
                    className="px-2 py-1 rounded-md bg-canvas-bg border border-canvas-border text-[10px] text-slate-400 font-bold"
                  >
                    {managingPresets ? '完成管理' : '管理'}
                  </button>
                )}
              </div>

              {addingPreset && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    autoFocus
                    value={newPresetDraft}
                    onChange={(e) => setNewPresetDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddCustomPreset();
                    }}
                    placeholder="输入要长期保存的常用备注"
                    className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-canvas-bg border border-sky-400/60 text-xs text-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleAddCustomPreset}
                    className="h-8 px-2.5 rounded-lg bg-sky-500 text-[#082f49] text-xs font-extrabold shrink-0"
                  >
                    添加
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setAddingPreset(false);
                      setNewPresetDraft('');
                    }}
                    className="h-8 px-2 rounded-lg bg-canvas-elevated border border-canvas-border text-[11px] text-slate-300 shrink-0"
                  >
                    取消
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 数字键盘区：软键盘弹出时自动折叠，杜绝遮挡确认按钮 */}
        {!compactForKeyboard && (
          <div className="grid grid-cols-3 gap-1.5 mb-2.5">
            {KEYS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => handleKey(k)}
                className="h-12 rounded-xl bg-[#1a2432] border border-canvas-border text-white font-mono text-xl font-bold flex items-center justify-center active:bg-emerald-500/25 active:scale-95 transition-transform"
              >
                {k === 'BACK' ? <Delete className="w-5 h-5 text-amber-300" /> : k}
              </button>
            ))}
          </div>
        )}

        <div className="flex gap-2">
          {compactForKeyboard && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                (document.activeElement as HTMLElement | null)?.blur?.();
                setRemarkFocused(false);
              }}
              className="h-11 px-3 rounded-xl bg-canvas-elevated border border-canvas-border text-slate-200 text-xs font-bold shrink-0"
            >
              返回数字键
            </button>
          )}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleSubmit}
            className="flex-1 h-11 rounded-xl bg-emerald-500 text-[#052e16] font-extrabold text-sm flex items-center justify-center gap-1.5 active:scale-[0.98]"
          >
            <Check className="w-5 h-5" />
            确认填入
          </button>
        </div>
      </div>
    </div>
  );
}
