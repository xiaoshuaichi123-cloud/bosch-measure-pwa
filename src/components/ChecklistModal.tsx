import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ClipboardCheck,
  Plus,
  RotateCcw,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  CHECKLIST_CATEGORIES,
  createChecklistFromTemplate,
  getCategoryLabel,
  getChecklistProgress,
} from '../data/checklists';
import { useVisualViewport } from '../hooks/useVisualViewport';
import {
  createId,
  type ChecklistItem,
  type ChecklistTemplateItem,
  type PhotoChecklist,
  type SpaceChecklistCategory,
} from '../types/measure';

interface ChecklistModalProps {
  open: boolean;
  photoName: string;
  checklist: PhotoChecklist;
  customTemplates: Partial<Record<SpaceChecklistCategory, ChecklistTemplateItem[]>>;
  readOnly?: boolean;
  onChange: (next: PhotoChecklist) => void;
  onSaveTemplate: (
    category: SpaceChecklistCategory,
    items: ChecklistTemplateItem[]
  ) => void;
  onClose: () => void;
}

export function ChecklistModal({
  open,
  photoName,
  checklist,
  customTemplates,
  readOnly = false,
  onChange,
  onSaveTemplate,
  onClose,
}: ChecklistModalProps) {
  const [newItemLabel, setNewItemLabel] = useState('');
  const [newItemRequired, setNewItemRequired] = useState(false);
  const [saveAsDefault, setSaveAsDefault] = useState(false);

  const vp = useVisualViewport(open);
  const openedAtRef = useRef(0);
  const backdropDownRef = useRef(false);

  useLayoutEffect(() => {
    if (open) {
      openedAtRef.current = performance.now();
      backdropDownRef.current = false;
    }
  }, [open]);

  useEffect(() => {
    if (open) {
      setNewItemLabel('');
      setNewItemRequired(false);
      setSaveAsDefault(false);
    }
  }, [open]);

  if (!open) return null;

  const progress = getChecklistProgress(checklist);
  const requiredRemaining = Math.max(0, progress.requiredTotal - progress.requiredChecked);
  const pct = progress.total > 0 ? Math.round((progress.checked / progress.total) * 100) : 0;

  const handleToggleItem = (id: string) => {
    if (readOnly) return;
    const now = Date.now();
    const nextItems: ChecklistItem[] = checklist.items.map((item) =>
      item.id === id
        ? {
            ...item,
            checked: !item.checked,
            checkedAt: !item.checked ? now : undefined,
          }
        : item
    );
    onChange({
      ...checklist,
      items: nextItems,
      updatedAt: now,
    });
  };

  const handleSwitchCategory = (cat: SpaceChecklistCategory) => {
    if (readOnly || cat === checklist.category) return;
    if (
      checklist.items.some((i) => i.checked) &&
      !window.confirm(
        `切换为「${getCategoryLabel(cat)}」模板将替换当前照片的勾选状态，确定切换吗？`
      )
    ) {
      return;
    }
    const fresh = createChecklistFromTemplate(cat, customTemplates);
    onChange(fresh);
  };

  const handleResetTemplate = () => {
    if (readOnly) return;
    if (
      !window.confirm(
        `重置「${getCategoryLabel(checklist.category)}」清单为默认模板并清空勾选？`
      )
    ) {
      return;
    }
    onChange(createChecklistFromTemplate(checklist.category, customTemplates));
  };

  const handleAddItem = () => {
    if (readOnly) return;
    const label = newItemLabel.trim();
    if (!label) return;
    const newId = createId();
    const nextItems: ChecklistItem[] = [
      ...checklist.items,
      {
        id: newId,
        label,
        required: newItemRequired || undefined,
        checked: false,
        custom: true,
      },
    ];
    onChange({
      ...checklist,
      items: nextItems,
      updatedAt: Date.now(),
    });

    if (saveAsDefault) {
      const tplItems: ChecklistTemplateItem[] = nextItems.map((i) => ({
        id: i.id,
        label: i.label,
        required: i.required,
        hint: i.hint,
      }));
      onSaveTemplate(checklist.category, tplItems);
    }

    setNewItemLabel('');
    setNewItemRequired(false);
  };

  const handleDeleteCustomItem = (id: string) => {
    if (readOnly) return;
    const nextItems = checklist.items.filter((i) => i.id !== id);
    onChange({
      ...checklist,
      items: nextItems,
      updatedAt: Date.now(),
    });
  };

  return (
    <div
      className="fixed inset-x-0 z-50 bg-black/75 backdrop-blur-sm flex items-start justify-center p-2.5 sm:items-center sm:p-4 overflow-y-auto"
      style={{ top: vp.offsetTop, height: vp.height }}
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
        className="w-full sm:max-w-md max-h-full flex flex-col bg-[#111720] border border-canvas-border rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 头部 */}
        <div className="px-4 py-3 border-b border-canvas-border flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <ClipboardCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="truncate">量尺防漏清单 · {photoName}</span>
            </h3>
            <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-2">
              <span>
                已核验 {progress.checked}/{progress.total}
              </span>
              {progress.allRequiredDone ? (
                <span className="inline-flex items-center gap-0.5 text-emerald-400 font-bold">
                  <CheckCircle2 className="w-3 h-3" />
                  必测项已全部核验
                </span>
              ) : (
                <span className="text-amber-300 font-bold">
                  必测剩余 {requiredRemaining} 项
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-canvas-elevated flex items-center justify-center text-slate-400 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 空间模板切换栏（卧室、餐厅重点置顶高亮） */}
        <div className="px-3 py-2 border-b border-canvas-border/70 bg-[#0c1118] shrink-0 space-y-2">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {CHECKLIST_CATEGORIES.map((cat) => {
              const active = checklist.category === cat.key;
              return (
                <button
                  key={cat.key}
                  type="button"
                  disabled={readOnly && !active}
                  onClick={() => handleSwitchCategory(cat.key)}
                  className={`h-8 px-2.5 rounded-lg text-[11px] font-bold border flex items-center gap-1 shrink-0 transition-colors active:scale-95 ${
                    active
                      ? 'bg-emerald-500 border-emerald-300 text-[#052e16]'
                      : cat.featured
                      ? 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                      : 'bg-canvas-elevated border-canvas-border text-slate-300'
                  } ${readOnly && !active ? 'opacity-45' : ''}`}
                >
                  {cat.featured && (
                    <Star
                      className={`w-3 h-3 ${
                        active ? 'fill-[#052e16] text-[#052e16]' : 'fill-amber-300 text-amber-300'
                      }`}
                    />
                  )}
                  <span>{cat.label}</span>
                  {cat.featured && !active && (
                    <span className="text-[9px] font-extrabold text-amber-300/90">重点</span>
                  )}
                </button>
              );
            })}
          </div>

          {/* 进度条 */}
          <div className="h-1.5 w-full rounded-full bg-canvas-bg overflow-hidden">
            <div
              className={`h-full transition-all duration-200 ${
                progress.allRequiredDone ? 'bg-emerald-400' : 'bg-sky-400'
              }`}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        {/* 检查项列表 */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
          {checklist.items.map((item) => (
            <div
              key={item.id}
              onClick={() => handleToggleItem(item.id)}
              className={`rounded-xl border px-3 py-2.5 flex items-start gap-2.5 transition-colors select-none ${
                readOnly ? 'cursor-default' : 'cursor-pointer active:scale-[0.99]'
              } ${
                item.checked
                  ? 'bg-emerald-500/10 border-emerald-500/35'
                  : 'bg-[#0b1017] border-canvas-border hover:border-slate-600'
              }`}
            >
              <div
                className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                  item.checked
                    ? 'bg-emerald-500 border-emerald-300 text-[#052e16]'
                    : 'bg-canvas-bg border-slate-500'
                }`}
              >
                {item.checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className={`text-xs font-bold leading-snug ${
                      item.checked ? 'text-emerald-200 line-through opacity-80' : 'text-slate-100'
                    }`}
                  >
                    {item.label}
                  </span>
                  {item.required && !item.checked && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-500/45 text-[9px] font-extrabold text-rose-300 leading-none shrink-0">
                      必测
                    </span>
                  )}
                  {item.custom && (
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-400/40 text-[9px] font-bold text-sky-300 leading-none shrink-0">
                      自定义
                    </span>
                  )}
                </div>
                {item.hint && (
                  <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">{item.hint}</p>
                )}
              </div>

              {!readOnly && item.custom && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteCustomItem(item.id);
                  }}
                  className="w-7 h-7 rounded-lg bg-rose-500/10 text-rose-300 flex items-center justify-center shrink-0"
                  title="删除自定义项"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>

        {/* 底部添加自定义项与重置（编辑模式） */}
        {!readOnly && (
          <div className="p-3 border-t border-canvas-border bg-[#0c1118] space-y-2 shrink-0 safe-bottom">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newItemLabel}
                onChange={(e) => setNewItemLabel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddItem();
                }}
                placeholder="补充本空间自定义检查项..."
                className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-canvas-bg border border-canvas-border focus:border-emerald-400 focus:outline-none text-xs text-white placeholder-slate-500"
              />
              <button
                type="button"
                disabled={!newItemLabel.trim()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleAddItem}
                className="h-9 px-3 rounded-lg bg-emerald-500 text-[#052e16] text-xs font-extrabold flex items-center gap-1 shrink-0 disabled:opacity-40 active:scale-95"
              >
                <Plus className="w-3.5 h-3.5" />
                添加
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
              <div className="flex items-center gap-3 flex-wrap">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newItemRequired}
                    onChange={(e) => setNewItemRequired(e.target.checked)}
                    className="w-3.5 h-3.5 accent-rose-500"
                  />
                  <span>设为必测</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={saveAsDefault}
                    onChange={(e) => setSaveAsDefault(e.target.checked)}
                    className="w-3.5 h-3.5 accent-emerald-500"
                  />
                  <span>同时存为默认项</span>
                </label>
              </div>
              <button
                type="button"
                onClick={handleResetTemplate}
                className="inline-flex items-center gap-1 text-slate-400 hover:text-amber-300 shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                重置模板
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
