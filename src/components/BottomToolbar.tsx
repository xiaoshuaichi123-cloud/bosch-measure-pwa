import {
  Camera,
  Keyboard,
  Lock,
  MoveRight,
  Square,
  Trash2,
  Type,
  Undo2,
} from 'lucide-react';
import type { ToolMode } from '../types/measure';

interface BottomToolbarProps {
  tool: ToolMode;
  onToolChange: (tool: ToolMode) => void;
  onAddPhoto: () => void;
  onManualInput: () => void;
  onUndo: () => void;
  onDelete: () => void;
  canUndo: boolean;
  canDelete: boolean;
  canManualInput: boolean;
  isSelectedLocked?: boolean;
}

export function BottomToolbar({
  tool,
  onToolChange,
  onAddPhoto,
  onManualInput,
  onUndo,
  onDelete,
  canUndo,
  canDelete,
  canManualInput,
  isSelectedLocked = false,
}: BottomToolbarProps) {
  const toolBtnClass = (active: boolean) =>
    `flex-1 min-w-0 h-14 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-all active:scale-95 ${
      active
        ? 'bg-emerald-500 text-[#052e16] shadow-[0_0_14px_rgba(34,197,94,0.35)]'
        : 'bg-canvas-elevated text-slate-300 border border-canvas-border'
    }`;

  const actionBtnClass = (enabled: boolean, danger = false, locked = false) =>
    `flex-1 min-w-0 h-14 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold border transition-all ${
      locked
        ? 'bg-amber-500/10 border-amber-500/35 text-amber-300/70 active:scale-95'
        : enabled
        ? danger
          ? 'bg-rose-500/15 border-rose-500/45 text-rose-300 active:scale-95'
          : 'bg-canvas-elevated border-canvas-border text-slate-200 active:scale-95'
        : 'bg-canvas-surface border-canvas-border/50 text-slate-600 cursor-not-allowed'
    }`;

  return (
    <nav className="safe-bottom shrink-0 z-30 bg-[#0d1219]/95 backdrop-blur border-t border-canvas-border px-1.5 py-1.5">
      <div className="flex items-center gap-1 max-w-2xl mx-auto">
        <button
          type="button"
          onClick={onAddPhoto}
          className="flex-1 min-w-0 h-14 rounded-xl bg-sky-500/15 border border-sky-500/40 text-sky-300 flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold active:scale-95"
        >
          <Camera className="w-5 h-5" />
          <span>拍照</span>
        </button>

        <button
          type="button"
          onClick={() => onToolChange('line')}
          className={toolBtnClass(tool === 'line')}
        >
          <MoveRight className="w-5 h-5" />
          <span>画线</span>
        </button>

        <button
          type="button"
          onClick={() => onToolChange('rect')}
          className={toolBtnClass(tool === 'rect')}
        >
          <Square className="w-4 h-4" />
          <span>矩形</span>
        </button>

        <button
          type="button"
          onClick={() => onToolChange('text')}
          className={toolBtnClass(tool === 'text')}
        >
          <Type className="w-5 h-5" />
          <span>文字</span>
        </button>

        <button
          type="button"
          onClick={onManualInput}
          disabled={!canManualInput}
          className={actionBtnClass(canManualInput, false, isSelectedLocked)}
        >
          {isSelectedLocked ? (
            <Lock className="w-4 h-4 text-amber-300" />
          ) : (
            <Keyboard className="w-5 h-5 text-yellow-300" />
          )}
          <span>手输</span>
        </button>

        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          className={actionBtnClass(canUndo)}
        >
          <Undo2 className="w-5 h-5" />
          <span>撤销</span>
        </button>

        <button
          type="button"
          onClick={onDelete}
          disabled={!canDelete}
          className={actionBtnClass(canDelete, true, isSelectedLocked)}
        >
          {isSelectedLocked ? (
            <Lock className="w-4 h-4 text-amber-300" />
          ) : (
            <Trash2 className="w-5 h-5" />
          )}
          <span>删除</span>
        </button>
      </div>
    </nav>
  );
}
