export interface Point {
  /** 归一化 X 坐标 [0..1] */
  x: number;
  /** 归一化 Y 坐标 [0..1] */
  y: number;
}

export const ANNOTATION_COLORS = [
  { name: '荧光绿', value: '#22c55e' },
  { name: '亮黄', value: '#facc15' },
  { name: '品红', value: '#ec4899' },
  { name: '亮青', value: '#38bdf8' },
  { name: '纯白', value: '#ffffff' },
] as const;

export type AnnotationColor = (typeof ANNOTATION_COLORS)[number]['value'];

export interface TriClearanceData {
  /** 固定 3 段测值：上 / 中 / 下（mm，未测为 null） */
  samples: [number | null, number | null, number | null];
  /** 可选单线超差阈值覆盖 (mm)，缺省回退全局设置 */
  toleranceMm?: number;
}

export type SpaceChecklistCategory =
  | 'bedroom'
  | 'dining'
  | 'living'
  | 'kitchen'
  | 'bathroom'
  | 'balcony';

export interface ChecklistTemplateItem {
  id: string;
  label: string;
  required?: boolean;
  hint?: string;
}

export interface ChecklistItem {
  id: string;
  label: string;
  required?: boolean;
  hint?: string;
  checked: boolean;
  checkedAt?: number;
  custom?: boolean;
}

export interface PhotoChecklist {
  category: SpaceChecklistCategory;
  items: ChecklistItem[];
  updatedAt: number;
}

export interface LineAnnotation {
  id: string;
  type: 'line';
  p1: Point;
  p2: Point;
  valueMm: number | null;
  label?: string;
  color: string;
  source?: 'ble' | 'manual' | 'sim';
  /** 是否在手动输入时应用过减尺/加尺值（检尺值）调整 */
  stepAdjusted?: boolean;
  locked?: boolean;
  triClearance?: TriClearanceData;
  updatedAt: number;
}

export interface RectAnnotation {
  id: string;
  type: 'rect';
  p1: Point;
  p2: Point;
  label?: string;
  color: string;
  locked?: boolean;
  updatedAt: number;
}

export interface TextAnnotation {
  id: string;
  type: 'text';
  pos: Point;
  text: string;
  color: string;
  locked?: boolean;
  updatedAt: number;
}

export type Annotation = LineAnnotation | RectAnnotation | TextAnnotation;

export interface PhotoItem {
  id: string;
  projectId: string;
  name: string;
  width: number;
  height: number;
  annotations: Annotation[];
  checklist?: PhotoChecklist;
  createdAt: number;
  updatedAt: number;
  /** 软删除时间戳（有值表示处于回收站） */
  deletedAt?: number;
}

export interface Project {
  id: string;
  name: string;
  note?: string;
  createdAt: number;
  updatedAt: number;
  /** 软删除时间戳（有值表示处于回收站） */
  deletedAt?: number;
}

export interface PhotoSummaryItem {
  id: string;
  name: string;
  searchText: string;
  createdAt: number;
}

export interface ProjectWithStats extends Project {
  photoCount: number;
  annotationCount: number;
  coverThumbUrl?: string;
  photosSummary: PhotoSummaryItem[];
}

export interface TrashSnapshot {
  projects: Project[];
  photos: Array<PhotoItem & { projectName: string }>;
}

export type BleDeviceDriver = 'bosch' | 'ildm';

export interface AppSettings {
  remoteTriggerHex: string;
  autoSyncHex: string;
  autoAdvanceToNextEmpty: boolean;
  soundEnabled: boolean;
  vibrateEnabled: boolean;
  snapAngleDeg: number;
  /** 是否开启水平/垂直吸附辅助线显示（默认关闭，方便自由标注细节） */
  enableSnapGuide: boolean;
  maxImageDimension: number; // 0 = 原图
  defaultColor: string;
  showMagnifier: boolean;
  /** 隐藏数字后的 mm 单位，改为角标统一注明 */
  hideUnitMm: boolean;
  /** 手动输入弹窗减尺/加尺自定义步长 */
  keypadStepMm: number;
  /** 是否在顶栏显示模拟测试按钮（默认关闭，避免与真实远程测距混淆） */
  showSimButtonInBar: boolean;
  /** 两步远程激光测距：第一下开激光瞄准，第二下测量数值 */
  twoStepRemoteMeasure: boolean;
  /** 远程触发模式：sync-button (C0 56 模拟实体键，有哔声/屏显/含机身基准) | raw-legacy (C0 41/40) */
  remoteMode: 'sync-button' | 'raw-legacy';
  /** 模拟实体测量键 HEX 指令（默认 C0 56 01 00 1E） */
  remoteSyncTriggerHex: string;
  /** 兼容模式 00 04 前基准帧自动补偿机身长度 (mm，GLM 50-27 CG 为 119mm) */
  remoteBodyOffsetMm: number;
  /** 设备校准固定偏移量 (mm，博世 GLM，正负整数，加锁保护) */
  calibrationOffsetMm: number;
  /** 圆方量尺宝（iLDM）校准固定偏移量 (mm，正负整数，加锁保护) */
  ildmCalibrationOffsetMm: number;
  /** 圆方量尺宝（iLDM）遥控测距 HEX 指令（默认 D5 F0 E1 0D） */
  ildmTriggerHex: string;
  /** 设备校准是否已锁定（防止误改） */
  calibrationLocked: boolean;
  /** 开激光 HEX 指令（默认 C0 41 00 96） */
  laserOnHex: string;
  /** 关激光 HEX 指令（默认 C0 42 00 1E） */
  laserOffHex: string;
  /** 可拖动圆形激光按钮在画布上的相对位置 */
  laserFabPos: { xPct: number; yPct: number };
  /** 可拖动「单次扣除机身长度」悬浮按钮在画布上的相对位置 */
  deductFabPos: { xPct: number; yPct: number };
  /** 自定义文字备注 / 点位候选词 */
  customTextPresets: string[];
  /** 自定义空间命名候选词 */
  customSpacePresets: string[];
  /** 自定义尺寸线备注候选词 */
  customLineLabelPresets: string[];
  /** 自定义减尺步长候选值 */
  customStepPresets: number[];
  /** 是否在导出项目 ZIP 时附带电脑端看图数据包（project.json、raw/原图、measurements.csv） */
  includeDesktopPackageInZip: boolean;
  /** 是否开启纯逐位数字中文语音播报（如 2350 -> 二 三 五 零） */
  voiceEnabled: boolean;
  /** 纯数字语音播报语速档位（默认 normal 适中清晰） */
  voiceRate: 'slow' | 'normal' | 'fast';
  /** 三段净空校验默认超差预警阈值 (mm，默认 10mm) */
  clearanceToleranceMm: number;
  /** 收到 C0 55 10 0A Min/Max 连续帧时是否默认取最小值作为主读数 */
  preferMinOnMinMaxFrame: boolean;
  /** 自定义各空间默认防漏检查清单模板 */
  customChecklistTemplates: Partial<Record<SpaceChecklistCategory, ChecklistTemplateItem[]>>;
  /** 上次全量备份时间戳 */
  lastBackupAt?: number;
}

export const SPACE_PRESETS = [
  '客厅电视墙',
  '主卧衣柜',
  '厨房橱柜',
  '阳台柜',
  '卫生间',
  '玄关柜',
  '次卧',
  '餐厅酒柜',
] as const;

export const TEXT_PRESETS = [
  '强电箱',
  '弱电箱',
  '插座',
  '下水管',
  '烟道',
  '梁高',
  '燃气表',
  '空调孔',
] as const;

export const LINE_LABEL_PRESETS = [
  '净宽',
  '净高',
  '扣板厚',
  '吊顶下',
  '窗台高',
  '踢脚线',
  '收口',
  '预留地板',
] as const;

export const DEFAULT_STEP_PRESETS = [5, 10, 15, 18, 20, 50] as const;

export const DEFAULT_LASER_FAB_POS = { xPct: 0.9, yPct: 0.88 };
export const DEFAULT_DEDUCT_FAB_POS = { xPct: 0.16, yPct: 0.88 };

export const DEFAULT_SETTINGS: AppSettings = {
  remoteTriggerHex: 'C0 40 00 EE',
  autoSyncHex: 'C0 55 02 01 00 1A',
  autoAdvanceToNextEmpty: false,
  soundEnabled: true,
  vibrateEnabled: true,
  snapAngleDeg: 0,
  enableSnapGuide: false,
  maxImageDimension: 2560,
  defaultColor: '#22c55e',
  showMagnifier: true,
  hideUnitMm: true,
  keypadStepMm: 10,
  showSimButtonInBar: false,
  twoStepRemoteMeasure: true,
  remoteMode: 'sync-button',
  remoteSyncTriggerHex: 'C0 56 01 00 1E',
  remoteBodyOffsetMm: 119,
  calibrationOffsetMm: 0,
  ildmCalibrationOffsetMm: 0,
  ildmTriggerHex: 'D5 F0 E1 0D',
  calibrationLocked: true,
  laserOnHex: 'C0 41 00 96',
  laserOffHex: 'C0 42 00 1E',
  laserFabPos: { ...DEFAULT_LASER_FAB_POS },
  deductFabPos: { ...DEFAULT_DEDUCT_FAB_POS },
  customTextPresets: [...TEXT_PRESETS],
  customSpacePresets: [...SPACE_PRESETS],
  customLineLabelPresets: [...LINE_LABEL_PRESETS],
  customStepPresets: [...DEFAULT_STEP_PRESETS],
  includeDesktopPackageInZip: true,
  voiceEnabled: true,
  voiceRate: 'normal',
  clearanceToleranceMm: 10,
  preferMinOnMinMaxFrame: true,
  customChecklistTemplates: {},
};

export interface DesktopPhotoEntry {
  index: number;
  id: string;
  name: string;
  width: number;
  height: number;
  createdAt: number;
  updatedAt: number;
  annotatedImage: string;
  rawImage: string;
  annotations: Annotation[];
  checklist?: PhotoChecklist;
}

export interface DesktopProjectManifest {
  schema: 'bosch-measure-project';
  schemaVersion: 1;
  exportedAt: number;
  exportedAtIso: string;
  unit: 'mm';
  displayOptions: {
    hideUnitMm: boolean;
    calibrationOffsetMm: number;
  };
  project: {
    id: string;
    name: string;
    note?: string;
    createdAt: number;
    updatedAt: number;
  };
  summary: {
    photoCount: number;
    totalAnnotations: number;
    lineCount: number;
    measuredLineCount: number;
    rectCount: number;
    textCount: number;
  };
  photos: DesktopPhotoEntry[];
}

export interface BleMeasurementEvent {
  mm: number;
  meters: number;
  rawHex: string;
  protocol: 'C055' | '0004' | 'ILDM' | 'SIM';
  driver?: BleDeviceDriver;
  timestamp: number;
  rawMm?: number;
  bodyOffsetAppliedMm?: number;
  bodyDeductedMm?: number;
  calibrationOffsetMm?: number;
  frameType?: number;
  minMm?: number;
  maxMm?: number;
}

export type BleConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting';

export interface BleLogEntry {
  time: string;
  type: 'TX' | 'RX' | 'SYS' | 'ERR';
  message: string;
  hex?: string;
}

export type ToolMode = 'select' | 'line' | 'rect' | 'text';

export function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
