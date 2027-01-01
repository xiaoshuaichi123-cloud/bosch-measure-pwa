import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Plus, X } from 'lucide-react';
import { useVisualViewport } from '../hooks/useVisualViewport';

interface TextNoteModalProps {
  open: boolean;
  title: string;
  initialText?: string;
  placeholder?: string;
  presets?: string[];
  onQuickAddPreset?: (word: string) => void;
  onConfirm: (text: string) => void;
  onClose: () => void;
}

export function TextNoteModal({
  open,
  title,
  initialText = '',
  placeholder = '输入说明文字...',
  presets = [],
  onQuickAddPreset,
  onConfirm,
  onClose,
}: TextNoteModalProps) {
  const [value, setValue] = useState(initialText);
  const [showPresets, setShowPresets] = useState(false);
  const vp = useVisualViewport(open);
  const openedAtRef = useRef(0);
  const backdropDownRef = useRef(false);
  const sawPointerDownSinceOpenRef = useRef(false);

  useLayoutEffect(() => {
    if (open) {
      openedAtRef.current = performance.now();
      backdropDownRef.current = false;
      sawPointerDownSinceOpenRef.current = false;
    }
  }, [open]);

  useEffect(() => {
    if (open) {
      setValue(initialText);
      setShowPresets(false);
    }
  }, [open, initialText]);

  if (!open) return null;

  const trimmed = value.trim();
  const canAddPreset =
    Boolean(onQuickAddPreset) && trimmed.length > 0 && !presets.includes(trimmed);

  return (
    <div
      className="fixed inset-x-0 z-50 bg-black/75 backdrop-blur-sm flex items-start justify-center p-3 sm:items-center sm:p-4 overflow-y-auto"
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
        className="w-full sm:max-w-sm bg-[#111720] border border-canvas-border rounded-2xl p-3.5 shadow-2xl space-y-2.5 max-h-full overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-white">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg bg-canvas-elevated flex items-center justify-center text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <input
            type="text"
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onConfirm(value.trim());
            }}
            placeholder={placeholder}
            className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-canvas-bg border border-emerald-500/50 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-400"
          />
          {presets.length > 0 && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setShowPresets((v) => !v)}
              className="h-10 px-2.5 rounded-xl bg-canvas-elevated border border-canvas-border text-[11px] font-bold text-slate-300 flex items-center gap-0.5 shrink-0"
            >
              常用
              {showPresets ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>

        {/* 可折叠自定义候选词 + 一键存为常用词 */}
        {(showPresets || canAddPreset) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {showPresets &&
              presets.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setValue(preset);
                    setShowPresets(false);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-canvas-elevated border border-canvas-border text-xs text-slate-200 font-medium active:bg-emerald-500/20"
                >
                  {preset}
                </button>
              ))}
            {canAddPreset && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onQuickAddPreset?.(trimmed)}
                className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/45 text-xs text-emerald-300 font-bold flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                存为常用词
              </button>
            )}
          </div>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 h-10 rounded-xl bg-canvas-elevated border border-canvas-border text-slate-300 text-xs font-bold"
          >
            取消
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onConfirm(value.trim())}
            className="flex-1 h-10 rounded-xl bg-emerald-500 text-[#052e16] text-xs font-extrabold flex items-center justify-center gap-1"
          >
            <Check className="w-4 h-4" />
            保存
          </button>
        </div>
      </div>
    </div>
  );
}
