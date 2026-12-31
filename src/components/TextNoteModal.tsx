import { useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import { TEXT_PRESETS } from '../types/measure';

interface TextNoteModalProps {
  open: boolean;
  title: string;
  initialText?: string;
  placeholder?: string;
  showPresets?: boolean;
  onConfirm: (text: string) => void;
  onClose: () => void;
}

export function TextNoteModal({
  open,
  title,
  initialText = '',
  placeholder = '输入说明文字...',
  showPresets = true,
  onConfirm,
  onClose,
}: TextNoteModalProps) {
  const [value, setValue] = useState(initialText);

  useEffect(() => {
    if (open) setValue(initialText);
  }, [open, initialText]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-sm bg-[#111720] border-t sm:border border-canvas-border rounded-t-2xl sm:rounded-2xl p-4 safe-bottom shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-white">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-canvas-elevated flex items-center justify-center text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <input
          type="text"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onConfirm(value.trim());
          }}
          placeholder={placeholder}
          className="w-full h-11 px-3 rounded-xl bg-canvas-bg border border-emerald-500/50 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-400 mb-3"
        />

        {showPresets && (
          <div className="flex flex-wrap gap-1.5 mb-3">
            {TEXT_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setValue(preset)}
                className="px-2.5 py-1.5 rounded-lg bg-canvas-elevated border border-canvas-border text-xs text-slate-200 font-medium active:bg-emerald-500/20"
              >
                {preset}
              </button>
            ))}
          </div>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 h-11 rounded-xl bg-canvas-elevated border border-canvas-border text-slate-300 text-xs font-bold"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => onConfirm(value.trim())}
            className="flex-1 h-11 rounded-xl bg-emerald-500 text-[#052e16] text-xs font-extrabold flex items-center justify-center gap-1"
          >
            <Check className="w-4 h-4" />
            保存
          </button>
        </div>
      </div>
    </div>
  );
}
