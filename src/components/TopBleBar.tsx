import { useEffect, useRef, useState } from 'react';
import {
  Bluetooth,
  BluetoothConnected,
  BluetoothOff,
  BookOpen,
  ChevronLeft,
  ClipboardCheck,
  Crosshair,
  Loader2,
  LogOut,
  RefreshCw,
  Settings,
  Share2,
  Zap,
} from 'lucide-react';
import type { BoschBleSnapshot } from '../services/boschBle';

interface TopBleBarProps {
  title: string;
  subtitle?: string;
  /** 画板页紧凑展示当前照片名与导出图标，省去单独信息横条 */
  photoTitle?: string;
  onSharePhoto?: () => void;
  checklistSummary?: { checked: number; total: number; allRequiredDone: boolean };
  onOpenChecklist?: () => void;
  showBack?: boolean;
  onBack?: () => void;
  ble: BoschBleSnapshot;
  heartbeatPulse: number;
  hasSelectedLine?: boolean;
  showSimButton?: boolean;
  readOnly?: boolean;
  onExitReadOnly?: () => void;
  onConnect: (acceptAll: boolean) => void;
  onReconnect: () => void;
  onDisconnect: () => void;
  onSimulate: () => void;
  onApplyLastReading?: () => void;
  onOpenSettings: () => void;
  wakeLocked?: boolean;
}

export function TopBleBar({
  title,
  subtitle,
  photoTitle,
  onSharePhoto,
  checklistSummary,
  onOpenChecklist,
  showBack,
  onBack,
  ble,
  heartbeatPulse,
  hasSelectedLine,
  showSimButton = false,
  readOnly = false,
  onExitReadOnly,
  onConnect,
  onReconnect,
  onDisconnect,
  onSimulate,
  onApplyLastReading,
  onOpenSettings,
  wakeLocked,
}: TopBleBarProps) {
  const [pulseActive, setPulseActive] = useState(false);
  const [showConnectMenu, setShowConnectMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (heartbeatPulse === 0) return;
    setPulseActive(true);
    const t = window.setTimeout(() => setPulseActive(false), 260);
    return () => window.clearTimeout(t);
  }, [heartbeatPulse]);

  useEffect(() => {
    if (!showConnectMenu) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowConnectMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [showConnectMenu]);

  const isConnected = ble.connectionState === 'connected';
  const isBusy =
    ble.connectionState === 'connecting' || ble.connectionState === 'reconnecting';
  const isUnexpectedDrop =
    ble.connectionState === 'disconnected' && ble.wasUnexpectedDisconnect && ble.canReconnect;

  if (readOnly) {
    return (
      <header className="safe-top shrink-0 z-40 bg-[#0d1219]/95 backdrop-blur border-b border-sky-500/40">
        {/* 阅读模式常驻状态与退出栏 */}
        <div className="bg-sky-500/20 border-b border-sky-500/35 px-3 py-1.5 flex items-center justify-between gap-2 text-xs">
          <span className="flex items-center gap-1.5 font-bold text-sky-200 truncate">
            <BookOpen className="w-3.5 h-3.5 text-sky-300 shrink-0" />
            <span className="truncate">阅读模式 · 仅查看翻阅（已禁用编辑）</span>
          </span>
          <button
            type="button"
            onClick={onExitReadOnly}
            className="shrink-0 h-7 px-2.5 rounded-lg bg-sky-400 text-[#082f49] font-extrabold flex items-center gap-1 active:scale-95 transition-transform"
          >
            <LogOut className="w-3.5 h-3.5" />
            退出阅读
          </button>
        </div>

        {/* 简洁标题栏（隐藏所有编辑、蓝牙及设置入口） */}
        <div className="px-2.5 py-2 flex items-center gap-2">
          {showBack ? (
            <button
              type="button"
              onClick={onBack}
              className="h-9 px-3 rounded-xl bg-sky-400/25 border border-sky-300/75 text-white text-xs font-extrabold flex items-center gap-0.5 shrink-0 shadow-sm active:scale-95"
              aria-label="返回上一级"
            >
              <ChevronLeft className="w-5 h-5 stroke-[2.6] -ml-1" />
              <span>返回</span>
            </button>
          ) : (
            <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/40 flex items-center justify-center shrink-0">
              <BookOpen className="w-4 h-4 text-sky-300" />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold text-white truncate leading-tight">
              {photoTitle || title}
            </div>
            {subtitle && (
              <div className="text-[10px] text-sky-300/80 truncate leading-tight">
                {subtitle} · 只读翻阅
              </div>
            )}
          </div>

          {onOpenChecklist && (
            <button
              type="button"
              onClick={onOpenChecklist}
              className={`h-9 px-2 rounded-lg border text-[11px] font-bold flex items-center gap-1 shrink-0 active:scale-95 ${
                checklistSummary?.allRequiredDone
                  ? 'bg-emerald-500/20 border-emerald-400/55 text-emerald-200'
                  : 'bg-sky-500/15 border-sky-400/45 text-sky-200'
              }`}
              title="查看量尺防漏清单"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span className="font-mono">
                {checklistSummary ? `${checklistSummary.checked}/${checklistSummary.total}` : '清单'}
              </span>
            </button>
          )}

          {onSharePhoto && (
            <button
              type="button"
              onClick={onSharePhoto}
              className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-500/45 flex items-center justify-center text-emerald-300 shrink-0 active:scale-95"
              title="导出当前标注图"
              aria-label="导出当前标注图"
            >
              <Share2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>
    );
  }

  return (
    <header className="safe-top shrink-0 z-40 bg-[#0d1219]/95 backdrop-blur border-b border-canvas-border">
      {/* 意外断连醒目提示条 */}
      {isUnexpectedDrop && (
        <div className="bg-amber-500/20 border-b border-amber-500/40 px-3 py-1.5 flex items-center justify-between gap-2 text-xs text-amber-200">
          <span className="truncate font-medium">
            测距仪已休眠或断连，请唤醒设备后重连
          </span>
          <button
            type="button"
            onClick={onReconnect}
            className="shrink-0 px-2.5 py-1 rounded-md bg-amber-400 text-[#1c1603] font-bold flex items-center gap-1 active:scale-95 transition-transform"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            一键重连
          </button>
        </div>
      )}

      <div className="px-2 py-1.5 flex items-center gap-1.5">
        {/* 返回 / 图标 */}
        {showBack ? (
          <button
            type="button"
            onClick={onBack}
            className="h-9 px-2.5 rounded-xl bg-sky-500/20 border border-sky-400/70 text-sky-100 text-xs font-extrabold flex items-center gap-0.5 shrink-0 shadow-sm active:scale-95"
            aria-label="返回上一级"
          >
            <ChevronLeft className="w-5 h-5 stroke-[2.6] -ml-1" />
            <span>返回</span>
          </button>
        ) : (
          <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center shrink-0">
            <Crosshair className="w-4 h-4 text-emerald-400" />
          </div>
        )}

        {/* 中左：标题 + 蓝牙状态胶囊 + 最新读数 */}
        <div className="min-w-0 flex-1 flex items-center gap-1.5">
          {!showBack && (
            <div className="min-w-0 mr-1">
              <div className="text-sm font-bold text-white truncate leading-tight">
                {title}
              </div>
              {subtitle && (
                <div className="text-[10px] text-slate-400 truncate leading-tight">
                  {subtitle}
                </div>
              )}
            </div>
          )}

          {/* 蓝牙连接状态按钮 */}
          <div className="relative" ref={menuRef}>
            {isConnected ? (
              <button
                type="button"
                onClick={() => setShowConnectMenu((v) => !v)}
                className="h-8 px-2 rounded-lg bg-emerald-500/15 border border-emerald-500/50 text-emerald-300 text-[11px] font-bold flex items-center gap-1 shrink-0 active:scale-95"
              >
                <span
                  className={`w-2 h-2 rounded-full bg-emerald-400 transition-transform duration-150 ${
                    pulseActive ? 'scale-125 shadow-[0_0_10px_#22c55e]' : ''
                  }`}
                />
                <BluetoothConnected className="w-3.5 h-3.5" />
                {!photoTitle && (
                  <span className="max-w-[46px] truncate">
                    {wakeLocked ? '常亮' : '已连'}
                  </span>
                )}
              </button>
            ) : isBusy ? (
              <button
                type="button"
                disabled
                className="h-8 px-2 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[11px] font-bold flex items-center gap-1 shrink-0"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                {!photoTitle && <span>{ble.connectionState === 'reconnecting' ? '重连' : '连接'}</span>}
              </button>
            ) : isUnexpectedDrop ? (
              <button
                type="button"
                onClick={onReconnect}
                className="h-8 px-2 rounded-lg bg-amber-400 text-[#1b1603] text-[11px] font-extrabold flex items-center gap-1 shrink-0 active:scale-95"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>重连</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowConnectMenu((v) => !v)}
                className="h-8 px-2 rounded-lg bg-canvas-elevated border border-canvas-border text-slate-300 text-[11px] font-semibold flex items-center gap-1 shrink-0 active:scale-95"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                <Bluetooth className="w-3.5 h-3.5 text-sky-400" />
                {!photoTitle && <span>连蓝牙</span>}
              </button>
            )}

            {/* 快捷连接下拉菜单 */}
            {showConnectMenu && (
              <div className="absolute left-0 top-11 w-56 rounded-xl bg-[#151c27] border border-canvas-border shadow-2xl p-2 z-50 space-y-1.5">
                {isConnected ? (
                  <>
                    <div className="px-2 py-1 text-[11px] text-slate-400 border-b border-canvas-border/70">
                      {ble.activeDriver === 'ildm' ? '圆方量尺宝' : '博世 GLM'} ·{' '}
                      {ble.deviceName || (ble.activeDriver === 'ildm' ? 'iLDM' : 'Bosch GLM')}
                      {wakeLocked ? ' · 屏幕常亮' : ''}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowConnectMenu(false);
                        onDisconnect();
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-rose-500/15 text-rose-300 text-xs font-bold flex items-center gap-2 active:scale-[0.98]"
                    >
                      <BluetoothOff className="w-4 h-4" />
                      断开连接
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setShowConnectMenu(false);
                        onConnect(false);
                      }}
                      className="w-full px-3 py-2.5 rounded-lg bg-emerald-500 text-[#052e16] text-xs font-extrabold flex items-center gap-2 active:scale-[0.98]"
                    >
                      <Bluetooth className="w-4 h-4" />
                      连接测距仪（博世 / 圆方）
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowConnectMenu(false);
                        onConnect(true);
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-canvas-bg border border-canvas-border text-slate-200 text-xs font-semibold flex items-center gap-2 active:scale-[0.98]"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-sky-400" />
                      扫描所有设备（兜底）
                    </button>
                    {ble.canReconnect && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowConnectMenu(false);
                          onReconnect();
                        }}
                        className="w-full px-3 py-2 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-bold flex items-center gap-2 active:scale-[0.98]"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        一键重连上次设备
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {/* 最新测距读数徽章（点击可粘贴填入当前未锁定标注线） */}
          {showBack && (
            <button
              type="button"
              onClick={onApplyLastReading}
              disabled={!ble.lastMeasurement}
              className={`h-8 px-2 rounded-lg border font-mono text-xs font-bold tabular-nums flex items-center gap-0.5 shrink-0 transition-colors active:scale-95 ${
                ble.lastMeasurement
                  ? hasSelectedLine
                    ? 'bg-[#090d12] border-emerald-500/60 text-emerald-300'
                    : 'bg-[#090d12] border-canvas-border text-yellow-300'
                  : 'bg-[#090d12] border-canvas-border/60 text-slate-500'
              }`}
              title={hasSelectedLine ? '点击将最近读数填入选中标注线' : '最近一次读数'}
            >
              <span>{ble.lastMeasurement ? `${ble.lastMeasurement.mm}` : '----'}</span>
            </button>
          )}

          {/* 画板页内联照片名（省去独立次级信息条） */}
          {photoTitle && (
            <span className="min-w-0 flex-1 text-[11px] font-bold text-slate-300 truncate px-0.5">
              {photoTitle}
            </span>
          )}
        </div>

        {/* 右侧：防漏清单 + 可选导出/模拟按钮 + 设置 */}
        <div className="flex items-center gap-1 shrink-0">
          {onOpenChecklist && (
            <button
              type="button"
              onClick={onOpenChecklist}
              className={`h-8 px-1.5 rounded-lg border text-[10px] font-bold flex items-center gap-0.5 active:scale-95 ${
                checklistSummary?.allRequiredDone
                  ? 'bg-emerald-500/20 border-emerald-400/55 text-emerald-200'
                  : 'bg-canvas-elevated border-canvas-border text-amber-200'
              }`}
              title="打开当前空间防漏清单"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span className="font-mono">
                {checklistSummary && checklistSummary.total > 0
                  ? `${checklistSummary.checked}/${checklistSummary.total}`
                  : '清单'}
              </span>
            </button>
          )}

          {onSharePhoto && (
            <button
              type="button"
              onClick={onSharePhoto}
              className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/45 flex items-center justify-center text-emerald-300 active:scale-95"
              title="导出当前标注图"
              aria-label="导出当前标注图"
            >
              <Share2 className="w-3.5 h-3.5" />
            </button>
          )}

          {showSimButton && (
            <button
              type="button"
              onClick={onSimulate}
              className="h-8 px-2 rounded-lg bg-yellow-400/15 border border-yellow-400/45 text-yellow-300 text-[11px] font-bold flex items-center gap-1 active:scale-95"
              title="仅无真机调试：随机生成模拟测距值"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>模拟</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenSettings}
            className="w-8 h-8 rounded-lg bg-canvas-elevated border border-canvas-border flex items-center justify-center text-slate-300 active:scale-95"
            aria-label="设置"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
