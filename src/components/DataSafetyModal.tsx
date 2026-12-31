import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  HardDrive,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ensurePersistentStorage,
  exportFullBackupZip,
  getStorageEstimate,
  inspectBackupZip,
  restoreFromBackupZip,
  type BackupInspectResult,
  type BackupProgress,
} from '../services/backup';
import {
  emptyTrash,
  getDbStats,
  listTrash,
  permanentlyDeletePhoto,
  permanentlyDeleteProject,
  restorePhoto,
  restoreProject,
} from '../services/storage';
import type { TrashSnapshot } from '../types/measure';

interface DataSafetyModalProps {
  open: boolean;
  initialTab?: 'backup' | 'trash';
  lastBackupAt?: number;
  onBackupComplete: (backupAt: number) => void;
  onDataChanged: () => void;
  onBusyChange?: (busy: boolean) => void;
  onShowToast: (msg: string, duration?: number) => void;
  onClose: () => void;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return '未知';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDateTime(ts?: number): string {
  if (!ts) return '从未备份';
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function DataSafetyModal({
  open,
  initialTab = 'backup',
  lastBackupAt,
  onBackupComplete,
  onDataChanged,
  onBusyChange,
  onShowToast,
  onClose,
}: DataSafetyModalProps) {
  const [tab, setTab] = useState<'backup' | 'trash'>(initialTab);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [usageBytes, setUsageBytes] = useState<number | null>(null);
  const [quotaBytes, setQuotaBytes] = useState<number | null>(null);
  const [stats, setStats] = useState({ activeProjects: 0, activePhotos: 0, trashCount: 0 });
  const [trash, setTrash] = useState<TrashSnapshot>({ projects: [], photos: [] });

  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [inspectInfo, setInspectInfo] = useState<BackupInspectResult | null>(null);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refreshHealth = async () => {
    const [est, dbStats, trashSnap] = await Promise.all([
      getStorageEstimate(),
      getDbStats(),
      listTrash(),
    ]);
    setUsageBytes(est.usageBytes);
    setQuotaBytes(est.quotaBytes);
    setStats(dbStats);
    setTrash(trashSnap);

    if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
      try {
        setPersisted(await navigator.storage.persisted());
      } catch {
        setPersisted(null);
      }
    }
  };

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setPendingFile(null);
    setInspectInfo(null);
    setInspectError(null);
    void refreshHealth();
  }, [open, initialTab]);

  if (!open) return null;

  const isBusy = Boolean(progress);
  const backupStale =
    stats.activePhotos > 0 &&
    (!lastBackupAt || Date.now() - lastBackupAt > 7 * 24 * 3600 * 1000);

  const handleRequestPersist = async () => {
    const res = await ensurePersistentStorage();
    setPersisted(res.persisted);
    if (!res.supported) {
      onShowToast('当前浏览器不支持持久化存储授权，建议定期导出备份 ZIP');
    } else if (res.persisted) {
      onShowToast('已开启本地持久存储保护（系统不会轻易清理数据）');
    } else {
      onShowToast('浏览器暂未授予持久存储权限，建议将应用添加到主屏幕并定期备份', 3200);
    }
  };

  const handleExportBackup = async () => {
    if (isBusy) return;
    onBusyChange?.(true);
    setProgress({ current: 0, total: 1, label: '准备全量备份...' });
    try {
      const { result, backupAt } = await exportFullBackupZip(setProgress);
      setProgress(null);
      onBusyChange?.(false);
      if (result !== 'cancelled') {
        onBackupComplete(backupAt);
        onShowToast(
          result === 'shared'
            ? '全量备份已唤起系统分享，请发送到微信或网盘留存'
            : '全量备份 ZIP 已开始下载，请妥善保存',
          3200
        );
      }
    } catch (err) {
      setProgress(null);
      onBusyChange?.(false);
      const error = err as Error;
      onShowToast(`备份失败：${error.message}`, 3500);
    }
  };

  const handleSelectBackupFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setPendingFile(file);
    setInspectInfo(null);
    setInspectError(null);
    try {
      const info = await inspectBackupZip(file);
      setInspectInfo(info);
    } catch (err) {
      const error = err as Error;
      setInspectError(error.message);
      setPendingFile(null);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRestore = async (mode: 'merge' | 'overwrite') => {
    if (!pendingFile || isBusy) return;
    if (mode === 'overwrite') {
      const ok = window.confirm(
        '确定要“完全覆盖恢复”吗？这会清空当前手机内的全部项目、照片与回收站记录，并用备份包替换！如不确定请选“智能合并恢复”。'
      );
      if (!ok) return;
    }

    onBusyChange?.(true);
    setProgress({ current: 0, total: 1, label: '正在恢复备份...' });
    try {
      const summary = await restoreFromBackupZip(pendingFile, mode, setProgress);
      setProgress(null);
      onBusyChange?.(false);
      setPendingFile(null);
      setInspectInfo(null);
      await refreshHealth();
      onDataChanged();

      if (mode === 'overwrite') {
        onShowToast(
          `覆盖恢复完成：${summary.addedProjects} 个小区，${summary.addedPhotos} 张照片`,
          3200
        );
      } else {
        const conflictHint =
          summary.renamedConflicts > 0
            ? `（${summary.renamedConflicts} 项同名冲突已自动保留两份）`
            : '';
        onShowToast(
          `合并恢复完成：新增 ${summary.addedProjects} 个小区 / ${summary.addedPhotos} 张照片${conflictHint}`,
          3500
        );
      }
    } catch (err) {
      setProgress(null);
      onBusyChange?.(false);
      const error = err as Error;
      onShowToast(`恢复失败：${error.message}`, 3500);
    }
  };

  const handleRestoreProject = async (id: string, name: string) => {
    await restoreProject(id);
    await refreshHealth();
    onDataChanged();
    onShowToast(`已还原项目：${name}`);
  };

  const handleRestorePhoto = async (id: string, name: string) => {
    await restorePhoto(id);
    await refreshHealth();
    onDataChanged();
    onShowToast(`已还原照片：${name}`);
  };

  const handlePermDeleteProject = async (id: string, name: string) => {
    if (!window.confirm(`彻底删除项目“${name}”及其全部照片？此操作不可撤销！`)) return;
    await permanentlyDeleteProject(id);
    await refreshHealth();
    onDataChanged();
    onShowToast('已彻底删除');
  };

  const handlePermDeletePhoto = async (id: string, name: string) => {
    if (!window.confirm(`彻底删除照片“${name}”？此操作不可撤销！`)) return;
    await permanentlyDeletePhoto(id);
    await refreshHealth();
    onDataChanged();
    onShowToast('已彻底删除');
  };

  const handleEmptyTrash = async () => {
    if (stats.trashCount === 0) return;
    if (!window.confirm(`确定清空回收站全部 ${stats.trashCount} 条记录吗？清空后无法找回！`)) {
      return;
    }
    await emptyTrash();
    await refreshHealth();
    onDataChanged();
    onShowToast('回收站已清空');
  };

  const totalTrashItems = trash.projects.length + trash.photos.length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => void handleSelectBackupFile(e.target.files)}
      />

      <div
        className="w-full sm:max-w-md max-h-[90vh] flex flex-col bg-[#111720] border-t sm:border border-canvas-border rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden safe-bottom"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 标题栏 */}
        <div className="px-4 py-3 border-b border-canvas-border flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-bold text-white">数据安全中心</h3>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-canvas-elevated flex items-center justify-center text-slate-400 disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 健康状态概览 */}
        <div className="px-4 pt-3 pb-2 shrink-0 space-y-2.5">
          <div className="rounded-xl bg-[#0b1017] border border-canvas-border p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400 flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 text-sky-400" />
                本地占用 / 配额
              </span>
              <span className="font-mono text-slate-200 font-bold">
                {formatBytes(usageBytes)}
                {quotaBytes ? ` / ${formatBytes(quotaBytes)}` : ''}
              </span>
            </div>

            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">当前数据规模</span>
              <span className="font-mono text-slate-200">
                {stats.activeProjects} 小区 · {stats.activePhotos} 照片
              </span>
            </div>

            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">上次全量备份</span>
              <span
                className={`font-mono font-bold ${
                  backupStale ? 'text-amber-300' : 'text-emerald-300'
                }`}
              >
                {formatDateTime(lastBackupAt)}
              </span>
            </div>

            <div className="pt-1.5 border-t border-canvas-border/60 flex items-center justify-between gap-2">
              <span className="text-[11px] flex items-center gap-1">
                {persisted ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-emerald-300 font-medium">已开启持久化存储保护</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                    <span className="text-amber-200">建议开启持久化保护</span>
                  </>
                )}
              </span>
              {!persisted && (
                <button
                  type="button"
                  onClick={() => void handleRequestPersist()}
                  className="px-2 py-1 rounded-md bg-amber-400/20 border border-amber-400/50 text-amber-200 text-[10px] font-bold active:scale-95"
                >
                  申请保护
                </button>
              )}
            </div>
          </div>

          {/* 选项卡 */}
          <div className="grid grid-cols-2 gap-1.5 bg-[#0b1017] p-1 rounded-xl border border-canvas-border">
            <button
              type="button"
              onClick={() => setTab('backup')}
              className={`h-9 rounded-lg text-xs font-extrabold transition-colors ${
                tab === 'backup'
                  ? 'bg-emerald-500 text-[#052e16]'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              备份与恢复
            </button>
            <button
              type="button"
              onClick={() => setTab('trash')}
              className={`h-9 rounded-lg text-xs font-extrabold transition-colors flex items-center justify-center gap-1 ${
                tab === 'trash'
                  ? 'bg-amber-400 text-[#1b1603]'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <span>回收站</span>
              {totalTrashItems > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                    tab === 'trash'
                      ? 'bg-[#1b1603]/20 text-[#1b1603]'
                      : 'bg-amber-400/20 text-amber-300'
                  }`}
                >
                  {totalTrashItems}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* 内容区 */}
        <div className="flex-1 overflow-y-auto px-4 pb-4 space-y-3">
          {progress && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/40 p-3 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-300">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span className="truncate">{progress.label}</span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-canvas-bg overflow-hidden">
                <div
                  className="h-full bg-emerald-400 transition-all duration-200"
                  style={{
                    width: `${Math.round(
                      (progress.current / Math.max(1, progress.total)) * 100
                    )}%`,
                  }}
                />
              </div>
            </div>
          )}

          {tab === 'backup' ? (
            <>
              <section className="rounded-xl bg-canvas-surface border border-canvas-border p-3.5 space-y-2.5">
                <div className="text-xs font-bold text-white">1. 导出全量备份（留存与迁移）</div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  将所有小区、原图、矢量标注、回收站及设置打包为单个 ZIP 文件，可发至微信文件传输助手、电脑或网盘长期留存，换手机也能完整迁回。
                </p>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleExportBackup()}
                  className="w-full h-12 rounded-xl bg-emerald-500 text-[#052e16] text-xs font-extrabold flex items-center justify-center gap-2 active:scale-[0.98] disabled:opacity-40"
                >
                  <Download className="w-4 h-4" />
                  一键全量备份 (ZIP)
                </button>
              </section>

              <section className="rounded-xl bg-canvas-surface border border-canvas-border p-3.5 space-y-2.5">
                <div className="text-xs font-bold text-white">2. 从备份包恢复</div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  默认采用「智能合并恢复」，遇到同名记录自动保留两份，绝不意外覆盖当前手机上的最新测量数据。
                </p>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full h-11 rounded-xl bg-canvas-elevated border border-sky-500/50 text-sky-300 text-xs font-bold flex items-center justify-center gap-2 active:scale-[0.98] disabled:opacity-40"
                >
                  <Upload className="w-4 h-4" />
                  选择备份 ZIP 文件
                </button>

                {inspectError && (
                  <div className="rounded-lg bg-rose-500/15 border border-rose-500/40 p-2.5 text-[11px] text-rose-200 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <span>{inspectError}</span>
                  </div>
                )}

                {inspectInfo && (
                  <div className="rounded-xl bg-[#090d12] border border-emerald-500/40 p-3 space-y-2.5">
                    <div className="text-xs font-bold text-emerald-300 flex items-center justify-between">
                      <span>已校验备份包</span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {formatDateTime(inspectInfo.createdAt)}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 text-center font-mono text-[11px]">
                      <div className="rounded-lg bg-canvas-surface p-1.5 border border-canvas-border">
                        <div className="text-white font-bold">{inspectInfo.projectCount}</div>
                        <div className="text-[9px] text-slate-400">小区</div>
                      </div>
                      <div className="rounded-lg bg-canvas-surface p-1.5 border border-canvas-border">
                        <div className="text-white font-bold">{inspectInfo.photoCount}</div>
                        <div className="text-[9px] text-slate-400">照片</div>
                      </div>
                      <div className="rounded-lg bg-canvas-surface p-1.5 border border-canvas-border">
                        <div className="text-white font-bold">{inspectInfo.annotationCount}</div>
                        <div className="text-[9px] text-slate-400">标注</div>
                      </div>
                    </div>
                    {!inspectInfo.checksumValid && (
                      <div className="text-[11px] text-rose-300 font-medium">
                        ⚠️ 校验和不一致，文件可能已损坏，已禁用恢复。
                      </div>
                    )}
                    {inspectInfo.missingBlobCount > 0 && (
                      <div className="text-[11px] text-amber-300">
                        提示：检测到 {inspectInfo.missingBlobCount} 张照片缺失原图文件。
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        disabled={isBusy || !inspectInfo.checksumValid}
                        onClick={() => void handleRestore('merge')}
                        className="w-full h-10 rounded-xl bg-emerald-500 text-[#052e16] text-xs font-extrabold disabled:opacity-40 active:scale-[0.98]"
                      >
                        智能合并恢复（推荐，不覆盖现有数据）
                      </button>
                      <button
                        type="button"
                        disabled={isBusy || !inspectInfo.checksumValid}
                        onClick={() => void handleRestore('overwrite')}
                        className="w-full h-9 rounded-xl bg-rose-500/15 border border-rose-500/45 text-rose-300 text-[11px] font-bold disabled:opacity-40 active:scale-[0.98]"
                      >
                        完全覆盖恢复（清空现有数据）
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-slate-400">
                  误删的小区与照片均会暂存于此，随时可一键还原
                </span>
                {totalTrashItems > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleEmptyTrash()}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300 text-[11px] font-bold shrink-0"
                  >
                    清空回收站
                  </button>
                )}
              </div>

              {totalTrashItems === 0 ? (
                <div className="rounded-xl bg-canvas-surface border border-dashed border-canvas-border py-10 text-center text-xs text-slate-500">
                  回收站是空的
                </div>
              ) : (
                <>
                  {trash.projects.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-bold text-amber-300">
                        已删除的小区 ({trash.projects.length})
                      </div>
                      {trash.projects.map((p) => (
                        <div
                          key={p.id}
                          className="rounded-xl bg-canvas-surface border border-canvas-border p-2.5 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-white truncate">{p.name}</div>
                            <div className="text-[10px] text-slate-500 font-mono">
                              删除于 {formatDateTime(p.deletedAt)}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleRestoreProject(p.id, p.name)}
                              className="h-8 px-2.5 rounded-lg bg-emerald-500/20 border border-emerald-500/45 text-emerald-300 text-[11px] font-bold flex items-center gap-1"
                            >
                              <RotateCcw className="w-3 h-3" />
                              还原
                            </button>
                            <button
                              type="button"
                              onClick={() => void handlePermDeleteProject(p.id, p.name)}
                              className="w-8 h-8 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300 flex items-center justify-center"
                              title="彻底删除"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {trash.photos.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-bold text-amber-300">
                        已删除的照片 ({trash.photos.length})
                      </div>
                      {trash.photos.map((ph) => (
                        <div
                          key={ph.id}
                          className="rounded-xl bg-canvas-surface border border-canvas-border p-2.5 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-white truncate">{ph.name}</div>
                            <div className="text-[10px] text-slate-400 truncate">
                              所属：{ph.projectName} · {ph.annotations.length} 标注
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleRestorePhoto(ph.id, ph.name)}
                              className="h-8 px-2.5 rounded-lg bg-emerald-500/20 border border-emerald-500/45 text-emerald-300 text-[11px] font-bold flex items-center gap-1"
                            >
                              <RotateCcw className="w-3 h-3" />
                              还原
                            </button>
                            <button
                              type="button"
                              onClick={() => void handlePermDeletePhoto(ph.id, ph.name)}
                              className="w-8 h-8 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300 flex items-center justify-center"
                              title="彻底删除"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
