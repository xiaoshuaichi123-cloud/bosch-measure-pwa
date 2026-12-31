import { useEffect, useState } from 'react';
import { Check, Delete, X } from 'lucide-react';

interface KeypadModalProps {
  open: boolean;
  initialValueMm: number | null;
  initialLabel?: string;
  stepMm: number;
  onStepChange: (step: number) => void;
  onConfirm: (valueMm: number | null, label: string) => void;
  onClose: () => void;
}

const KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '00', '0', 'BACK'] as const;
const STEP_PRESETS = [5, 10, 15, 18, 20, 50] as const;

export function KeypadModal({
  open,
  initialValueMm,
  initialLabel = '',
  stepMm,
  onStepChange,
  onConfirm,
  onClose,
}: KeypadModalProps) {
  const [text, setText] = useState('');
  const [label, setLabel] = useState('');
  const [stepInput, setStepInput] = useState(String(stepMm));

  useEffect(() => {
    if (open) {
      setText(initialValueMm !== null ? String(initialValueMm) : '');
      setLabel(initialLabel || '');
      setStepInput(String(stepMm > 0 ? stepMm : 10));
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

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-sm bg-[#111720] border-t sm:border border-canvas-border rounded-t-2xl sm:rounded-2xl p-4 safe-bottom shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-2.5">
          <h3 className="text-sm font-bold text-white">手动输入尺寸</h3>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-canvas-elevated flex items-center justify-center text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 超大读数显示 */}
        <div className="bg-[#070a0e] border border-emerald-500/40 rounded-xl px-4 py-2.5 mb-2.5 flex items-baseline justify-between">
          <span className="font-mono text-4xl font-extrabold text-emerald-400 tabular-nums tracking-tight">
            {text || '0'}
          </span>
          <span className="font-mono text-sm font-bold text-slate-400">mm</span>
        </div>

        {/* 自定义减尺 / 加尺区 */}
        <div className="grid grid-cols-[1fr_86px_1fr] gap-2 mb-2">
          <button
            type="button"
            onClick={() => handleAdjust(-activeStep)}
            className="h-11 rounded-xl bg-amber-500/20 border border-amber-400/55 text-amber-200 font-mono text-base font-extrabold active:scale-95 transition-transform"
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
              title="自定义减尺/加尺步长 (mm)"
              className="w-full h-11 px-2 rounded-xl bg-canvas-bg border border-canvas-border focus:border-emerald-400 focus:outline-none font-mono text-sm font-bold text-center text-white"
            />
            <span className="pointer-events-none absolute bottom-0.5 left-1/2 -translate-x-1/2 text-[8px] text-slate-500 leading-none">
              减尺值
            </span>
          </div>

          <button
            type="button"
            onClick={() => handleAdjust(activeStep)}
            className="h-11 rounded-xl bg-emerald-500/20 border border-emerald-400/55 text-emerald-200 font-mono text-base font-extrabold active:scale-95 transition-transform"
          >
            +{activeStep}
          </button>
        </div>

        {/* 常用减尺步长快选 + 清空 */}
        <div className="flex items-center gap-1.5 mb-2.5 overflow-x-auto">
          {STEP_PRESETS.map((val) => (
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
            className="ml-auto h-7 px-2.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300 text-[11px] font-bold shrink-0 active:scale-95"
          >
            清空
          </button>
        </div>

        {/* 选填短备注 */}
        <div className="mb-2.5">
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="可选备注，如：净宽 / 扣板厚 / 窗台高"
            className="w-full h-9 px-3 rounded-lg bg-canvas-bg border border-canvas-border text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500"
          />
        </div>

        {/* 大号数字键盘 */}
        <div className="grid grid-cols-3 gap-2 mb-3">
          {KEYS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => handleKey(k)}
              className="h-13 py-3 rounded-xl bg-[#1a2432] border border-canvas-border text-white font-mono text-2xl font-bold flex items-center justify-center active:bg-emerald-500/25 active:scale-95 transition-transform"
            >
              {k === 'BACK' ? <Delete className="w-6 h-6 text-amber-300" /> : k}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleSubmit}
          className="w-full h-12 rounded-xl bg-emerald-500 text-[#052e16] font-extrabold text-sm flex items-center justify-center gap-2 active:scale-[0.98]"
        >
          <Check className="w-5 h-5" />
          确认填入
        </button>
      </div>
    </div>
  );
}
