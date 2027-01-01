import { useState } from 'react';
import {
  Bluetooth,
  BluetoothOff,
  ChevronDown,
  ChevronUp,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Unlock,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import {
  DEFAULT_AUTO_SYNC_HEX,
  DEFAULT_BODY_OFFSET_MM,
  DEFAULT_ILDM_TRIGGER_HEX,
  DEFAULT_LASER_OFF_HEX,
  DEFAULT_LASER_ON_HEX,
  DEFAULT_REMOTE_SYNC_HEX,
  DEFAULT_REMOTE_TRIGGER_HEX,
  type BoschBleSnapshot,
} from '../services/boschBle';
import { speakMeasureDigits } from '../services/feedback';
import { CLEARANCE_TOLERANCE_PRESETS } from '../utils/clearance';
import {
  ANNOTATION_COLORS,
  DEFAULT_DEDUCT_FAB_POS,
  DEFAULT_LASER_FAB_POS,
  DEFAULT_STEP_PRESETS,
  LINE_LABEL_PRESETS,
  SPACE_PRESETS,
  TEXT_PRESETS,
  type AppSettings,
} from '../types/measure';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  ble: BoschBleSnapshot;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onConnect: (acceptAll: boolean) => void;
  onReconnect: () => void;
  onDisconnect: () => void;
  onForgetDevice: () => void;
  onSimulate: (customMm?: number) => void;
  onSimulateMinMax: (baseMm?: number) => void;
  onClearBleLogs: () => void;
  onOpenDataSafety: () => void;
  trashCount?: number;
  onClose: () => void;
}

export function SettingsModal({
  open,
  settings,
  ble,
  onUpdateSettings,
  onConnect,
  onReconnect,
  onDisconnect,
  onForgetDevice,
  onSimulate,
  onSimulateMinMax,
  onClearBleLogs,
  onOpenDataSafety,
  trashCount = 0,
  onClose,
}: SettingsModalProps) {
  const [simInput, setSimInput] = useState('1872');
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [textDraft, setTextDraft] = useState('');
  const [spaceDraft, setSpaceDraft] = useState('');
  const [labelDraft, setLabelDraft] = useState('');
  const [stepDraft, setStepDraft] = useState('');

  if (!open) return null;

  const isConnected = ble.connectionState === 'connected';

  const splitWords = (raw: string) =>
    raw
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const addWords = (
    key: 'customTextPresets' | 'customSpacePresets' | 'customLineLabelPresets',
    raw: string,
    clearFn: (v: string) => void
  ) => {
    const incoming = splitWords(raw);
    if (incoming.length === 0) return;
    const current = settings[key];
    const merged = [...current];
    for (const w of incoming) {
      if (!merged.includes(w)) merged.push(w);
    }
    onUpdateSettings({ [key]: merged } as Partial<AppSettings>);
    clearFn('');
  };

  const removeWord = (
    key: 'customTextPresets' | 'customSpacePresets' | 'customLineLabelPresets',
    word: string
  ) => {
    onUpdateSettings({
      [key]: settings[key].filter((w) => w !== word),
    } as Partial<AppSettings>);
  };

  const addSteps = () => {
    const nums = splitWords(stepDraft)
      .map((s) => parseInt(s, 10))
      .filter((n) => Number.isFinite(n) && n > 0 && n <= 9999);
    if (nums.length === 0) return;
    const merged = Array.from(new Set([...settings.customStepPresets, ...nums])).sort(
      (a, b) => a - b
    );
    onUpdateSettings({ customStepPresets: merged });
    setStepDraft('');
  };

  const removeStep = (val: number) => {
    onUpdateSettings({
      customStepPresets: settings.customStepPresets.filter((n) => n !== val),
    });
  };

  const toggleRow = (
    label: string,
    desc: string,
    checked: boolean,
    onChange: (v: boolean) => void
  ) => (
    <label className="flex items-center justify-between gap-3 py-2 cursor-pointer">
      <div>
        <div className="text-xs font-bold text-slate-100">{label}</div>
        <div className="text-[11px] text-slate-400">{desc}</div>
      </div>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="w-5 h-5 accent-emerald-500 shrink-0"
      />
    </label>
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md max-h-[88vh] flex flex-col bg-[#111720] border-t sm:border border-canvas-border rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden safe-bottom"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-canvas-border flex items-center justify-between shrink-0">
          <h3 className="text-sm font-bold text-white">设置与蓝牙调试</h3>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-canvas-elevated flex items-center justify-center text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-5 overflow-y-auto">
          {/* 数据安全快捷入口 */}
          <section>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenDataSafety();
              }}
              className="w-full h-12 px-3.5 rounded-xl bg-emerald-500/12 border border-emerald-500/45 text-emerald-200 text-xs font-extrabold flex items-center justify-between active:scale-[0.98]"
            >
              <span className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                数据安全中心（全量备份 / 恢复 / 回收站）
              </span>
              {trashCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-amber-400 text-[#1b1603] font-mono text-[10px]">
                  {trashCount}
                </span>
              )}
            </button>
          </section>

          {/* 蓝牙连接管理 */}
          <section className="space-y-2.5">
            <h4 className="text-xs font-bold text-emerald-400 uppercase tracking-wider">
              测距仪蓝牙连接（博世 GLM / 圆方量尺宝）
            </h4>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onConnect(false)}
                className="h-10 rounded-xl bg-emerald-500 text-[#052e16] text-xs font-extrabold flex items-center justify-center gap-1.5"
              >
                <Bluetooth className="w-4 h-4" />
                自动识别连接
              </button>
              <button
                type="button"
                onClick={() => onConnect(true)}
                className="h-10 rounded-xl bg-canvas-elevated border border-canvas-border text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5 text-sky-400" />
                扫描全部设备
              </button>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!ble.canReconnect || isConnected}
                onClick={onReconnect}
                className="flex-1 h-9 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs font-bold disabled:opacity-40"
              >
                一键重连
              </button>
              <button
                type="button"
                disabled={!isConnected}
                onClick={onDisconnect}
                className="flex-1 h-9 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-bold flex items-center justify-center gap-1 disabled:opacity-40"
              >
                <BluetoothOff className="w-3.5 h-3.5" />
                断开连接
              </button>
            </div>
            {ble.rememberedDevice && (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#0b1017] border border-canvas-border text-[11px]">
                <span className="text-slate-300 truncate">
                  已记住设备：
                  <strong className="text-emerald-300">
                    {ble.rememberedDevice.driver === 'ildm'
                      ? '圆方量尺宝'
                      : ble.rememberedDevice.driver === 'bosch'
                      ? '博世 GLM'
                      : '测距仪'}{' '}
                    · {ble.rememberedDevice.name}
                  </strong>
                  （下次自动连接）
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('清除后下次启动将不再自动连接该测距仪，确定清除吗？')) {
                      onForgetDevice();
                    }
                  }}
                  className="text-rose-300 font-bold shrink-0"
                >
                  清除
                </button>
              </div>
            )}
          </section>

          {/* 设备校准（加锁保护，两台设备分别保存固定偏移补偿） */}
          <section className="pt-3 border-t border-canvas-border space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                  {settings.calibrationLocked ? (
                    <Lock className="w-3.5 h-3.5" />
                  ) : (
                    <Unlock className="w-3.5 h-3.5 text-emerald-400" />
                  )}
                  设备校准（按设备独立固定偏移）
                </h4>
                <p className="text-[10px] text-slate-400 mt-0.5">
                  连哪把尺子自动生效对应偏移值（mm），关闭设置弹窗后自动重新加锁
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (settings.calibrationLocked) {
                    if (window.confirm('解锁后可修改博世 / 圆方测距仪校准偏移量，确定解锁吗？')) {
                      onUpdateSettings({ calibrationLocked: false });
                    }
                  } else {
                    onUpdateSettings({ calibrationLocked: true });
                  }
                }}
                className={`h-8 px-2.5 rounded-lg border text-[11px] font-extrabold shrink-0 flex items-center gap-1 active:scale-95 ${
                  settings.calibrationLocked
                    ? 'bg-amber-400/20 border-amber-400/60 text-amber-200'
                    : 'bg-emerald-500 border-emerald-300 text-[#052e16]'
                }`}
              >
                {settings.calibrationLocked ? (
                  <>
                    <Unlock className="w-3 h-3" />
                    解锁校准
                  </>
                ) : (
                  <>
                    <Lock className="w-3 h-3" />
                    锁定保存
                  </>
                )}
              </button>
            </div>

            <div
              className={`rounded-xl bg-[#0b1017] border p-2.5 space-y-3 transition-opacity ${
                settings.calibrationLocked
                  ? 'border-canvas-border opacity-60'
                  : 'border-emerald-500/55 opacity-100'
              }`}
            >
              {(
                [
                  {
                    driver: 'bosch' as const,
                    label: '博世 GLM 固定偏移',
                    value: settings.calibrationOffsetMm,
                    onChange: (v: number) =>
                      onUpdateSettings({ calibrationOffsetMm: v }),
                  },
                  {
                    driver: 'ildm' as const,
                    label: '圆方量尺宝固定偏移',
                    value: settings.ildmCalibrationOffsetMm,
                    onChange: (v: number) =>
                      onUpdateSettings({ ildmCalibrationOffsetMm: v }),
                  },
                ]
              ).map((item, idx) => {
                const isActive =
                  isConnected && ble.activeDriver === item.driver;
                return (
                  <div
                    key={item.driver}
                    className={
                      idx > 0
                        ? 'pt-2.5 border-t border-canvas-border/60 space-y-2'
                        : 'space-y-2'
                    }
                  >
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="text-slate-300 flex items-center gap-1.5 font-semibold">
                        {item.label}
                        {isActive && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/50 text-[10px] font-bold text-emerald-300">
                            当前连接
                          </span>
                        )}
                      </span>
                      <span className="font-mono text-sm font-extrabold text-amber-200">
                        {item.value > 0 ? `+${item.value}` : item.value} mm
                      </span>
                    </div>
                    <div className="grid grid-cols-[1fr_1fr_76px_1fr_1fr_auto] gap-1">
                      {[-5, -1].map((d) => (
                        <button
                          key={d}
                          type="button"
                          disabled={settings.calibrationLocked}
                          onClick={() => item.onChange(item.value + d)}
                          className="h-9 rounded-lg bg-canvas-elevated border border-canvas-border font-mono text-xs font-bold text-amber-200 disabled:cursor-not-allowed"
                        >
                          {d}
                        </button>
                      ))}
                      <input
                        type="number"
                        inputMode="numeric"
                        disabled={settings.calibrationLocked}
                        value={item.value}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10);
                          item.onChange(Number.isFinite(v) ? v : 0);
                        }}
                        className="h-9 px-1 rounded-lg bg-canvas-bg border border-canvas-border font-mono text-xs font-bold text-center text-white disabled:cursor-not-allowed"
                      />
                      {[1, 5].map((d) => (
                        <button
                          key={d}
                          type="button"
                          disabled={settings.calibrationLocked}
                          onClick={() => item.onChange(item.value + d)}
                          className="h-9 rounded-lg bg-canvas-elevated border border-canvas-border font-mono text-xs font-bold text-emerald-300 disabled:cursor-not-allowed"
                        >
                          +{d}
                        </button>
                      ))}
                      <button
                        type="button"
                        disabled={settings.calibrationLocked}
                        onClick={() => item.onChange(0)}
                        className="h-9 px-2 rounded-lg bg-rose-500/15 border border-rose-500/40 text-[10px] font-bold text-rose-300 disabled:cursor-not-allowed"
                      >
                        归零
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 模拟测距测试 */}
          <section className="space-y-2 pt-3 border-t border-canvas-border">
            <h4 className="text-xs font-bold text-yellow-300">
              模拟测距数据（仅无真机调试，非真实激光）
            </h4>
            <p className="text-[11px] text-slate-400">
              真正的远程激光测距请使用画板右下角圆形按钮（博世按设置发 {settings.remoteMode === 'sync-button' ? settings.remoteSyncTriggerHex : settings.remoteTriggerHex}；圆方量尺宝单击直接发 {settings.ildmTriggerHex} 触发单次测距）。
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => onSimulate()}
                className="px-3 h-10 rounded-xl bg-yellow-400 text-[#1b1603] text-xs font-extrabold flex items-center gap-1 shrink-0"
              >
                <Zap className="w-3.5 h-3.5" />
                随机发送
              </button>
              <input
                type="number"
                inputMode="numeric"
                value={simInput}
                onChange={(e) => setSimInput(e.target.value)}
                placeholder="输入 mm"
                className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-canvas-bg border border-canvas-border font-mono text-sm text-white"
              />
              <button
                type="button"
                onClick={() => {
                  const v = parseInt(simInput, 10);
                  if (Number.isFinite(v) && v > 0) onSimulate(v);
                }}
                className="px-3 h-10 rounded-xl bg-canvas-elevated border border-canvas-border text-xs font-bold text-yellow-300 shrink-0"
              >
                发送
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                const v = parseInt(simInput, 10);
                onSimulateMinMax(Number.isFinite(v) && v > 20 ? v : undefined);
              }}
              className="w-full h-9 rounded-xl bg-sky-500/15 border border-sky-400/45 text-sky-200 text-[11px] font-bold flex items-center justify-center gap-1 active:scale-[0.98]"
            >
              模拟 C0 55 10 0A Min/Max 极值帧
            </button>
          </section>

          {/* 防返工校验与语音播报 */}
          <section className="space-y-3 pt-3 border-t border-canvas-border">
            <h4 className="text-xs font-bold text-emerald-400">
              防返工校验与纯数字语音
            </h4>

            <div className="rounded-xl bg-[#0b1017] border border-canvas-border p-2.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-slate-100">纯逐位数字语音播报</div>
                  <div className="text-[11px] text-slate-400">
                    离线真人普通话单字（Xiaoxiao），逐位清晰不吞音，不播千百十与单位
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.voiceEnabled}
                  onChange={(e) => onUpdateSettings({ voiceEnabled: e.target.checked })}
                  className="w-5 h-5 accent-emerald-500 shrink-0"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-slate-400 shrink-0 mr-1">语速</span>
                {(
                  [
                    { key: 'slow', label: '慢速' },
                    { key: 'normal', label: '适中(推荐)' },
                    { key: 'fast', label: '较快' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => onUpdateSettings({ voiceRate: item.key })}
                    className={`h-8 px-2.5 rounded-lg border text-[11px] font-bold active:scale-95 ${
                      settings.voiceRate === item.key
                        ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                        : 'bg-canvas-elevated border-canvas-border text-slate-300'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => speakMeasureDigits(2350, settings.voiceRate)}
                  className="h-8 px-3 rounded-lg bg-emerald-500/15 border border-emerald-500/45 text-emerald-200 text-[11px] font-bold inline-flex items-center gap-1.5 active:scale-95"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  试听「2350」
                </button>
                <button
                  type="button"
                  onClick={() => speakMeasureDigits(1289, settings.voiceRate)}
                  className="h-8 px-3 rounded-lg bg-sky-500/15 border border-sky-400/45 text-sky-200 text-[11px] font-bold inline-flex items-center gap-1.5 active:scale-95"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  试听「1289」
                </button>
              </div>
            </div>

            <div className="rounded-xl bg-[#0b1017] border border-canvas-border p-2.5 space-y-2">
              <div>
                <div className="text-xs font-bold text-slate-100">
                  三段净空超差预警阈值 (mm)
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                  默认 10mm：参照定制收口余量经验（常规腻子/木作收口可消化 &lt;10mm，≥10mm 极差易出现缝隙或卡柜，自动红标+双震提醒）
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {CLEARANCE_TOLERANCE_PRESETS.map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => onUpdateSettings({ clearanceToleranceMm: val })}
                    className={`h-8 px-2.5 rounded-lg border font-mono text-xs font-bold active:scale-95 ${
                      settings.clearanceToleranceMm === val
                        ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                        : 'bg-canvas-elevated border-canvas-border text-slate-300'
                    }`}
                  >
                    {val}
                  </button>
                ))}
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={200}
                  value={settings.clearanceToleranceMm}
                  onChange={(e) => {
                    const v = parseInt(e.target.value, 10);
                    if (Number.isFinite(v) && v >= 1 && v <= 200) {
                      onUpdateSettings({ clearanceToleranceMm: v });
                    }
                  }}
                  className="ml-auto w-16 h-8 px-2 rounded-lg bg-canvas-bg border border-canvas-border font-mono text-xs font-bold text-center text-white"
                />
              </div>
            </div>

            {toggleRow(
              'Min/Max 连续帧默认取最小值',
              '开启后收到 C0 55 10 0A 帧自动取最小净空写入当前线，同时保留快捷选值胶囊',
              settings.preferMinOnMinMaxFrame,
              (v) => onUpdateSettings({ preferMinOnMinMaxFrame: v })
            )}
          </section>

          {/* 现场操作偏好 */}
          <section className="divide-y divide-canvas-border/60 pt-2 border-t border-canvas-border">
            {toggleRow(
              '水平/垂直吸附辅助线',
              '默认关闭以方便精细自由标注；开启后画线接近水平/垂直 ±8° 会显示辅助虚线并自动拉直',
              settings.enableSnapGuide,
              (v) => onUpdateSettings({ enableSnapGuide: v, snapAngleDeg: v ? 8 : 0 })
            )}
            {toggleRow(
              '两步远程激光测距（推荐）',
              '按第 1 下开启激光瞄准指示位置，按第 2 下触发测量并填入数值（符合 GLM 50-27 CG 实机逻辑）',
              settings.twoStepRemoteMeasure,
              (v) => onUpdateSettings({ twoStepRemoteMeasure: v })
            )}
            {toggleRow(
              '隐藏数字后的 mm 单位',
              '开启后标注仅显示纯数字更清爽，画板左下角与导出图右下角统一注明「单位: mm」',
              settings.hideUnitMm,
              (v) => onUpdateSettings({ hideUnitMm: v })
            )}
            {toggleRow(
              '导出 ZIP 附带电脑端数据包（推荐）',
              '自动在压缩包内附带 project.json 矢量数据、raw/ 无标原图与 measurements.csv 明细表，供电脑端看图软件直接打开',
              settings.includeDesktopPackageInZip,
              (v) => onUpdateSettings({ includeDesktopPackageInZip: v })
            )}
            {toggleRow(
              '顶栏显示模拟测试按钮',
              '默认关闭避免误点；仅在没有真机调试画板时建议开启',
              settings.showSimButtonInBar,
              (v) => onUpdateSettings({ showSimButtonInBar: v })
            )}
            {toggleRow(
              '测距后自动跳选下一条空线',
              '开启后每测完一条自动选中下一条未锁定空线；关闭则停留当前线方便重测覆盖',
              settings.autoAdvanceToNextEmpty,
              (v) => onUpdateSettings({ autoAdvanceToNextEmpty: v })
            )}
            {toggleRow(
              '端点拖动局部放大镜',
              '画线或微调端点时自动弹出 2.5x 十字准星放大镜',
              settings.showMagnifier,
              (v) => onUpdateSettings({ showMagnifier: v })
            )}
            {toggleRow(
              '提示音（滴声）',
              '蓝牙收到有效读数填入时播放离线合成提示音',
              settings.soundEnabled,
              (v) => onUpdateSettings({ soundEnabled: v })
            )}
            {toggleRow(
              '震动反馈',
              '蓝牙收到有效读数填入时短震 80ms',
              settings.vibrateEnabled,
              (v) => onUpdateSettings({ vibrateEnabled: v })
            )}
          </section>

          {/* 默认颜色与照片分辨率 */}
          <section className="space-y-3 pt-3 border-t border-canvas-border">
            <div>
              <div className="text-xs font-bold text-slate-200 mb-2">默认标注颜色</div>
              <div className="flex items-center gap-2.5">
                {ANNOTATION_COLORS.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    onClick={() => onUpdateSettings({ defaultColor: c.value })}
                    className={`w-8 h-8 rounded-full border-2 transition-transform ${
                      settings.defaultColor === c.value
                        ? 'border-white scale-110'
                        : 'border-transparent opacity-80'
                    }`}
                    style={{ backgroundColor: c.value }}
                    title={c.name}
                  />
                ))}
              </div>
            </div>

            <div>
              <div className="text-xs font-bold text-slate-200 mb-1.5">新拍照/导入图片长边上限</div>
              <select
                value={settings.maxImageDimension}
                onChange={(e) =>
                  onUpdateSettings({ maxImageDimension: Number(e.target.value) })
                }
                className="w-full h-10 px-3 rounded-xl bg-canvas-bg border border-canvas-border text-xs text-slate-100"
              >
                <option value={2560}>高清推荐（2560px · 省内存微信秒发）</option>
                <option value={2048}>均衡模式（2048px · 极快导出）</option>
                <option value={0}>保留 100% 原始分辨率（注意大项目内存）</option>
              </select>
            </div>
          </section>

          {/* 自定义候选词库后台管理（可折叠） */}
          <section className="pt-3 border-t border-canvas-border space-y-2.5">
            <button
              type="button"
              onClick={() => setPresetsOpen((v) => !v)}
              className="w-full h-10 px-3 rounded-xl bg-canvas-surface border border-canvas-border text-xs font-bold text-slate-100 flex items-center justify-between"
            >
              <span>自定义候选词库管理（备注 / 空间 / 减尺）</span>
              {presetsOpen ? (
                <ChevronUp className="w-4 h-4 text-emerald-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400" />
              )}
            </button>

            {presetsOpen && (
              <div className="space-y-4 rounded-xl bg-[#0b1017] border border-canvas-border p-3">
                {/* 1. 文字备注/点位 */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-emerald-300">
                      文字备注 / 点位词库
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({ customTextPresets: [...TEXT_PRESETS] })
                      }
                      className="text-[10px] text-slate-400 flex items-center gap-0.5 hover:text-white"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      恢复默认
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {settings.customTextPresets.map((w) => (
                      <span
                        key={w}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-canvas-elevated border border-canvas-border text-[11px] text-slate-200"
                      >
                        {w}
                        <button
                          type="button"
                          onClick={() => removeWord('customTextPresets', w)}
                          className="text-slate-400 hover:text-rose-300"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={textDraft}
                      onChange={(e) => setTextDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          addWords('customTextPresets', textDraft, setTextDraft);
                        }
                      }}
                      placeholder="新增词（支持空格或逗号批量添加）"
                      className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-canvas-bg border border-canvas-border text-[11px] text-white"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        addWords('customTextPresets', textDraft, setTextDraft)
                      }
                      className="h-8 px-2.5 rounded-lg bg-emerald-500/20 border border-emerald-500/45 text-emerald-300 text-[11px] font-bold flex items-center gap-0.5 shrink-0"
                    >
                      <Plus className="w-3 h-3" />
                      添加
                    </button>
                  </div>
                </div>

                {/* 2. 空间命名 */}
                <div className="space-y-1.5 pt-2.5 border-t border-canvas-border/60">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-sky-300">
                      空间命名词库
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({ customSpacePresets: [...SPACE_PRESETS] })
                      }
                      className="text-[10px] text-slate-400 flex items-center gap-0.5 hover:text-white"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      恢复默认
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {settings.customSpacePresets.map((w) => (
                      <span
                        key={w}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-canvas-elevated border border-canvas-border text-[11px] text-slate-200"
                      >
                        {w}
                        <button
                          type="button"
                          onClick={() => removeWord('customSpacePresets', w)}
                          className="text-slate-400 hover:text-rose-300"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={spaceDraft}
                      onChange={(e) => setSpaceDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          addWords('customSpacePresets', spaceDraft, setSpaceDraft);
                        }
                      }}
                      placeholder="如：衣帽间 书房 儿童房"
                      className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-canvas-bg border border-canvas-border text-[11px] text-white"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        addWords('customSpacePresets', spaceDraft, setSpaceDraft)
                      }
                      className="h-8 px-2.5 rounded-lg bg-sky-500/20 border border-sky-500/45 text-sky-300 text-[11px] font-bold flex items-center gap-0.5 shrink-0"
                    >
                      <Plus className="w-3 h-3" />
                      添加
                    </button>
                  </div>
                </div>

                {/* 3. 尺寸线备注 */}
                <div className="space-y-1.5 pt-2.5 border-t border-canvas-border/60">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-yellow-300">
                      尺寸线备注词库
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          customLineLabelPresets: [...LINE_LABEL_PRESETS],
                        })
                      }
                      className="text-[10px] text-slate-400 flex items-center gap-0.5 hover:text-white"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      恢复默认
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {settings.customLineLabelPresets.map((w) => (
                      <span
                        key={w}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-canvas-elevated border border-canvas-border text-[11px] text-slate-200"
                      >
                        {w}
                        <button
                          type="button"
                          onClick={() => removeWord('customLineLabelPresets', w)}
                          className="text-slate-400 hover:text-rose-300"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={labelDraft}
                      onChange={(e) => setLabelDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          addWords('customLineLabelPresets', labelDraft, setLabelDraft);
                        }
                      }}
                      placeholder="如：毛坯 贴砖后 见光板"
                      className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-canvas-bg border border-canvas-border text-[11px] text-white"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        addWords('customLineLabelPresets', labelDraft, setLabelDraft)
                      }
                      className="h-8 px-2.5 rounded-lg bg-yellow-400/20 border border-yellow-400/45 text-yellow-200 text-[11px] font-bold flex items-center gap-0.5 shrink-0"
                    >
                      <Plus className="w-3 h-3" />
                      添加
                    </button>
                  </div>
                </div>

                {/* 4. 常用减尺步长 */}
                <div className="space-y-1.5 pt-2.5 border-t border-canvas-border/60">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-amber-300">
                      常用减尺步长 (mm)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          customStepPresets: [...DEFAULT_STEP_PRESETS],
                        })
                      }
                      className="text-[10px] text-slate-400 flex items-center gap-0.5 hover:text-white"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      恢复默认
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {settings.customStepPresets.map((n) => (
                      <span
                        key={n}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-canvas-elevated border border-canvas-border font-mono text-[11px] text-amber-200"
                      >
                        {n}
                        <button
                          type="button"
                          onClick={() => removeStep(n)}
                          className="text-slate-400 hover:text-rose-300"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={stepDraft}
                      onChange={(e) => setStepDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') addSteps();
                      }}
                      placeholder="如：9 16 22 36"
                      className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-canvas-bg border border-canvas-border font-mono text-[11px] text-white"
                    />
                    <button
                      type="button"
                      onClick={addSteps}
                      className="h-8 px-2.5 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-200 text-[11px] font-bold flex items-center gap-0.5 shrink-0"
                    >
                      <Plus className="w-3 h-3" />
                      添加
                    </button>
                  </div>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() =>
                onUpdateSettings({
                  laserFabPos: { ...DEFAULT_LASER_FAB_POS },
                  deductFabPos: { ...DEFAULT_DEDUCT_FAB_POS },
                })
              }
              className="w-full h-9 rounded-lg bg-canvas-surface border border-canvas-border text-[11px] font-bold text-slate-300 flex items-center justify-center gap-1.5 active:scale-95"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重置悬浮按钮位置到默认角落
            </button>
          </section>

          {/* 圆方量尺宝（iLDM）协议 */}
          <section className="space-y-2.5 pt-3 border-t border-canvas-border">
            <h4 className="text-xs font-bold text-sky-300">圆方量尺宝（iLDM）协议</h4>
            <div className="rounded-xl bg-[#0b1017] border border-canvas-border px-3 py-2 font-mono text-[11px] text-slate-300 space-y-0.5">
              <div>Service: <span className="text-emerald-300">0xFFF0</span> · TX: <span className="text-yellow-300">0xFFF1</span> · RX: <span className="text-sky-300">0xFFF2</span></div>
              <div className="text-[10px] text-slate-400 font-sans">
                25 字节 D5 F0 … 0D 自动分包拼帧，取 S4 最新实测值，已过滤 0xEFFFFFFF（空）与 0xEFFFFFFE（测量中）
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                遥控测距指令 HEX（默认 {DEFAULT_ILDM_TRIGGER_HEX}）
              </label>
              <input
                type="text"
                value={settings.ildmTriggerHex}
                onChange={(e) =>
                  onUpdateSettings({
                    ildmTriggerHex: e.target.value.toUpperCase(),
                  })
                }
                className="w-full h-9 px-3 rounded-lg bg-canvas-bg border border-sky-500/40 font-mono text-xs text-sky-300 uppercase"
              />
            </div>
          </section>

          {/* 远程触发模式与固件自定义 HEX 协议指令 */}
          <section className="space-y-2.5 pt-3 border-t border-canvas-border">
            <h4 className="text-xs font-bold text-slate-300">博世 GLM 固件指令</h4>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                远程测量触发方式
              </label>
              <select
                value={settings.remoteMode}
                onChange={(e) =>
                  onUpdateSettings({
                    remoteMode:
                      e.target.value === 'raw-legacy' ? 'raw-legacy' : 'sync-button',
                  })
                }
                className="w-full h-10 px-2.5 rounded-lg bg-canvas-bg border border-emerald-500/45 text-xs text-white"
              >
                <option value="sync-button">
                  实体键模拟 C0 56（推荐：哔声 + 屏显 + 含机身基准）
                </option>
                <option value="raw-legacy">
                  底层静音兼容 C0 41/40（自动补机身 +{settings.remoteBodyOffsetMm}mm）
                </option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                模拟实体测量键指令（默认 {DEFAULT_REMOTE_SYNC_HEX}）
              </label>
              <input
                type="text"
                value={settings.remoteSyncTriggerHex}
                onChange={(e) =>
                  onUpdateSettings({
                    remoteSyncTriggerHex: e.target.value.toUpperCase(),
                  })
                }
                className="w-full h-9 px-3 rounded-lg bg-canvas-bg border border-canvas-border font-mono text-xs text-emerald-300 uppercase"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                前基准帧自动机身补偿 mm（仅用于 00 04 兼容帧，默认 {DEFAULT_BODY_OFFSET_MM}）
              </label>
              <input
                type="number"
                inputMode="numeric"
                value={settings.remoteBodyOffsetMm}
                onChange={(e) => {
                  const v = parseInt(e.target.value, 10);
                  onUpdateSettings({
                    remoteBodyOffsetMm: Number.isFinite(v) ? v : DEFAULT_BODY_OFFSET_MM,
                  });
                }}
                className="w-full h-9 px-3 rounded-lg bg-canvas-bg border border-canvas-border font-mono text-xs text-yellow-200"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                开激光指令（兼容模式，默认 {DEFAULT_LASER_ON_HEX}）
              </label>
              <input
                type="text"
                value={settings.laserOnHex}
                onChange={(e) =>
                  onUpdateSettings({ laserOnHex: e.target.value.toUpperCase() })
                }
                className="w-full h-9 px-3 rounded-lg bg-canvas-bg border border-canvas-border font-mono text-xs text-amber-300 uppercase"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                关激光指令（默认 {DEFAULT_LASER_OFF_HEX}）
              </label>
              <input
                type="text"
                value={settings.laserOffHex}
                onChange={(e) =>
                  onUpdateSettings({ laserOffHex: e.target.value.toUpperCase() })
                }
                className="w-full h-9 px-3 rounded-lg bg-canvas-bg border border-canvas-border font-mono text-xs text-slate-300 uppercase"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                远程单次测距触发指令（默认 {DEFAULT_REMOTE_TRIGGER_HEX}）
              </label>
              <input
                type="text"
                value={settings.remoteTriggerHex}
                onChange={(e) =>
                  onUpdateSettings({ remoteTriggerHex: e.target.value.toUpperCase() })
                }
                className="w-full h-9 px-3 rounded-lg bg-canvas-bg border border-canvas-border font-mono text-xs text-emerald-300 uppercase"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Auto-Sync 握手指令（默认 {DEFAULT_AUTO_SYNC_HEX}）
              </label>
              <input
                type="text"
                value={settings.autoSyncHex}
                onChange={(e) =>
                  onUpdateSettings({ autoSyncHex: e.target.value.toUpperCase() })
                }
                className="w-full h-9 px-3 rounded-lg bg-canvas-bg border border-canvas-border font-mono text-xs text-sky-300 uppercase"
              />
            </div>
          </section>

          {/* 最近 BLE 原始通信日志 */}
          <section className="space-y-2 pt-3 border-t border-canvas-border">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold text-slate-300">
                最近 BLE 通信日志 ({ble.logs.length})
              </h4>
              <button
                type="button"
                onClick={onClearBleLogs}
                className="text-[11px] text-slate-400 flex items-center gap-1 hover:text-rose-300"
              >
                <Trash2 className="w-3 h-3" />
                清空
              </button>
            </div>
            <div className="bg-[#070a0e] border border-canvas-border rounded-xl p-2.5 max-h-44 overflow-y-auto font-mono text-[10px] space-y-1">
              {ble.logs.length === 0 ? (
                <div className="text-slate-500 text-center py-3">暂无通信记录</div>
              ) : (
                ble.logs.map((entry, idx) => (
                  <div key={`${entry.time}-${idx}`} className="break-all leading-relaxed">
                    <span className="text-slate-500">[{entry.time}]</span>{' '}
                    <span
                      className={
                        entry.type === 'RX'
                          ? 'text-emerald-400 font-bold'
                          : entry.type === 'TX'
                          ? 'text-yellow-300 font-bold'
                          : entry.type === 'ERR'
                          ? 'text-rose-400 font-bold'
                          : 'text-sky-400'
                      }
                    >
                      [{entry.type}]
                    </span>{' '}
                    <span className="text-slate-200">{entry.message}</span>
                    {entry.hex && (
                      <span className="text-slate-400 ml-1">({entry.hex})</span>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
