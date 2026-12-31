import { useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Delete, Plus, X } from 'lucide-react';
import { useVisualViewport } from '../hooks/useVisualViewport';

interface KeypadModalProps {
  open: boolean;
  initialValueMm: number | null;
  initialLabel?: string;
  stepMm: number;
  stepPresets: number[];
  labelPresets: string[];
  onStepChange: (step: number) => void;
  onQuickAddLabelPreset?: (word: string) => void;
  onConfirm: (valueMm: number | null, label: string) => void;
  onClose: () => void;
}

const KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '00', '0', 'BACK'] as const;

export function KeypadModal({
  open,
  initialValueMm,
  initialLabel = '',
  stepMm,
  stepPresets,
  labelPresets,
  onStepChange,
  onQuickAddLabelPreset,
  onConfirm,
  onClose,
}: KeypadModalProps) {
  const [text, setText] = useState('');
  const [label, setLabel] = useState('');
  const [stepInput, setStepInput] = useState(String(stepMm));
  const [remarkFocused, setRemarkFocused] = useState(false);
  const [showPresets, setShowPresets] = useState(false);

  const vp = useVisualViewport(open);

  useEffect(() => {
    if (open) {
      setText(initialValueMm !== null ? String(initialValueMm) : '');
      setLabel(initialLabel || '');
      setStepInput(String(stepMm > 0 ? stepMm : 10));
      setRemarkFocused(false);
      setShowPresets(false);
    }
  }, [open, initialValueMm, initialLabel, stepMm]);

  if (!open) return null;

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
    const cur = parseInt(text || '0', 10);
    const next = Math.max(0, Math.min(999999, cur + delta));
    setText(String(next));
  };

  const handleSubmit = () => {
    const trimmed = text.trim();
    if (!trimmed) {
      onConfirm(null, label.trim());
      return;
    }
    const parsed = parseInt(trimmed, 10);
    if (Number.isFinite(parsed) && parsed >= 0) {
      onConfirm(parsed, label.trim());
    }
  };

  // 当系统软键盘弹出（编辑备注或步长）时，自动收起自绘数字键区，保证全部按钮在键盘上方可见
  const compactForKeyboard = remarkFocused || vp.isKeyboardOpen;
  const trimmedLabel = label.trim();
  const canSaveNewPreset =
    Boolean(onQuickAddLabelPreset) &&
    trimmedLabel.length > 0 &&
    !labelPresets.includes(trimmedLabel);

  return (
    <div
      className="fixed inset-x-0 z-50 bg-black/75 backdrop-blur-sm flex items-start justify-center p-2.5 sm:items-center sm:p-4 overflow-y-auto"
      style={{ top: vp.offsetTop, height: vp.height }}
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-sm max-h-full flex flex-col bg-[#111720] border border-canvas-border rounded-2xl p-3.5 shadow-2xl overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-bold text-white">手动输入尺寸</h3>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg bg-canvas-elevated flex items-center justify-center text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 读数显示 */}
        <div className="bg-[#070a0e] border border-emerald-500/40 rounded-xl px-3.5 py-2 mb-2 flex items-baseline justify-between">
          <span className="font-mono text-3xl font-extrabold text-emerald-400 tabular-nums tracking-tight">
            {text || '0'}
          </span>
          <span className="font-mono text-xs font-bold text-slate-400">mm</span>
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
                onClick={() => setText('')}
                className="ml-auto h-7 px-2 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300 text-[11px] font-bold shrink-0 active:scale-95"
              >
                清空
              </button>
            </div>
          </>
        )}

        {/* 可选备注输入 + 可折叠自定义候选词 */}
        <div className="space-y-1.5 mb-2">
          <div className="flex items-center gap-1.5">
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
              className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-canvas-bg border border-canvas-border focus:border-emerald-400 focus:outline-none text-xs text-slate-100 placeholder-slate-500"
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

          {(showPresets || remarkFocused) && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {labelPresets.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setLabel(preset);
                    setShowPresets(false);
                  }}
                  className="px-2 py-1 rounded-md bg-canvas-elevated border border-canvas-border text-[11px] text-slate-200 font-medium active:bg-emerald-500/20"
                >
                  {preset}
                </button>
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
