import { useMemo, useState } from 'react';
import {
  ArrowDownWideNarrow,
  BookOpen,
  Download,
  FolderOpen,
  Image as ImageIcon,
  Pencil,
  Plus,
  Ruler,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useVisualViewport } from '../hooks/useVisualViewport';
import type { ProjectWithStats } from '../types/measure';

interface ProjectListPageProps {
  projects: ProjectWithStats[];
  loading: boolean;
  readOnly?: boolean;
  trashCount: number;
  lastBackupAt?: number;
  onEnterReadOnly: () => void;
  onCreateProject: (name: string, note: string) => void;
  onOpenProject: (project: ProjectWithStats) => void;
  onOpenMatchedPhoto: (project: ProjectWithStats, photoId: string) => void;
  onRenameProject: (projectId: string, name: string, note: string) => void;
  onDeleteProject: (project: ProjectWithStats) => void;
  onExportProject: (project: ProjectWithStats) => void;
  onOpenDataSafety: (tab?: 'backup' | 'trash') => void;
}

function formatDate(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function ProjectListPage({
  projects,
  loading,
  readOnly = false,
  trashCount,
  lastBackupAt,
  onEnterReadOnly,
  onCreateProject,
  onOpenProject,
  onOpenMatchedPhoto,
  onRenameProject,
  onDeleteProject,
  onExportProject,
  onOpenDataSafety,
}: ProjectListPageProps) {
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const vp = useVisualViewport(Boolean(!readOnly && modalMode));

  const openCreate = () => {
    setModalMode('create');
    setEditingId(null);
    setNameInput('');
    setNoteInput('');
  };

  const openEdit = (p: ProjectWithStats) => {
    setModalMode('edit');
    setEditingId(p.id);
    setNameInput(p.name);
    setNoteInput(p.note || '');
  };

  const handleSubmit = () => {
    const trimmed = nameInput.trim();
    if (!trimmed) return;
    if (modalMode === 'create') {
      onCreateProject(trimmed, noteInput.trim());
    } else if (modalMode === 'edit' && editingId) {
      onRenameProject(editingId, trimmed, noteInput.trim());
    }
    setModalMode(null);
  };

  // 按小区名、备注、空间名及标注内容搜索，保持创建时间倒序
  const trimmedQuery = searchQuery.trim().toLowerCase();
  const filteredResults = useMemo(() => {
    const sorted = [...projects].sort((a, b) => b.createdAt - a.createdAt);
    if (!trimmedQuery) {
      return sorted.map((p) => ({ project: p, matchedPhotos: [] as ProjectWithStats['photosSummary'] }));
    }
    return sorted
      .map((p) => {
        const hitProject =
          p.name.toLowerCase().includes(trimmedQuery) ||
          (p.note?.toLowerCase().includes(trimmedQuery) ?? false);
        const matchedPhotos = p.photosSummary.filter((ph) =>
          ph.searchText.includes(trimmedQuery)
        );
        if (hitProject || matchedPhotos.length > 0) {
          return { project: p, matchedPhotos };
        }
        return null;
      })
      .filter(
        (x): x is { project: ProjectWithStats; matchedPhotos: ProjectWithStats['photosSummary'] } =>
          x !== null
      );
  }, [projects, trimmedQuery]);

  const needsBackupReminder =
    projects.length > 0 &&
    (!lastBackupAt || Date.now() - lastBackupAt > 7 * 24 * 3600 * 1000);

  return (
    <main className="flex-1 overflow-y-auto px-3 py-3 safe-bottom">
      <div className="max-w-2xl mx-auto space-y-2.5">
        {/* 顶部操作区：编辑模式显示「新建 + 阅读模式」，阅读模式隐藏新建入口 */}
        {!readOnly && (
          <div className="flex items-stretch gap-2">
            <button
              type="button"
              onClick={openCreate}
              className="flex-1 min-w-0 h-14 rounded-2xl bg-emerald-500 text-[#052e16] font-extrabold text-sm flex items-center justify-center gap-1.5 shadow-[0_0_20px_rgba(34,197,94,0.22)] active:scale-[0.98] transition-transform px-3"
            >
              <Plus className="w-5 h-5 stroke-[2.6] shrink-0" />
              <span className="truncate">新建项目（小区+房号）</span>
            </button>
            <button
              type="button"
              onClick={onEnterReadOnly}
              className="h-14 px-3.5 rounded-2xl bg-sky-500/15 border border-sky-400/55 text-sky-200 font-extrabold text-xs flex flex-col items-center justify-center gap-0.5 shrink-0 active:scale-[0.97] transition-transform"
              title="进入只读阅读模式，安全翻阅量尺结果"
            >
              <BookOpen className="w-4 h-4 text-sky-300" />
              <span>阅读模式</span>
            </button>
          </div>
        )}

        {/* 小区及测量记录搜索栏 */}
        <div className="relative flex items-center">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索小区名、房号、空间或标注关键词..."
            className="w-full h-11 pl-9 pr-9 rounded-xl bg-canvas-surface border border-canvas-border focus:border-emerald-500 focus:outline-none text-sm text-white placeholder-slate-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="w-7 h-7 rounded-lg absolute right-2 flex items-center justify-center text-slate-400 hover:text-white"
              aria-label="清空搜索"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* 排序说明与数据安全入口条 */}
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="text-[11px] text-slate-400 flex items-center gap-1 min-w-0 truncate">
            <ArrowDownWideNarrow className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            {trimmedQuery ? (
              <span>
                找到 <strong className="text-white">{filteredResults.length}</strong> 个相关小区
              </span>
            ) : (
              <span>按创建时间倒序（最新在前）</span>
            )}
          </div>

          {!readOnly && (
            <button
              type="button"
              onClick={() => onOpenDataSafety(trashCount > 0 && !needsBackupReminder ? 'trash' : 'backup')}
              className={`relative h-8 px-2.5 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 shrink-0 active:scale-95 ${
                needsBackupReminder
                  ? 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                  : 'bg-canvas-surface border-canvas-border text-emerald-300'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>数据安全 / 备份</span>
              {trashCount > 0 && (
                <span className="px-1.5 rounded-full bg-amber-400 text-[#1b1603] font-mono text-[10px] font-extrabold">
                  {trashCount}
                </span>
              )}
            </button>
          )}
        </div>

        {/* 项目列表 */}
        {loading ? (
          <div className="text-center py-12 text-xs text-slate-500">正在读取本地项目...</div>
        ) : projects.length === 0 ? (
          <div className="rounded-2xl bg-canvas-surface border border-dashed border-canvas-border px-6 py-12 text-center space-y-2">
            <FolderOpen className="w-10 h-10 text-slate-600 mx-auto" />
            <div className="text-sm font-bold text-slate-300">还没有量房项目</div>
            <p className="text-xs text-slate-500">
              按“小区名 + 房号”归档（如：碧桂园3-2-1001），所有照片与标注自动保存在手机本地，断网也能正常作业。
            </p>
          </div>
        ) : filteredResults.length === 0 ? (
          <div className="rounded-2xl bg-canvas-surface border border-dashed border-canvas-border px-6 py-10 text-center space-y-2">
            <Search className="w-8 h-8 text-slate-600 mx-auto" />
            <div className="text-sm font-bold text-slate-300">
              未找到匹配“{searchQuery.trim()}”的记录
            </div>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="px-3 py-1.5 rounded-lg bg-canvas-elevated border border-canvas-border text-xs text-emerald-300 font-bold"
            >
              清空搜索
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredResults.map(({ project: p, matchedPhotos }) => (
              <div
                key={p.id}
                className="rounded-2xl bg-canvas-surface border border-canvas-border overflow-hidden active:border-emerald-500/50 transition-colors"
              >
                <div
                  className="flex items-center gap-3 p-3 cursor-pointer"
                  onClick={() => onOpenProject(p)}
                >
                  {/* 封面缩略图 */}
                  <div className="w-16 h-16 rounded-xl bg-canvas-bg border border-canvas-border shrink-0 overflow-hidden flex items-center justify-center">
                    {p.coverThumbUrl ? (
                      <img
                        src={p.coverThumbUrl}
                        alt={p.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <ImageIcon className="w-6 h-6 text-slate-600" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-sm font-extrabold text-white truncate">{p.name}</div>
                    {p.note && (
                      <div className="text-[11px] text-slate-400 truncate">{p.note}</div>
                    )}
                    <div className="flex items-center gap-2.5 text-[11px] text-slate-400 font-mono flex-wrap">
                      <span className="flex items-center gap-1 text-sky-300">
                        <ImageIcon className="w-3 h-3" />
                        {p.photoCount} 张
                      </span>
                      <span className="flex items-center gap-1 text-emerald-300">
                        <Ruler className="w-3 h-3" />
                        {p.annotationCount} 标注
                      </span>
                      <span className="text-slate-500">创建 {formatDate(p.createdAt)}</span>
                    </div>
                  </div>
                </div>

                {/* 搜索命中具体测量记录时，展示可直达画板的标签 */}
                {matchedPhotos.length > 0 && (
                  <div className="px-3 pb-2.5 flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] text-emerald-400 font-bold">匹配记录：</span>
                    {matchedPhotos.slice(0, 4).map((mp) => (
                      <button
                        key={mp.id}
                        type="button"
                        onClick={() => onOpenMatchedPhoto(p, mp.id)}
                        className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/40 text-[11px] text-emerald-200 font-semibold active:scale-95"
                      >
                        {mp.name}
                      </button>
                    ))}
                    {matchedPhotos.length > 4 && (
                      <span className="text-[10px] text-slate-400">
                        等 {matchedPhotos.length} 张
                      </span>
                    )}
                  </div>
                )}

                {/* 底部快捷操作栏 */}
                <div className="px-3 py-2 bg-[#0e141c] border-t border-canvas-border/70 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={p.photoCount === 0}
                    onClick={() => onExportProject(p)}
                    className="h-8 px-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-bold flex items-center gap-1.5 disabled:opacity-35 active:scale-95"
                  >
                    <Download className="w-3.5 h-3.5" />
                    打包导出 ZIP
                  </button>

                  {!readOnly && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEdit(p)}
                        className="w-8 h-8 rounded-lg bg-canvas-elevated border border-canvas-border text-slate-300 flex items-center justify-center active:scale-95"
                        title="重命名项目"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteProject(p)}
                        className="w-8 h-8 rounded-lg bg-rose-500/10 border border-rose-500/35 text-rose-300 flex items-center justify-center active:scale-95"
                        title="移入回收站"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 新建 / 编辑项目弹窗（阅读模式绝不渲染，防输入法遮挡） */}
      {!readOnly && modalMode && (
        <div
          className="fixed inset-x-0 z-50 bg-black/75 backdrop-blur-sm flex items-start justify-center p-3 sm:items-center sm:p-4 overflow-y-auto"
          style={{ top: vp.offsetTop, height: vp.height }}
          onClick={() => setModalMode(null)}
        >
          <div
            className="w-full sm:max-w-sm bg-[#111720] border border-canvas-border rounded-2xl p-4 shadow-2xl space-y-3 max-h-full overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                {modalMode === 'create' ? '新建量房项目' : '编辑项目信息'}
              </h3>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="w-8 h-8 rounded-lg bg-canvas-elevated flex items-center justify-center text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                小区名 + 房号（必填，用作导出文件夹名）
              </label>
              <input
                type="text"
                autoFocus
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSubmit();
                }}
                placeholder="例如：碧桂园3-2-1001"
                className="w-full h-11 px-3 rounded-xl bg-canvas-bg border border-emerald-500/50 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-400"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">备注（选填）</label>
              <input
                type="text"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="如：王总全屋定制 / 初测"
                className="w-full h-10 px-3 rounded-xl bg-canvas-bg border border-canvas-border text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-slate-500"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="flex-1 h-11 rounded-xl bg-canvas-elevated border border-canvas-border text-slate-300 text-xs font-bold"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!nameInput.trim()}
                onClick={handleSubmit}
                className="flex-1 h-11 rounded-xl bg-emerald-500 text-[#052e16] text-xs font-extrabold disabled:opacity-40"
              >
                {modalMode === 'create' ? '创建并进入' : '保存修改'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
