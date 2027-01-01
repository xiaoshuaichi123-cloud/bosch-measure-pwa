import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { BottomToolbar } from './components/BottomToolbar';
import { CameraCaptureModal } from './components/CameraCaptureModal';
import { ChecklistModal } from './components/ChecklistModal';
import { DataSafetyModal } from './components/DataSafetyModal';
import { KeypadModal } from './components/KeypadModal';
import { MeasureCanvas } from './components/MeasureCanvas';
import { SettingsModal } from './components/SettingsModal';
import { TextNoteModal } from './components/TextNoteModal';
import { TopBleBar } from './components/TopBleBar';
import {
  createChecklistFromTemplate,
  detectChecklistCategory,
  getChecklistProgress,
} from './data/checklists';
import { ProjectDetailPage } from './pages/ProjectDetailPage';
import { ProjectListPage } from './pages/ProjectListPage';
import {
  clearEmergencyDraft,
  ensurePersistentStorage,
  loadEmergencyDraft,
  saveEmergencyDraft,
} from './services/backup';
import { boschBle, type BoschBleSnapshot } from './services/boschBle';
import {
  exportProjectAsZip,
  exportSinglePhoto,
  type ExportProgress,
} from './services/exporter';
import {
  WakeLockController,
  playBodyDeductionWarningBeep,
  primeSpeechSynthesis,
  triggerFeedback,
  vibrateDangerAlert,
  vibrateMeasure,
} from './services/feedback';
import {
  addPhoto,
  createProject,
  getDbStats,
  getPhoto,
  getPhotoBlob,
  listPhotos,
  listProjectsWithStats,
  loadSettings,
  renamePhoto,
  renameProject,
  savePhotoAnnotations,
  savePhotoChecklist,
  saveSettings,
  softDeletePhoto,
  softDeleteProject,
} from './services/storage';
import {
  createId,
  type Annotation,
  type AppSettings,
  type BleMeasurementEvent,
  type ChecklistTemplateItem,
  type LineAnnotation,
  type PhotoChecklist,
  type PhotoItem,
  type Point,
  type Project,
  type ProjectWithStats,
  type RectAnnotation,
  type SpaceChecklistCategory,
  type ToolMode,
  type TriClearanceData,
} from './types/measure';
import {
  TRI_SLOT_LABELS,
  applyTriSampleToLine,
  getFirstEmptyTriSlot,
  getNextTriSlotAfterFill,
  getTriClearanceStats,
} from './utils/clearance';

type ViewMode = 'projects' | 'detail' | 'canvas';

export function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [ble, setBle] = useState<BoschBleSnapshot>(() => boschBle.getSnapshot());
  const [heartbeatPulse, setHeartbeatPulse] = useState(0);
  const [wakeLocked, setWakeLocked] = useState(false);

  const [view, setView] = useState<ViewMode>('projects');
  const [readOnly, setReadOnly] = useState(false);
  const [projects, setProjects] = useState<ProjectWithStats[]>([]);
  const [trashCount, setTrashCount] = useState(0);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [activeProject, setActiveProject] = useState<Project | null>(null);
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [activePhoto, setActivePhoto] = useState<PhotoItem | null>(null);
  const [activePhotoBlob, setActivePhotoBlob] = useState<Blob | null>(null);

  // 画板交互状态
  const [tool, setTool] = useState<ToolMode>('line');
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<Annotation[][]>([]);

  // 弹窗与提示
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dataSafetyModal, setDataSafetyModal] = useState<'backup' | 'trash' | null>(null);
  const [dataBusy, setDataBusy] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [keypadTarget, setKeypadTarget] = useState<LineAnnotation | null>(null);
  const [keypadTriSlot, setKeypadTriSlot] = useState<0 | 1 | 2>(0);
  const [activeTriSlot, setActiveTriSlot] = useState<0 | 1 | 2>(0);
  const [recentMinMax, setRecentMinMax] = useState<BleMeasurementEvent | null>(null);
  const minMaxTimerRef = useRef<number | null>(null);
  const [textModal, setTextModal] = useState<{
    mode: 'new-text' | 'edit-text' | 'edit-rect-label';
    pos?: Point;
    id?: string;
    initialText: string;
  } | null>(null);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // 隐藏文件选择输入（系统相机兜底 / 相册多选）
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  // 最新引用供蓝牙与生命周期回调读取
  const latestRef = useRef({
    view,
    readOnly,
    activeProject,
    activePhoto,
    annotations,
    selectedId,
    activeTriSlot,
    settings,
    cameraOpen,
    checklistOpen,
    keypadTarget,
    textModal,
    settingsOpen,
    dataSafetyModal,
    lastAnnotationTs: 0,
  });
  latestRef.current.view = view;
  latestRef.current.readOnly = readOnly;
  latestRef.current.activeProject = activeProject;
  latestRef.current.activePhoto = activePhoto;
  latestRef.current.annotations = annotations;
  latestRef.current.selectedId = selectedId;
  latestRef.current.activeTriSlot = activeTriSlot;
  latestRef.current.settings = settings;
  latestRef.current.cameraOpen = cameraOpen;
  latestRef.current.checklistOpen = checklistOpen;
  latestRef.current.keypadTarget = keypadTarget;
  latestRef.current.textModal = textModal;
  latestRef.current.settingsOpen = settingsOpen;
  latestRef.current.dataSafetyModal = dataSafetyModal;

  const exitConfirmAtRef = useRef(0);
  const allowNextPopRef = useRef(false);

  const wakeLockRef = useRef<WakeLockController | null>(null);

  const showToast = useCallback((msg: string, duration = 2200) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToast(null), duration);
  }, []);

  // 刷新项目列表与回收站统计
  const refreshProjects = useCallback(async () => {
    setLoadingProjects(true);
    try {
      const [list, stats] = await Promise.all([
        listProjectsWithStats(),
        getDbStats(),
      ]);
      setTrashCount(stats.trashCount);
      setProjects((prev) => {
        prev.forEach((p) => {
          if (p.coverThumbUrl) URL.revokeObjectURL(p.coverThumbUrl);
        });
        return list;
      });
    } finally {
      setLoadingProjects(false);
    }
  }, []);

  const refreshPhotos = useCallback(async (projectId: string) => {
    const [list, stats] = await Promise.all([
      listPhotos(projectId),
      getDbStats(),
    ]);
    setPhotos(list);
    setTrashCount(stats.trashCount);
  }, []);

  // 持久化更新当前照片标注（先写紧急草稿，落库完成后清除）
  const applyAnnotations = useCallback(
    (next: Annotation[], recordHistory: boolean) => {
      if (latestRef.current.readOnly) return;
      if (recordHistory) {
        setUndoStack((prev) => {
          const updated = [...prev, latestRef.current.annotations];
          return updated.length > 30 ? updated.slice(updated.length - 30) : updated;
        });
      }
      const ts = Date.now();
      latestRef.current.lastAnnotationTs = ts;
      setAnnotations(next);
      const photo = latestRef.current.activePhoto;
      if (photo) {
        saveEmergencyDraft(photo.id, next, ts);
        void savePhotoAnnotations(photo.id, next, ts)
          .then(() => {
            if (latestRef.current.lastAnnotationTs === ts) {
              clearEmergencyDraft(photo.id);
            }
            setPhotos((prev) =>
              prev.map((p) =>
                p.id === photo.id ? { ...p, annotations: next, updatedAt: ts } : p
              )
            );
          })
          .catch(() => {
            showToast('本地保存异常，请勿关闭页面并及时全量备份！', 4000);
          });
      }
    },
    [showToast]
  );

  // 切换选中线时，若是三段净空线则自动定位到首个待测段
  useEffect(() => {
    if (!selectedId) return;
    const target = annotations.find((a) => a.id === selectedId);
    if (target && target.type === 'line' && target.triClearance) {
      setActiveTriSlot(getFirstEmptyTriSlot(target.triClearance));
    }
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 将测距数值写入指定尺寸线（支持普通线 + 三段净空校验 + 纯数字语音 + 超差预警）
  const applyMeasurementToLine = useCallback(
    (
      lineId: string,
      mm: number,
      source: 'ble' | 'sim',
      appliedCalibrationMm?: number,
      bodyDeductedMm?: number
    ) => {
      const cur = latestRef.current.annotations;
      const s = latestRef.current.settings;
      const target = cur.find((a) => a.id === lineId && a.type === 'line');
      if (!target || target.type !== 'line') return false;
      if (target.locked) {
        triggerFeedback(s, mm);
        showToast(`当前尺寸已锁定，未覆盖（读数 ${mm} 已暂存顶栏）`, 2600);
        return false;
      }

      if (target.triClearance) {
        const slot = latestRef.current.activeTriSlot;
        const updatedLine = applyTriSampleToLine(
          target,
          slot,
          mm,
          s.clearanceToleranceMm,
          source
        );
        const next = cur.map((a) =>
          a.id === lineId ? { ...updatedLine, stepAdjusted: undefined } : a
        );
        applyAnnotations(next, true);
        const stats = getTriClearanceStats(
          updatedLine.triClearance,
          s.clearanceToleranceMm
        );
        const nextSlot = stats
          ? getNextTriSlotAfterFill(stats.samples, slot)
          : slot;
        setActiveTriSlot(nextSlot);

        if (stats?.isOverTolerance) {
          triggerFeedback(s, mm, { alert: true });
          showToast(
            `⚠ 三段极差 ${stats.spreadMm}mm ≥ ${stats.toleranceMm}mm！最小净空 ${stats.minMm}${
              bodyDeductedMm ? ` · 已扣机身-${bodyDeductedMm}` : ''
            }`,
            3800
          );
        } else {
          triggerFeedback(s, mm);
          const minInfo =
            stats && stats.filledCount >= 2 && stats.minMm !== null
              ? ` · 最小 ${stats.minMm}`
              : '';
          const deductHint = bodyDeductedMm ? ` · 已扣机身-${bodyDeductedMm}` : '';
          showToast(`已填入「${TRI_SLOT_LABELS[slot]}」段 ${mm}${minInfo}${deductHint}`);
        }
        return true;
      }

      const next = cur.map((a) =>
        a.id === lineId && a.type === 'line'
          ? { ...a, valueMm: mm, source, stepAdjusted: undefined, updatedAt: Date.now() }
          : a
      );
      applyAnnotations(next, true);
      triggerFeedback(s, mm);

      const cal =
        appliedCalibrationMm !== undefined
          ? appliedCalibrationMm
          : boschBle.getSnapshot().activeDriver === 'ildm'
          ? s.ildmCalibrationOffsetMm
          : s.calibrationOffsetMm;
      const calHint = cal ? ` (校准${cal > 0 ? `+${cal}` : cal})` : '';
      const deductHint = bodyDeductedMm ? ` · 已扣机身-${bodyDeductedMm}` : '';

      if (s.autoAdvanceToNextEmpty) {
        const nextEmpty = next.find(
          (a) =>
            a.type === 'line' &&
            a.id !== lineId &&
            !a.locked &&
            a.valueMm === null
        );
        if (nextEmpty) {
          setSelectedId(nextEmpty.id);
          showToast(`已填入 ${mm}${calHint}${deductHint}，已跳至下一条空线`);
          return true;
        }
      }
      showToast(`已填入 ${mm}${calHint}${deductHint}`);
      return true;
    },
    [applyAnnotations, showToast]
  );

  // 同步运行参数给 BLE 服务（博世自动同步/119mm机身补偿/校准偏移 + 圆方校准偏移/遥控指令 + MinMax 策略）
  useEffect(() => {
    boschBle.configure({
      autoSyncHex: settings.autoSyncHex,
      remoteBodyOffsetMm: settings.remoteBodyOffsetMm,
      calibrationOffsetMm: settings.calibrationOffsetMm,
      ildmCalibrationOffsetMm: settings.ildmCalibrationOffsetMm,
      ildmTriggerHex: settings.ildmTriggerHex,
      preferMinOnMinMaxFrame: settings.preferMinOnMinMaxFrame,
    });
  }, [
    settings.autoSyncHex,
    settings.remoteBodyOffsetMm,
    settings.calibrationOffsetMm,
    settings.ildmCalibrationOffsetMm,
    settings.ildmTriggerHex,
    settings.preferMinOnMinMaxFrame,
  ]);

  // 订阅 Bosch BLE 状态、心跳、提示和测距事件
  useEffect(() => {
    const unsubState = boschBle.subscribeState(setBle);
    const unsubHb = boschBle.subscribeHeartbeat(() => {
      setHeartbeatPulse((n) => n + 1);
    });
    const unsubNotice = boschBle.subscribeNotice((n) => {
      showToast(n.message, n.level === 'warn' ? 3600 : 2200);
    });
    const unsubMeas = boschBle.subscribeMeasurement((evt: BleMeasurementEvent) => {
      const {
        view: v,
        readOnly: ro,
        selectedId: sid,
        annotations: anns,
        settings: s,
      } = latestRef.current;
      if (ro) return;
      if (evt.minMm !== undefined && evt.maxMm !== undefined) {
        setRecentMinMax(evt);
        if (minMaxTimerRef.current !== null) {
          window.clearTimeout(minMaxTimerRef.current);
        }
        minMaxTimerRef.current = window.setTimeout(() => {
          setRecentMinMax(null);
          minMaxTimerRef.current = null;
        }, 15000);
      }
      if (v === 'canvas' && sid) {
        const target = anns.find((a) => a.id === sid);
        if (target && target.type === 'line') {
          if (target.locked) {
            if (s.autoAdvanceToNextEmpty) {
              const nextEmpty = anns.find(
                (a) => a.type === 'line' && !a.locked && a.valueMm === null
              );
              if (nextEmpty) {
                setSelectedId(nextEmpty.id);
                applyMeasurementToLine(
                  nextEmpty.id,
                  evt.mm,
                  evt.protocol === 'SIM' ? 'sim' : 'ble',
                  evt.calibrationOffsetMm,
                  evt.bodyDeductedMm
                );
                return;
              }
            }
            triggerFeedback(s, evt.mm);
            showToast(
              `当前尺寸已锁定，未覆盖（读数 ${evt.mm} 已暂存顶栏${
                evt.bodyDeductedMm ? ` · 已扣机身-${evt.bodyDeductedMm}` : ''
              }）`,
              2600
            );
            return;
          }
          applyMeasurementToLine(
            target.id,
            evt.mm,
            evt.protocol === 'SIM' ? 'sim' : 'ble',
            evt.calibrationOffsetMm,
            evt.bodyDeductedMm
          );
          return;
        }
      }
      triggerFeedback(s, evt.mm);
      showToast(
        `收到读数 ${evt.mm}${
          evt.bodyDeductedMm ? ` · 已扣机身-${evt.bodyDeductedMm}` : ''
        }（选中未锁定线后点顶栏即可填入）`,
        2600
      );
    });

    return () => {
      unsubState();
      unsubHb();
      unsubNotice();
      unsubMeas();
    };
  }, [applyMeasurementToLine, showToast]); // eslint-disable-line react-hooks/exhaustive-deps

  // 启动：申请持久存储 + 检查紧急草稿 + 自动免询问搜索连接已记忆蓝牙测距仪 + 加载项目
  useEffect(() => {
    const wl = new WakeLockController(setWakeLocked);
    wakeLockRef.current = wl;

    void (async () => {
      await ensurePersistentStorage();
      const draft = loadEmergencyDraft();
      if (draft) {
        const existing = await getPhoto(draft.photoId);
        if (existing && !existing.deletedAt && draft.updatedAt > existing.updatedAt) {
          await savePhotoAnnotations(draft.photoId, draft.annotations, draft.updatedAt);
          showToast(`已自动恢复“${existing.name}”异常退出前的未保存标注`, 3600);
        }
        clearEmergencyDraft(draft.photoId);
      }
      await refreshProjects();
      // 打开软件后仅做 1 次温和的免询问直连尝试（绝不开启后台轮询/看门狗干扰连接）
      void boschBle.tryAutoConnect('startup');
    })();

    return () => {
      wl.dispose();
    };
  }, [refreshProjects, showToast]);

  // 异常退出/切后台兜底写草稿 + 切回前台自动恢复蓝牙连接
  useEffect(() => {
    const flushDraft = () => {
      const {
        view: v,
        readOnly: ro,
        activePhoto: ph,
        annotations: anns,
        lastAnnotationTs,
      } = latestRef.current;
      if (v === 'canvas' && ph && !ro) {
        const ts = Math.max(lastAnnotationTs, Date.now());
        saveEmergencyDraft(ph.id, anns, ts);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushDraft();
      } else if (document.visibilityState === 'visible') {
        void boschBle.tryAutoConnect('resume');
      }
    };
    window.addEventListener('pagehide', flushDraft);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flushDraft);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // 导出/备份/恢复进行中防误关提醒
  useEffect(() => {
    if (!dataBusy && !exportProgress) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dataBusy, exportProgress]);

  // 离开画板、进入阅读模式或切换照片时自动复位单次扣除机身长度状态
  useEffect(() => {
    if (view !== 'canvas' || readOnly) {
      boschBle.cancelDeductBodyOnce();
    }
  }, [view, readOnly, activePhoto?.id]);

  // 进入画板自动申请屏幕常亮，离开释放
  useEffect(() => {
    if (view === 'canvas') {
      void wakeLockRef.current?.enable();
    } else {
      void wakeLockRef.current?.disable();
    }
  }, [view]);

  // 进入/退出阅读模式
  const handleEnterReadOnly = () => {
    setSettingsOpen(false);
    setDataSafetyModal(null);
    setCameraOpen(false);
    setKeypadTarget(null);
    setTextModal(null);
    setSelectedId(null);
    setReadOnly(true);
    showToast('已进入阅读模式（仅支持翻阅查看，所有编辑已禁用）');
  };

  const handleExitReadOnly = () => {
    setReadOnly(false);
    showToast('已退出阅读模式，恢复编辑功能');
  };

  // 更新设置
  const handleUpdateSettings = (patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      if (patch.autoSyncHex) {
        boschBle.setAutoSyncHex(patch.autoSyncHex);
      }
      return next;
    });
  };

  // 快速新增自定义候选词
  const handleQuickAddPreset = useCallback(
    (
      key: 'customTextPresets' | 'customSpacePresets' | 'customLineLabelPresets',
      word: string
    ) => {
      const w = word.trim();
      if (!w) return;
      setSettings((prev) => {
        if (prev[key].includes(w)) return prev;
        const next = { ...prev, [key]: [...prev[key], w] };
        saveSettings(next);
        return next;
      });
      showToast(`已将“${w}”存为常用词`);
    },
    [showToast]
  );

  const handleRemovePreset = useCallback(
    (
      key: 'customTextPresets' | 'customSpacePresets' | 'customLineLabelPresets',
      word: string
    ) => {
      setSettings((prev) => {
        const next = { ...prev, [key]: prev[key].filter((w) => w !== word) };
        saveSettings(next);
        return next;
      });
    },
    []
  );

  // 蓝牙动作
  const handleConnect = async (acceptAll: boolean) => {
    primeSpeechSynthesis();
    try {
      const driver = await boschBle.connect(acceptAll, settings.autoSyncHex);
      if (driver === 'ildm') {
        showToast('圆方量尺宝已连接，单击右下角按钮即可测距');
      } else {
        showToast('Bosch GLM 已连接并激活同步');
      }
    } catch (err) {
      const error = err as Error;
      if (error.name !== 'NotFoundError') {
        showToast(`连接失败：${error.message}`, 3000);
      }
    }
  };

  const handleReconnect = async () => {
    primeSpeechSynthesis();
    try {
      const driver = await boschBle.reconnect();
      showToast(driver === 'ildm' ? '圆方量尺宝重连成功' : '博世测距仪重连成功');
    } catch (err) {
      const error = err as Error;
      showToast(`重连失败：${error.message}（请先唤醒测距仪）`, 3000);
    }
  };

  const handleTriggerMeasure = async () => {
    try {
      await boschBle.triggerRemoteMeasure(settings.remoteTriggerHex);
    } catch (err) {
      const error = err as Error;
      showToast(`远程测距失败：${error.message}`);
    }
  };

  const handleSimulate = (customMm?: number) => {
    primeSpeechSynthesis();
    boschBle.simulateMeasurement(customMm);
  };

  const handleSimulateMinMax = (baseMm?: number) => {
    primeSpeechSynthesis();
    boschBle.simulateMinMaxMeasurement(baseMm);
  };

  const handleToggleTriMode = useCallback(
    (lineId: string) => {
      if (latestRef.current.readOnly) return;
      const cur = latestRef.current.annotations;
      const target = cur.find((a) => a.id === lineId && a.type === 'line');
      if (!target || target.type !== 'line') return;
      if (target.locked) {
        showToast('该标注已锁定，无法切换三段模式', 2400);
        return;
      }

      if (target.triClearance) {
        const next = cur.map((a) =>
          a.id === lineId && a.type === 'line'
            ? { ...a, triClearance: undefined, updatedAt: Date.now() }
            : a
        );
        applyAnnotations(next, true);
        showToast('已关闭三段净空校验（保留当前最小净空值）');
      } else {
        const initTri: TriClearanceData = {
          samples: [target.valueMm, null, null],
          toleranceMm: latestRef.current.settings.clearanceToleranceMm,
        };
        const next = cur.map((a) =>
          a.id === lineId && a.type === 'line'
            ? { ...a, triClearance: initTri, updatedAt: Date.now() }
            : a
        );
        applyAnnotations(next, true);
        setActiveTriSlot(target.valueMm !== null ? 1 : 0);
        showToast('已开启三段净空：连测上/中/下自动取最小净空');
      }
    },
    [applyAnnotations, showToast]
  );

  const handleSaveChecklist = useCallback(
    (nextChecklist: PhotoChecklist) => {
      const photo = latestRef.current.activePhoto;
      if (!photo || latestRef.current.readOnly) return;
      setActivePhoto((prev) =>
        prev && prev.id === photo.id
          ? { ...prev, checklist: nextChecklist, updatedAt: nextChecklist.updatedAt }
          : prev
      );
      setPhotos((prev) =>
        prev.map((p) =>
          p.id === photo.id
            ? { ...p, checklist: nextChecklist, updatedAt: nextChecklist.updatedAt }
            : p
        )
      );
      void savePhotoChecklist(photo.id, nextChecklist).catch(() => {
        showToast('检查清单保存失败，请重试', 3000);
      });
    },
    [showToast]
  );

  const handleSaveChecklistTemplate = useCallback(
    (category: SpaceChecklistCategory, items: ChecklistTemplateItem[]) => {
      setSettings((prev) => {
        const next: AppSettings = {
          ...prev,
          customChecklistTemplates: {
            ...prev.customChecklistTemplates,
            [category]: items,
          },
        };
        saveSettings(next);
        return next;
      });
      showToast('已同步保存为该空间默认检查项');
    },
    [showToast]
  );

  const handleLaserMeasureAction = () => {
    primeSpeechSynthesis();
    if (ble.connectionState === 'connected') {
      // 圆方量尺宝（iLDM）：单击直接发送 D5 F0 E1 0D 亮红点单次出数
      if (ble.activeDriver === 'ildm') {
        if (settings.vibrateEnabled) vibrateMeasure(25);
        void boschBle
          .triggerIldmMeasure(settings.ildmTriggerHex)
          .catch((err) => {
            const error = err as Error;
            showToast(`圆方遥控测距失败：${error.message}`);
          });
        return;
      }

      if (settings.remoteMode === 'sync-button') {
        void boschBle
          .triggerSyncButton(settings.remoteSyncTriggerHex)
          .then((phase) => {
            if (phase === 'aimed') {
              if (settings.vibrateEnabled) vibrateMeasure(30);
              showToast('激光已开启，瞄准后再按一次测距', 2200);
            }
          })
          .catch((err) => {
            const error = err as Error;
            showToast(`远程按键失败：${error.message}`);
          });
        return;
      }

      // raw-legacy 兼容模式（C0 41 开激光 -> C0 40 测距，自动补 +119mm 机身）
      if (settings.twoStepRemoteMeasure && !ble.laserArmed) {
        void boschBle
          .turnLaserOn(settings.laserOnHex)
          .then(() => {
            if (settings.vibrateEnabled) vibrateMeasure(30);
            showToast('激光已开启，瞄准后请再按一次测距', 2200);
          })
          .catch((err) => {
            const error = err as Error;
            showToast(`开激光失败：${error.message}`);
          });
        return;
      }
      void handleTriggerMeasure();
    } else if (ble.canReconnect) {
      void handleReconnect();
    } else {
      void handleConnect(false);
    }
  };

  const handleTurnLaserOff = () => {
    void boschBle.turnLaserOff(settings.laserOffHex).then(() => {
      showToast('已关闭激光');
    });
  };

  const handleToggleDeductBodyOnce = useCallback(() => {
    primeSpeechSynthesis();
    const armed = boschBle.toggleDeductBodyOnce();
    const bodyLen = boschBle.getSnapshot().bodyLengthMm;
    if (armed) {
      playBodyDeductionWarningBeep();
      if (latestRef.current.settings.vibrateEnabled) {
        vibrateDangerAlert();
      }
      showToast(
        `⚠ 下次测量将扣除机身 -${bodyLen}mm（仅生效1次，再点可取消）`,
        3000
      );
    } else {
      showToast('已取消单次扣除机身长度', 1800);
    }
  }, [showToast]);

  const handleLockedBlocked = useCallback(
    (actionText: string) => {
      showToast(`该标注已锁定，无法${actionText}（请先点顶部解锁）`, 2400);
    },
    [showToast]
  );

  const handleToggleLock = useCallback(
    (id: string) => {
      if (latestRef.current.readOnly) return;
      const cur = latestRef.current.annotations;
      const target = cur.find((a) => a.id === id);
      if (!target) return;
      const nextLocked = !target.locked;
      const next = cur.map((a) =>
        a.id === id ? { ...a, locked: nextLocked, updatedAt: Date.now() } : a
      );
      applyAnnotations(next, false);
      showToast(nextLocked ? '已锁定（防误删/误拖/误测）' : '已解锁，可正常编辑');
    },
    [applyAnnotations, showToast]
  );

  const handleApplyLastReading = () => {
    const last = ble.lastMeasurement;
    if (!last || view !== 'canvas') return;
    const target = annotations.find((a) => a.id === selectedId);
    if (!target || target.type !== 'line') {
      showToast('请先点选一条尺寸标注线');
      return;
    }
    if (target.locked) {
      handleLockedBlocked('覆盖数值');
      return;
    }
    applyMeasurementToLine(
      target.id,
      last.mm,
      last.protocol === 'SIM' ? 'sim' : 'ble',
      last.calibrationOffsetMm,
      last.bodyDeductedMm
    );
  };

  // 项目管理动作
  const handleCreateProject = async (name: string, note: string) => {
    if (readOnly) return;
    const project = await createProject(name, note);
    await refreshProjects();
    setActiveProject(project);
    await refreshPhotos(project.id);
    setView('detail');
    showToast(`已创建项目：${project.name}`);
  };

  const handleOpenProject = async (project: ProjectWithStats) => {
    setActiveProject(project);
    await refreshPhotos(project.id);
    setView('detail');
  };

  const handleOpenMatchedPhoto = async (project: ProjectWithStats, photoId: string) => {
    setActiveProject(project);
    const list = await listPhotos(project.id);
    setPhotos(list);
    const target = list.find((p) => p.id === photoId);
    if (target) {
      await openPhotoInCanvas(target);
    } else {
      setView('detail');
    }
  };

  const handleRenameProject = async (projectId: string, name: string, note: string) => {
    if (readOnly) return;
    await renameProject(projectId, name, note);
    await refreshProjects();
    if (activeProject?.id === projectId) {
      setActiveProject({ ...activeProject, name, note });
    }
    showToast('项目信息已更新');
  };

  const handleDeleteProject = async (project: ProjectWithStats) => {
    if (readOnly) return;
    if (
      !window.confirm(
        `将项目“${project.name}”移入回收站？（随时可在“数据安全 / 备份 → 回收站”中还原，不会立即删除）`
      )
    ) {
      return;
    }
    await softDeleteProject(project.id);
    await refreshProjects();
    showToast('已移入回收站，可在数据安全中心找回');
  };

  // 照片管理动作
  const openPhotoInCanvas = async (photo: PhotoItem) => {
    const blob = await getPhotoBlob(photo.id);
    if (!blob) {
      showToast('找不到照片原图数据，请检查备份或重新导入');
      return;
    }
    setActivePhoto(photo);
    setActivePhotoBlob(blob);
    setAnnotations(photo.annotations);
    setUndoStack([]);
    setSelectedId(null);
    setTool('line');
    setView('canvas');
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (readOnly || !files || files.length === 0 || !activeProject) return;
    const arr = Array.from(files);
    showToast(`正在导入 ${arr.length} 张照片...`);
    let lastAdded: PhotoItem | null = null;
    try {
      for (const file of arr) {
        lastAdded = await addPhoto(activeProject.id, file, settings.maxImageDimension);
      }
      await refreshPhotos(activeProject.id);
      if (lastAdded && (arr.length === 1 || view === 'canvas')) {
        await openPhotoInCanvas(lastAdded);
      } else {
        showToast(`已导入 ${arr.length} 张照片`);
      }
    } catch (err) {
      const error = err as Error;
      showToast(`导入失败：${error.message}`, 3000);
    } finally {
      if (cameraInputRef.current) cameraInputRef.current.value = '';
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  const handleCameraCaptured = async (file: File, keepOpen: boolean) => {
    if (readOnly || !activeProject) return;
    const saved = await addPhoto(activeProject.id, file, settings.maxImageDimension);
    await refreshPhotos(activeProject.id);
    if (!keepOpen) {
      setCameraOpen(false);
      await openPhotoInCanvas(saved);
    }
  };

  const handleRenamePhoto = async (photoId: string, name: string) => {
    if (readOnly) return;
    await renamePhoto(photoId, name);
    const existingPhoto = photos.find((p) => p.id === photoId);
    const hasManualChecks = existingPhoto?.checklist?.items.some((i) => i.checked || i.custom);
    if (!hasManualChecks && !readOnly) {
      const matchedCategory = detectChecklistCategory(name);
      if (existingPhoto?.checklist && existingPhoto.checklist.category !== matchedCategory) {
        const refreshed = createChecklistFromTemplate(
          matchedCategory,
          settings.customChecklistTemplates
        );
        await savePhotoChecklist(photoId, refreshed);
      }
    }
    if (activeProject) await refreshPhotos(activeProject.id);
    if (activePhoto?.id === photoId) {
      setActivePhoto({ ...activePhoto, name });
    }
    showToast('已更新空间名称');
  };

  const handleDeletePhoto = async (photo: PhotoItem) => {
    if (readOnly) return;
    if (
      !window.confirm(`将“${photo.name}”移入回收站？（随时可在回收站中还原）`)
    ) {
      return;
    }
    await softDeletePhoto(photo.id);
    if (activeProject) await refreshPhotos(activeProject.id);
    showToast('照片已移入回收站，可在数据安全中心找回');
  };

  // 数据恢复/回收站变更后同步刷新视图
  const handleDataChanged = async () => {
    await refreshProjects();
    if (activeProject) {
      const list = await listPhotos(activeProject.id);
      setPhotos(list);
      if (activePhoto && !list.some((p) => p.id === activePhoto.id)) {
        setView('detail');
        setActivePhoto(null);
        setActivePhotoBlob(null);
        setSelectedId(null);
      }
    }
  };

  // 撤销与删除标注
  const handleUndo = () => {
    if (readOnly) return;
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      applyAnnotations(last, false);
      setSelectedId((sid) => (last.some((a) => a.id === sid) ? sid : null));
      return prev.slice(0, prev.length - 1);
    });
  };

  const handleDeleteSelected = () => {
    if (readOnly || !selectedId) return;
    const target = annotations.find((a) => a.id === selectedId);
    if (target?.locked) {
      handleLockedBlocked('删除');
      return;
    }
    const next = annotations.filter((a) => a.id !== selectedId);
    applyAnnotations(next, true);
    setSelectedId(null);
  };

  const handleManualInputToolbar = () => {
    if (readOnly) return;
    const target = annotations.find((a) => a.id === selectedId);
    if (target?.locked) {
      handleLockedBlocked('编辑');
      return;
    }
    if (target && target.type === 'line') {
      setKeypadTarget(target);
    } else if (target && target.type === 'rect') {
      setTextModal({
        mode: 'edit-rect-label',
        id: target.id,
        initialText: target.label || '',
      });
    } else if (target && target.type === 'text') {
      setTextModal({
        mode: 'edit-text',
        id: target.id,
        initialText: target.text,
      });
    } else {
      showToast('请先点击选择一条标注线');
    }
  };

  // 导出 ZIP / 单张分享
  const handleExportProjectZip = async (project: Project) => {
    try {
      setExportProgress({
        current: 0,
        total: 1,
        stage: 'rendering',
        label: '正在准备导出...',
      });
      const result = await exportProjectAsZip(project, setExportProgress, {
        hideUnitMm: settings.hideUnitMm,
        includeDesktopPackage: settings.includeDesktopPackageInZip,
        calibrationOffsetMm:
          ble.activeDriver === 'ildm'
            ? settings.ildmCalibrationOffsetMm
            : settings.calibrationOffsetMm,
        clearanceToleranceMm: settings.clearanceToleranceMm,
      });
      setExportProgress(null);
      if (result === 'shared') showToast('已唤起系统分享面板');
      else if (result === 'downloaded') showToast('ZIP 打包完成，已开始下载');
    } catch (err) {
      setExportProgress(null);
      const error = err as Error;
      showToast(`导出失败：${error.message}`, 3000);
    }
  };

  const handleShareSingle = async (project: Project, photo: PhotoItem) => {
    try {
      showToast('正在合成高清标注图...');
      const latestPhoto =
        activePhoto?.id === photo.id ? { ...photo, annotations } : photo;
      const result = await exportSinglePhoto(
        project,
        latestPhoto,
        settings.hideUnitMm,
        settings.clearanceToleranceMm
      );
      if (result === 'shared') showToast('已唤起分享');
      else if (result === 'downloaded') showToast('已保存标注图');
    } catch (err) {
      const error = err as Error;
      showToast(`分享失败：${error.message}`, 3000);
    }
  };

  const handleBack = () => {
    if (view === 'canvas') {
      setView('detail');
      setActivePhoto(null);
      setActivePhotoBlob(null);
      setSelectedId(null);
      if (activeProject) void refreshPhotos(activeProject.id);
    } else if (view === 'detail') {
      setView('projects');
      setActiveProject(null);
      void refreshProjects();
    }
  };

  // 全局 History 哨兵守卫：全面接管手机左右边缘滑动返回手势与系统返回键，优先逐层返回而非直接退出
  useEffect(() => {
    if (typeof window === 'undefined' || !window.history?.pushState) return;
    if (!window.history.state || !window.history.state.boschGuard) {
      window.history.replaceState({ boschGuard: 'base' }, '');
      window.history.pushState({ boschGuard: 'active' }, '');
    }

    const pushSentinel = () => {
      window.history.pushState({ boschGuard: 'active' }, '');
    };

    const onPopState = () => {
      if (allowNextPopRef.current) {
        allowNextPopRef.current = false;
        return;
      }
      const cur = latestRef.current;

      // 1. 最上层弹窗优先关闭
      if (cur.cameraOpen) {
        setCameraOpen(false);
        pushSentinel();
        return;
      }
      if (cur.keypadTarget) {
        setKeypadTarget(null);
        pushSentinel();
        return;
      }
      if (cur.textModal) {
        setTextModal(null);
        pushSentinel();
        return;
      }
      if (cur.checklistOpen) {
        setChecklistOpen(false);
        pushSentinel();
        return;
      }
      if (cur.settingsOpen) {
        if (!cur.settings.calibrationLocked) {
          handleUpdateSettings({ calibrationLocked: true });
        }
        setSettingsOpen(false);
        pushSentinel();
        return;
      }
      if (cur.dataSafetyModal) {
        setDataSafetyModal(null);
        pushSentinel();
        return;
      }

      // 2. 页面层级逐级返回
      if (cur.view === 'canvas') {
        setView('detail');
        setActivePhoto(null);
        setActivePhotoBlob(null);
        setSelectedId(null);
        if (cur.activeProject) void refreshPhotos(cur.activeProject.id);
        pushSentinel();
        return;
      }
      if (cur.view === 'detail') {
        setView('projects');
        setActiveProject(null);
        void refreshProjects();
        pushSentinel();
        return;
      }

      // 3. 首页：阅读模式先退出阅读，否则 2 秒内连续滑动两次才放行退出
      if (cur.readOnly) {
        setReadOnly(false);
        showToast('已退出阅读模式，恢复编辑功能');
        pushSentinel();
        return;
      }

      const now = Date.now();
      if (now - exitConfirmAtRef.current < 2000) {
        allowNextPopRef.current = true;
        window.history.back();
        return;
      }
      exitConfirmAtRef.current = now;
      showToast('再滑一次退出软件', 2000);
      pushSentinel();
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [refreshPhotos, refreshProjects, showToast]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedAnn = annotations.find((a) => a.id === selectedId) ?? null;
  const activePhotoIndex = activePhoto
    ? photos.findIndex((p) => p.id === activePhoto.id)
    : -1;
  const activeChecklist: PhotoChecklist | null = activePhoto
    ? activePhoto.checklist ??
      createChecklistFromTemplate(
        detectChecklistCategory(activePhoto.name),
        settings.customChecklistTemplates
      )
    : null;
  const activeChecklistSummary =
    view === 'canvas' && activePhoto?.checklist
      ? getChecklistProgress(activePhoto.checklist)
      : view === 'canvas' && activeChecklist
      ? { checked: 0, total: activeChecklist.items.length, allRequiredDone: false }
      : undefined;

  // 阅读模式看图翻页（上一张 / 下一张）
  const handleSwitchPhotoByOffset = useCallback(
    (delta: -1 | 1) => {
      if (!activePhoto || photos.length === 0) return;
      const curIdx = photos.findIndex((p) => p.id === activePhoto.id);
      const nextIdx = curIdx + delta;
      if (nextIdx < 0 || nextIdx >= photos.length) return;
      void openPhotoInCanvas(photos[nextIdx]);
    },
    [activePhoto, photos] // eslint-disable-line react-hooks/exhaustive-deps
  );

  // 阅读模式支持键盘左右键翻页
  useEffect(() => {
    if (!readOnly || view !== 'canvas') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        handleSwitchPhotoByOffset(-1);
      } else if (e.key === 'ArrowRight') {
        handleSwitchPhotoByOffset(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [readOnly, view, handleSwitchPhotoByOffset]);

  return (
    <div className="h-full w-full flex flex-col bg-[#0b0f14] text-slate-100 overflow-hidden">
      {/* 隐藏系统相机兜底 / 相册多选选择器 */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => void handleFilesSelected(e.target.files)}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => void handleFilesSelected(e.target.files)}
      />

      {/* 常驻顶部蓝牙状态栏（画板页内联照片名与导出按钮，最大化工作画面） */}
      <TopBleBar
        title={
          view === 'projects'
            ? '家邦量房'
            : view === 'detail'
            ? activeProject?.name || '项目详情'
            : activePhoto?.name || '画板标注'
        }
        subtitle={
          view === 'projects'
            ? ble.connectionState === 'connected'
              ? ble.deviceName || (ble.activeDriver === 'ildm' ? '圆方量尺宝' : 'Bosch GLM')
              : '博世 GLM / 圆方量尺宝'
            : undefined
        }
        photoTitle={view === 'canvas' && activePhoto ? activePhoto.name : undefined}
        checklistSummary={activeChecklistSummary}
        onOpenChecklist={
          view === 'canvas' && activePhoto ? () => setChecklistOpen(true) : undefined
        }
        onSharePhoto={
          view === 'canvas' && activePhoto && activeProject
            ? () => void handleShareSingle(activeProject, activePhoto)
            : undefined
        }
        showBack={view !== 'projects'}
        onBack={handleBack}
        ble={ble}
        heartbeatPulse={heartbeatPulse}
        hasSelectedLine={!readOnly && selectedAnn?.type === 'line' && !selectedAnn.locked}
        showSimButton={settings.showSimButtonInBar}
        readOnly={readOnly}
        onExitReadOnly={handleExitReadOnly}
        onConnect={(acceptAll) => void handleConnect(acceptAll)}
        onReconnect={() => void handleReconnect()}
        onDisconnect={() => boschBle.disconnect()}
        onSimulate={() => handleSimulate()}
        onApplyLastReading={handleApplyLastReading}
        onOpenSettings={() => setSettingsOpen(true)}
        wakeLocked={wakeLocked}
      />

      {/* 主视图 */}
      {view === 'projects' && (
        <ProjectListPage
          projects={projects}
          loading={loadingProjects}
          readOnly={readOnly}
          trashCount={trashCount}
          lastBackupAt={settings.lastBackupAt}
          onEnterReadOnly={handleEnterReadOnly}
          onCreateProject={(n, note) => void handleCreateProject(n, note)}
          onOpenProject={(p) => void handleOpenProject(p)}
          onOpenMatchedPhoto={(p, photoId) => void handleOpenMatchedPhoto(p, photoId)}
          onRenameProject={(id, n, note) => void handleRenameProject(id, n, note)}
          onDeleteProject={(p) => void handleDeleteProject(p)}
          onExportProject={(p) => void handleExportProjectZip(p)}
          onOpenDataSafety={(tab) => {
            if (!readOnly) setDataSafetyModal(tab ?? 'backup');
          }}
        />
      )}

      {view === 'detail' && activeProject && (
        <ProjectDetailPage
          project={activeProject}
          photos={photos}
          readOnly={readOnly}
          spacePresets={settings.customSpacePresets}
          onQuickAddSpacePreset={(w) =>
            handleQuickAddPreset('customSpacePresets', w)
          }
          onCapturePhoto={() => {
            if (!readOnly) setCameraOpen(true);
          }}
          onImportPhotos={() => {
            if (!readOnly) galleryInputRef.current?.click();
          }}
          onOpenPhoto={(photo) => void openPhotoInCanvas(photo)}
          onRenamePhoto={(id, name) => void handleRenamePhoto(id, name)}
          onDeletePhoto={(photo) => void handleDeletePhoto(photo)}
          onExportZip={() => void handleExportProjectZip(activeProject)}
          onShareSingle={(photo) => void handleShareSingle(activeProject, photo)}
          onBackToProjects={handleBack}
        />
      )}

      {view === 'canvas' && activePhoto && activeProject && (
        <div className="flex-1 min-h-0 flex flex-col">
          <MeasureCanvas
            imageBlob={activePhotoBlob}
            imageWidth={activePhoto.width}
            imageHeight={activePhoto.height}
            annotations={annotations}
            selectedId={selectedId}
            tool={tool}
            defaultColor={settings.defaultColor}
            snapAngleDeg={settings.snapAngleDeg}
            enableSnapGuide={settings.enableSnapGuide}
            showMagnifier={settings.showMagnifier}
            hideUnitMm={settings.hideUnitMm}
            clearanceToleranceMm={settings.clearanceToleranceMm}
            autoAdvanceToNextEmpty={settings.autoAdvanceToNextEmpty}
            activeTriSlot={activeTriSlot}
            onActiveTriSlotChange={setActiveTriSlot}
            onToggleTriMode={handleToggleTriMode}
            onEditTriSlot={(line, slot) => {
              setActiveTriSlot(slot);
              setKeypadTriSlot(slot);
              setKeypadTarget(line);
            }}
            voiceEnabled={settings.voiceEnabled}
            onToggleVoice={() => {
              const next = !settings.voiceEnabled;
              handleUpdateSettings({ voiceEnabled: next });
              showToast(next ? '已开启纯数字语音播报' : '已关闭语音播报');
            }}
            recentMinMax={recentMinMax}
            onApplyMinMaxValue={(mm) => {
              if (!selectedId) {
                showToast('请先选中一条未锁定的尺寸线');
                return;
              }
              applyMeasurementToLine(selectedId, mm, 'ble');
              setRecentMinMax(null);
            }}
            onDismissMinMax={() => setRecentMinMax(null)}
            readOnly={readOnly}
            bleConnected={ble.connectionState === 'connected'}
            bleCanReconnect={ble.canReconnect}
            bleBusy={
              ble.connectionState === 'connecting' ||
              ble.connectionState === 'reconnecting' ||
              ble.ildmMeasuring
            }
            laserArmed={ble.activeDriver === 'ildm' ? false : ble.laserArmed}
            twoStepRemoteMeasure={
              ble.activeDriver === 'ildm' ? false : settings.twoStepRemoteMeasure
            }
            deductBodyOnce={ble.deductBodyOnce}
            bodyLengthMm={ble.bodyLengthMm}
            onToggleDeductBodyOnce={handleToggleDeductBodyOnce}
            deductFabPos={settings.deductFabPos}
            onDeductFabPosChange={(pos) => handleUpdateSettings({ deductFabPos: pos })}
            laserFabPos={settings.laserFabPos}
            onLaserFabPosChange={(pos) => handleUpdateSettings({ laserFabPos: pos })}
            onLaserMeasureAction={handleLaserMeasureAction}
            onTurnLaserOff={handleTurnLaserOff}
            onSelect={setSelectedId}
            onToolChange={setTool}
            onAnnotationsChange={applyAnnotations}
            onEditLineValue={(line) => {
              if (line.triClearance) {
                setKeypadTriSlot(activeTriSlot);
              } else {
                setKeypadTriSlot(0);
              }
              setKeypadTarget(line);
            }}
            onEditRectLabel={(rect: RectAnnotation) =>
              setTextModal({
                mode: 'edit-rect-label',
                id: rect.id,
                initialText: rect.label || '',
              })
            }
            onRequestNewText={(pos) =>
              setTextModal({ mode: 'new-text', pos, initialText: '' })
            }
            onEditText={(id) => {
              const target = annotations.find((a) => a.id === id);
              if (target && target.type === 'text') {
                setTextModal({ mode: 'edit-text', id, initialText: target.text });
              }
            }}
            onToggleLock={handleToggleLock}
            onLockedBlocked={handleLockedBlocked}
          />

          {readOnly ? (
            <nav className="safe-bottom shrink-0 z-30 bg-[#0d1219]/95 backdrop-blur border-t border-sky-500/35 px-3 py-2">
              <div className="max-w-2xl mx-auto flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={activePhotoIndex <= 0}
                  onClick={() => handleSwitchPhotoByOffset(-1)}
                  className="h-12 px-3.5 rounded-xl bg-canvas-elevated border border-canvas-border text-slate-100 text-xs font-bold flex items-center gap-1 shrink-0 disabled:opacity-35 active:scale-95"
                >
                  <ChevronLeft className="w-4 h-4" />
                  上一张
                </button>

                <div className="min-w-0 flex-1 text-center px-1">
                  <div className="text-xs font-extrabold text-white truncate">
                    {activePhoto.name}
                  </div>
                  <div className="text-[11px] font-mono text-sky-300/90 mt-0.5">
                    {activePhotoIndex >= 0 ? activePhotoIndex + 1 : 1} / {Math.max(1, photos.length)}
                    <span className="text-slate-400 ml-2">
                      {annotations.length} 处标注
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={activePhotoIndex < 0 || activePhotoIndex >= photos.length - 1}
                  onClick={() => handleSwitchPhotoByOffset(1)}
                  className="h-12 px-3.5 rounded-xl bg-sky-500/20 border border-sky-400/50 text-sky-200 text-xs font-bold flex items-center gap-1 shrink-0 disabled:opacity-35 active:scale-95"
                >
                  下一张
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </nav>
          ) : (
            <BottomToolbar
              tool={tool}
              onToolChange={setTool}
              onAddPhoto={() => cameraInputRef.current?.click()}
              onManualInput={handleManualInputToolbar}
              onUndo={handleUndo}
              onDelete={handleDeleteSelected}
              canUndo={undoStack.length > 0}
              canDelete={Boolean(selectedId)}
              canManualInput={Boolean(selectedAnn)}
              isSelectedLocked={Boolean(selectedAnn?.locked)}
            />
          )}
        </div>
      )}

      {/* 空间防漏检查清单（阅读模式下仍可只读查阅） */}
      {view === 'canvas' && activePhoto && activeChecklist && (
        <ChecklistModal
          open={checklistOpen}
          photoName={activePhoto.name}
          checklist={activeChecklist}
          customTemplates={settings.customChecklistTemplates}
          readOnly={readOnly}
          onChange={handleSaveChecklist}
          onSaveTemplate={handleSaveChecklistTemplate}
          onClose={() => setChecklistOpen(false)}
        />
      )}

      {/* 编辑类弹窗（阅读模式绝不挂载，彻底防止误修改） */}
      {!readOnly && (
        <>
          <CameraCaptureModal
            open={cameraOpen}
            onCaptureFile={handleCameraCaptured}
            onFallbackSystemCamera={() => cameraInputRef.current?.click()}
            onClose={() => setCameraOpen(false)}
          />

          <DataSafetyModal
            open={Boolean(dataSafetyModal)}
            initialTab={dataSafetyModal ?? 'backup'}
            lastBackupAt={settings.lastBackupAt}
            onBackupComplete={(backupAt) => handleUpdateSettings({ lastBackupAt: backupAt })}
            onDataChanged={() => void handleDataChanged()}
            onBusyChange={setDataBusy}
            onShowToast={showToast}
            onClose={() => setDataSafetyModal(null)}
          />

          <KeypadModal
            open={Boolean(keypadTarget)}
            initialValueMm={keypadTarget?.valueMm ?? null}
            initialLabel={keypadTarget?.label || ''}
            initialStepAdjusted={Boolean(keypadTarget?.stepAdjusted)}
            stepMm={settings.keypadStepMm}
            stepPresets={settings.customStepPresets}
            labelPresets={settings.customLineLabelPresets}
            triClearance={keypadTarget?.triClearance}
            initialTriSlot={keypadTriSlot}
            clearanceToleranceMm={settings.clearanceToleranceMm}
            onStepChange={(step) => handleUpdateSettings({ keypadStepMm: step })}
            onQuickAddLabelPreset={(w) =>
              handleQuickAddPreset('customLineLabelPresets', w)
            }
            onRemoveLabelPreset={(w) =>
              handleRemovePreset('customLineLabelPresets', w)
            }
            onConfirm={(valueMm, label, stepAdjusted) => {
              if (keypadTarget) {
                const next = annotations.map((a) =>
                  a.id === keypadTarget.id && a.type === 'line'
                    ? {
                        ...a,
                        valueMm,
                        label: label || undefined,
                        source: 'manual' as const,
                        stepAdjusted: valueMm !== null && stepAdjusted ? true : undefined,
                        updatedAt: Date.now(),
                      }
                    : a
                );
                applyAnnotations(next, true);
              }
              setKeypadTarget(null);
            }}
            onConfirmTri={(tri, minMm, label, stepAdjusted) => {
              if (keypadTarget) {
                const next = annotations.map((a) =>
                  a.id === keypadTarget.id && a.type === 'line'
                    ? {
                        ...a,
                        triClearance: tri,
                        valueMm: minMm,
                        label: label || undefined,
                        source: 'manual' as const,
                        stepAdjusted: minMm !== null && stepAdjusted ? true : undefined,
                        updatedAt: Date.now(),
                      }
                    : a
                );
                applyAnnotations(next, true);
                const stats = getTriClearanceStats(tri, settings.clearanceToleranceMm);
                if (stats?.isOverTolerance) {
                  showToast(
                    `⚠ 三段极差 ${stats.spreadMm}mm ≥ ${stats.toleranceMm}mm！最小净空 ${stats.minMm}`,
                    3600
                  );
                }
              }
              setKeypadTarget(null);
            }}
            onClose={() => setKeypadTarget(null)}
          />

          <TextNoteModal
            open={Boolean(textModal)}
            title={
              textModal?.mode === 'edit-rect-label'
                ? '矩形框标签备注'
                : textModal?.mode === 'edit-text'
                ? '编辑文字备注'
                : '添加文字备注'
            }
            initialText={textModal?.initialText || ''}
            placeholder="如：强电箱 / 下水管 / 梁高300"
            presets={settings.customTextPresets}
            onQuickAddPreset={(w) =>
              handleQuickAddPreset('customTextPresets', w)
            }
            onConfirm={(text) => {
              if (!textModal) return;
              if (textModal.mode === 'new-text' && textModal.pos) {
                if (text) {
                  const newNote: Annotation = {
                    id: createId(),
                    type: 'text',
                    pos: textModal.pos,
                    text,
                    color: settings.defaultColor,
                    updatedAt: Date.now(),
                  };
                  applyAnnotations([...annotations, newNote], true);
                  setSelectedId(newNote.id);
                }
              } else if (textModal.mode === 'edit-text' && textModal.id) {
                if (text) {
                  applyAnnotations(
                    annotations.map((a) =>
                      a.id === textModal.id && a.type === 'text'
                        ? { ...a, text, updatedAt: Date.now() }
                        : a
                    ),
                    true
                  );
                }
              } else if (textModal.mode === 'edit-rect-label' && textModal.id) {
                applyAnnotations(
                  annotations.map((a) =>
                    a.id === textModal.id && a.type === 'rect'
                      ? { ...a, label: text || undefined, updatedAt: Date.now() }
                      : a
                  ),
                  true
                );
              }
              setTextModal(null);
            }}
            onClose={() => setTextModal(null)}
          />

          <SettingsModal
            open={settingsOpen}
            settings={settings}
            ble={ble}
            trashCount={trashCount}
            onUpdateSettings={handleUpdateSettings}
            onConnect={(acceptAll) => void handleConnect(acceptAll)}
            onReconnect={() => void handleReconnect()}
            onDisconnect={() => boschBle.disconnect()}
            onForgetDevice={() => boschBle.forgetRememberedDevice()}
            onSimulate={handleSimulate}
            onSimulateMinMax={handleSimulateMinMax}
            onClearBleLogs={() => boschBle.clearLogs()}
            onOpenDataSafety={() => setDataSafetyModal('backup')}
            onClose={() => {
              // 关闭设置弹窗时自动重新加锁设备校准，防止下次误改
              if (!settings.calibrationLocked) {
                handleUpdateSettings({ calibrationLocked: true });
              }
              setSettingsOpen(false);
            }}
          />
        </>
      )}

      {/* 打包导出进度弹窗 */}
      {exportProgress && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-6">
          <div className="w-full max-w-xs rounded-2xl bg-[#111720] border border-canvas-border p-5 text-center space-y-3 shadow-2xl">
            <Loader2 className="w-8 h-8 text-emerald-400 animate-spin mx-auto" />
            <div className="text-sm font-bold text-white">正在打包量房图</div>
            <div className="text-xs text-slate-300">{exportProgress.label}</div>
            <div className="w-full h-2 rounded-full bg-canvas-bg overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-all duration-200"
                style={{
                  width: `${Math.round(
                    (exportProgress.current / Math.max(1, exportProgress.total)) * 100
                  )}%`,
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* 全局 Toast 轻提示 */}
      {toast && (
        <div className="pointer-events-none fixed left-1/2 -translate-x-1/2 top-16 z-50 max-w-[90vw] px-4 py-2 rounded-full bg-[#1a2432]/95 border border-emerald-500/60 text-xs font-bold text-white shadow-2xl text-center">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
