import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Download,
  ImagePlus,
  Pencil,
  Plus,
  Ruler,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { getChecklistProgress } from '../data/checklists';
import { useVisualViewport } from '../hooks/useVisualViewport';
import { getPhotoThumbBlob } from '../services/storage';
import type { PhotoItem, Project } from '../types/measure';

interface ProjectDetailPageProps {
  project: Project;
  photos: PhotoItem[];
  readOnly?: boolean;
  spacePresets: string[];
  onQuickAddSpacePreset?: (word: string) => void;
  onCapturePhoto: () => void;
  onImportPhotos: () => void;
  onOpenPhoto: (photo: PhotoItem) => void;
  onRenamePhoto: (photoId: string, name: string) => void;
  onDeletePhoto: (photo: PhotoItem) => void;
  onExportZip: () => void;
  onShareSingle: (photo: PhotoItem) => void;
  onBackToProjects?: () => void;
}

function formatDateTimeShort(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function PhotoThumb({ photoId, alt }: { photoId: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let objUrl: string | null = null;
    void getPhotoThumbBlob(photoId).then((blob) => {
      if (!alive || !blob) return;
      objUrl = URL.createObjectURL(blob);
      setUrl(objUrl);
    });
    return () => {
      alive = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [photoId]);

  if (!url) {
    return <div className="w-full h-full bg-canvas-bg animate-pulse" />;
  }
  return <img src={url} alt={alt} className="w-full h-full object-cover" />;
}

export function ProjectDetailPage({
  project,
  photos,
  readOnly = false,
  spacePresets,
  onQuickAddSpacePreset,
  onCapturePhoto,
  onImportPhotos,
  onOpenPhoto,
  onRenamePhoto,
  onDeletePhoto,
  onExportZip,
  onShareSingle,
  onBackToProjects,
}: ProjectDetailPageProps) {
  const [renamingPhoto, setRenamingPhoto] = useState<PhotoItem | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [showPresets, setShowPresets] = useState(false);
  const [swipeHint, setSwipeHint] = useState<'left' | 'right' | null>(null);
  const swipeRef = useRef<{ x: number; y: number; active: boolean } | null>(null);
  const vp = useVisualViewport(Boolean(!readOnly && renamingPhoto));

  const handleTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (!onBackToProjects || renamingPhoto || e.touches.length !== 1) return;
    const t = e.touches[0];
    swipeRef.current = { x: t.clientX, y: t.clientY, active: true };
    setSwipeHint(null);
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLElement>) => {
    const start = swipeRef.current;
    if (!start || !start.active || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dy) > 36 && Math.abs(dy) > Math.abs(dx)) {
      start.active = false;
      setSwipeHint(null);
      return;
    }
    if (Math.abs(dx) > 24 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      setSwipeHint(dx > 0 ? 'right' : 'left');
    } else {
      setSwipeHint(null);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    const start = swipeRef.current;
    swipeRef.current = null;
    setSwipeHint(null);
    if (!start || !start.active || !onBackToProjects || e.changedTouches.length !== 1) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) >= 72 && Math.abs(dx) > Math.abs(dy) * 1.6) {
      onBackToProjects();
    }
  };

  const openRename = (photo: PhotoItem) => {
    setRenamingPhoto(photo);
    setNameInput(photo.name);
    setShowPresets(false);
  };

  const confirmRename = () => {
    if (renamingPhoto && nameInput.trim()) {
      onRenamePhoto(renamingPhoto.id, nameInput.trim());
    }
    setRenamingPhoto(null);
  };

  return (
    <main
      className="relative flex-1 overflow-y-auto px-3 py-3 safe-bottom"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={() => {
        swipeRef.current = null;
        setSwipeHint(null);
      }}
    >
      {swipeHint && (
        <div
          className={`pointer-events-none fixed top-1/2 -translate-y-1/2 z-40 px-3 py-2 rounded-full bg-sky-500/90 border border-sky-200/80 text-[#082f49] text-xs font-extrabold shadow-2xl ${
            swipeHint === 'right' ? 'left-3' : 'right-3'
          }`}
        >
          {swipeHint === 'right' ? '← 松手返回项目列表' : '松手返回项目列表 →'}
        </div>
      )}
      <div className="max-w-2xl mx-auto space-y-3">
        {/* 项目概览与一键导出 */}
        <div className="rounded-2xl bg-canvas-surface border border-canvas-border p-3.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-extrabold text-white truncate">{project.name}</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {readOnly
                ? `共 ${photos.length} 张量房图 · 点击照片全屏翻阅（只读）`
                : `共 ${photos.length} 张量房图 · 最新拍摄排在最前`}
            </p>
          </div>
          <button
            type="button"
            disabled={photos.length === 0}
            onClick={onExportZip}
            className="h-10 px-3.5 rounded-xl bg-emerald-500 text-[#052e16] text-xs font-extrabold flex items-center gap-1.5 shrink-0 disabled:opacity-40 active:scale-95"
          >
            <Download className="w-4 h-4" />
            打包发微信
          </button>
        </div>

        {/* 拍照 & 相册导入双大按钮（阅读模式隐藏） */}
        {!readOnly && (
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onCapturePhoto}
              className="h-14 rounded-2xl bg-sky-500/15 border border-sky-500/50 text-sky-200 font-extrabold text-sm flex items-center justify-center gap-2 active:scale-[0.98]"
            >
              <Camera className="w-5 h-5 text-sky-400" />
              现场拍照
            </button>
            <button
              type="button"
              onClick={onImportPhotos}
              className="h-14 rounded-2xl bg-canvas-elevated border border-canvas-border text-slate-200 font-bold text-sm flex items-center justify-center gap-2 active:scale-[0.98]"
            >
              <ImagePlus className="w-5 h-5 text-yellow-300" />
              相册导入
            </button>
          </div>
        )}

        {/* 照片网格（创建时间倒序，最新在前） */}
        {photos.length === 0 ? (
          <div className="rounded-2xl bg-canvas-surface border border-dashed border-canvas-border px-6 py-12 text-center space-y-2">
            <Camera className="w-10 h-10 text-slate-600 mx-auto" />
            <div className="text-sm font-bold text-slate-300">本项目暂无照片</div>
            <p className="text-xs text-slate-500">
              点击上方“现场拍照”（支持广角、亮度与闪光灯控制）或“相册导入”，拍完即可直接画箭头线并联动测距仪上屏。
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {photos.map((photo, idx) => {
              const lineCount = photo.annotations.filter((a) => a.type === 'line').length;
              const filledCount = photo.annotations.filter(
                (a) => a.type === 'line' && a.valueMm !== null
              ).length;
              const cl = photo.checklist ? getChecklistProgress(photo.checklist) : null;

              return (
                <div
                  key={photo.id}
                  className="rounded-2xl bg-canvas-surface border border-canvas-border overflow-hidden flex flex-col"
                >
                  <div
                    className="relative aspect-[4/3] bg-canvas-bg cursor-pointer overflow-hidden"
                    onClick={() => onOpenPhoto(photo)}
                  >
                    <PhotoThumb photoId={photo.id} alt={photo.name} />
                    {/* 序号 / 最新角标 */}
                    <div className="absolute left-2 top-2 flex items-center gap-1">
                      <span className="px-1.5 py-0.5 rounded bg-black/75 border border-white/15 font-mono text-[10px] font-bold text-white">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      {idx === 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-sky-500/90 text-[#082f49] text-[9px] font-extrabold">
                          最新
                        </span>
                      )}
                    </div>
                    {/* 标注数角标 */}
                    {photo.annotations.length > 0 && (
                      <span className="absolute right-2 top-2 px-1.5 py-0.5 rounded bg-emerald-500/90 text-[#052e16] font-mono text-[10px] font-extrabold flex items-center gap-0.5">
                        <Ruler className="w-2.5 h-2.5" />
                        {lineCount > 0 ? `${filledCount}/${lineCount}` : photo.annotations.length}
                      </span>
                    )}
                  </div>

                  <div className="p-2 flex flex-col gap-1">
                    <div
                      className="text-xs font-bold text-white truncate cursor-pointer"
                      onClick={() => (readOnly ? onOpenPhoto(photo) : openRename(photo))}
                    >
                      {photo.name}
                    </div>
                    <div className="flex items-center justify-between gap-1 text-[10px] font-mono text-slate-500">
                      <span>{formatDateTimeShort(photo.createdAt)}</span>
                      {cl && cl.total > 0 && (
                        <span
                          className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold ${
                            cl.allRequiredDone
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          <ClipboardCheck className="w-2.5 h-2.5" />
                          {cl.allRequiredDone ? '清单✓' : `${cl.checked}/${cl.total}`}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-1 pt-0.5">
                      {!readOnly ? (
                        <button
                          type="button"
                          onClick={() => openRename(photo)}
                          className="h-7 px-2 rounded-lg bg-canvas-elevated border border-canvas-border text-[10px] font-bold text-slate-300 flex items-center gap-1"
                        >
                          <Pencil className="w-3 h-3" />
                          命名
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onOpenPhoto(photo)}
                          className="h-7 px-2 rounded-lg bg-sky-500/15 border border-sky-500/40 text-[10px] font-bold text-sky-200"
                        >
                          查看
                        </button>
                      )}
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onShareSingle(photo)}
                          className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 flex items-center justify-center"
                          title="分享单张标注图"
                        >
                          <Share2 className="w-3 h-3" />
                        </button>
                        {!readOnly && (
                          <button
                            type="button"
                            onClick={() => onDeletePhoto(photo)}
                            className="w-7 h-7 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-300 flex items-center justify-center"
                            title="移入回收站"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 空间命名弹窗（阅读模式绝不渲染，防输入法遮挡） */}
      {!readOnly && renamingPhoto && (
        <div
          className="fixed inset-x-0 z-50 bg-black/75 backdrop-blur-sm flex items-start justify-center p-3 sm:items-center sm:p-4 overflow-y-auto"
          style={{ top: vp.offsetTop, height: vp.height }}
          onClick={() => setRenamingPhoto(null)}
        >
          <div
            className="w-full sm:max-w-sm bg-[#111720] border border-canvas-border rounded-2xl p-3.5 shadow-2xl space-y-2.5 max-h-full overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">命名空间（导出文件名）</h3>
              <button
                type="button"
                onClick={() => setRenamingPhoto(null)}
                className="w-7 h-7 rounded-lg bg-canvas-elevated flex items-center justify-center text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') confirmRename();
                }}
                placeholder="如：客厅电视墙、主卧衣柜"
                className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-canvas-bg border border-emerald-500/50 text-sm text-white focus:outline-none focus:border-emerald-400"
              />
              {spacePresets.length > 0 && (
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

            {(showPresets ||
              (onQuickAddSpacePreset &&
                nameInput.trim().length > 0 &&
                !spacePresets.includes(nameInput.trim()))) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {showPresets &&
                  spacePresets.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setNameInput(preset);
                        setShowPresets(false);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-canvas-elevated border border-canvas-border text-xs text-slate-200 font-medium active:bg-emerald-500/20"
                    >
                      {preset}
                    </button>
                  ))}
                {onQuickAddSpacePreset &&
                  nameInput.trim().length > 0 &&
                  !spacePresets.includes(nameInput.trim()) && (
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onQuickAddSpacePreset(nameInput.trim())}
                      className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/45 text-xs text-emerald-300 font-bold flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      存为常用空间
                    </button>
                  )}
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setRenamingPhoto(null)}
                className="flex-1 h-10 rounded-xl bg-canvas-elevated border border-canvas-border text-slate-300 text-xs font-bold"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!nameInput.trim()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={confirmRename}
                className="flex-1 h-10 rounded-xl bg-emerald-500 text-[#052e16] text-xs font-extrabold disabled:opacity-40"
              >
                保存命名
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
