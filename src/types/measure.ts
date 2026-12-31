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

export interface LineAnnotation {
  id: string;
  type: 'line';
  p1: Point;
  p2: Point;
  valueMm: number | null;
  label?: string;
  color: string;
  source?: 'ble' | 'manual' | 'sim';
  locked?: boolean;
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

export interface AppSettings {
  remoteTriggerHex: string;
  autoSyncHex: string;
  autoAdvanceToNextEmpty: boolean;
  soundEnabled: boolean;
  vibrateEnabled: boolean;
  snapAngleDeg: number;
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
  /** 开激光 HEX 指令（默认 C0 41 00 96） */
  laserOnHex: string;
  /** 关激光 HEX 指令（默认 C0 42 00 1E） */
  laserOffHex: string;
  /** 上次全量备份时间戳 */
  lastBackupAt?: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  remoteTriggerHex: 'C0 40 00 EE',
  autoSyncHex: 'C0 55 02 01 00 1A',
  autoAdvanceToNextEmpty: false,
  soundEnabled: true,
  vibrateEnabled: true,
  snapAngleDeg: 8,
  maxImageDimension: 2560,
  defaultColor: '#22c55e',
  showMagnifier: true,
  hideUnitMm: true,
  keypadStepMm: 10,
  showSimButtonInBar: false,
  twoStepRemoteMeasure: true,
  laserOnHex: 'C0 41 00 96',
  laserOffHex: 'C0 42 00 1E',
};

export interface BleMeasurementEvent {
  mm: number;
  meters: number;
  rawHex: string;
  protocol: 'C055' | '0004' | 'SIM';
  timestamp: number;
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

export function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
