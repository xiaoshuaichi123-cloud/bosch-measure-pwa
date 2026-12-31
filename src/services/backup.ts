import JSZip from 'jszip';
import { shareOrDownloadFile } from './exporter';
import {
  exportAllDbRecords,
  loadSettings,
  putRestoredRecords,
  recreateThumbnail,
  type PhotoBlobRecord,
  type RestoreSummary,
} from './storage';
import type { Annotation, AppSettings, PhotoItem, Project } from '../types/measure';

const EMERGENCY_DRAFT_KEY = 'bosch-measure-emergency-draft-v1';
const BACKUP_FORMAT = 'bosch-measure-backup';
const BACKUP_VERSION = 1;

export interface EmergencyDraft {
  photoId: string;
  annotations: Annotation[];
  updatedAt: number;
}

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  version: number;
  createdAt: number;
  checksum: string;
  settings: AppSettings;
  projects: Project[];
  photos: PhotoItem[];
}

export interface BackupInspectResult {
  createdAt: number;
  projectCount: number;
  photoCount: number;
  annotationCount: number;
  missingBlobCount: number;
  checksumValid: boolean;
}

export interface BackupProgress {
  current: number;
  total: number;
  label: string;
}

// ==================== 持久化存储保护与配额检测 ====================

export async function ensurePersistentStorage(): Promise<{
  supported: boolean;
  persisted: boolean;
}> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
    return { supported: false, persisted: false };
  }
  try {
    const already = navigator.storage.persisted
      ? await navigator.storage.persisted()
      : false;
    if (already) return { supported: true, persisted: true };
    const granted = await navigator.storage.persist();
    return { supported: true, persisted: granted };
  } catch {
    return { supported: true, persisted: false };
  }
}

export async function getStorageEstimate(): Promise<{
  usageBytes: number | null;
  quotaBytes: number | null;
}> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
    return { usageBytes: null, quotaBytes: null };
  }
  try {
    const est = await navigator.storage.estimate();
    return {
      usageBytes: typeof est.usage === 'number' ? est.usage : null,
      quotaBytes: typeof est.quota === 'number' ? est.quota : null,
    };
  } catch {
    return { usageBytes: null, quotaBytes: null };
  }
}

// ==================== 紧急草稿（防页面崩溃/异常退出） ====================

export function saveEmergencyDraft(
  photoId: string,
  annotations: Annotation[],
  updatedAt: number
): void {
  try {
    const payload: EmergencyDraft = { photoId, annotations, updatedAt };
    localStorage.setItem(EMERGENCY_DRAFT_KEY, JSON.stringify(payload));
  } catch {
    // 忽略配额限制
  }
}

export function loadEmergencyDraft(): EmergencyDraft | null {
  try {
    const raw = localStorage.getItem(EMERGENCY_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<EmergencyDraft>;
    if (
      typeof parsed.photoId === 'string' &&
      Array.isArray(parsed.annotations) &&
      typeof parsed.updatedAt === 'number'
    ) {
      return {
        photoId: parsed.photoId,
        annotations: parsed.annotations,
        updatedAt: parsed.updatedAt,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearEmergencyDraft(photoId?: string): void {
  try {
    if (!photoId) {
      localStorage.removeItem(EMERGENCY_DRAFT_KEY);
      return;
    }
    const existing = loadEmergencyDraft();
    if (existing && existing.photoId === photoId) {
      localStorage.removeItem(EMERGENCY_DRAFT_KEY);
    }
  } catch {
    // 忽略异常
  }
}

// ==================== 校验和计算（兼容非 crypto.subtle 环境） ====================

function computeChecksum(projects: Project[], photos: PhotoItem[]): string {
  const canonical = JSON.stringify({
    p: projects.map((x) => [x.id, x.name, x.createdAt, x.updatedAt, x.deletedAt ?? 0]),
    ph: photos.map((x) => [
      x.id,
      x.projectId,
      x.name,
      x.createdAt,
      x.updatedAt,
      x.deletedAt ?? 0,
      x.annotations.length,
    ]),
  });
  // 稳定 FNV-1a 64-bit 风格双哈希，纯 JS 零环境依赖
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < canonical.length; i++) {
    const c = canonical.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0)
    .toString(16)
    .padStart(8, '0')}`;
}

function formatBackupStamp(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(
    d.getHours()
  )}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// ==================== 全量备份 ZIP 导出 ====================

export async function exportFullBackupZip(
  onProgress?: (progress: BackupProgress) => void
): Promise<{ result: 'shared' | 'downloaded' | 'cancelled'; backupAt: number; filename: string }> {
  onProgress?.({ current: 0, total: 1, label: '正在读取本地全部项目与照片...' });
  const { projects, photos, photoBlobs } = await exportAllDbRecords();
  const blobMap = new Map(photoBlobs.map((b) => [b.id, b.blob]));

  const backupAt = Date.now();
  const settings = loadSettings();
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: backupAt,
    checksum: computeChecksum(projects, photos),
    settings,
    projects,
    photos,
  };

  const zip = new JSZip();
  zip.file('backup-manifest.json', JSON.stringify(manifest, null, 2));

  const blobsFolder = zip.folder('blobs');
  const total = photos.length;
  for (let i = 0; i < total; i++) {
    const photo = photos[i];
    onProgress?.({
      current: i + 1,
      total: Math.max(1, total),
      label: `正在打包原图 ${i + 1}/${total}：${photo.name}`,
    });
    const rawBlob = blobMap.get(photo.id);
    if (rawBlob && blobsFolder) {
      // JPEG 已经压缩，STORE 模式速度更快且不增加手机内存压力
      blobsFolder.file(`${photo.id}.jpg`, rawBlob, { compression: 'STORE' });
    }
  }

  onProgress?.({
    current: Math.max(1, total),
    total: Math.max(1, total),
    label: '正在生成备份压缩包...',
  });

  const zipBlob = await zip.generateAsync({
    type: 'blob',
    compression: 'STORE',
  });

  const filename = `量房全量备份_${formatBackupStamp(backupAt)}.zip`;
  const result = await shareOrDownloadFile(
    zipBlob,
    filename,
    'application/zip',
    '量房标尺 全量备份'
  );
  return { result, backupAt, filename };
}

// ==================== 备份包校验与恢复 ====================

async function parseAndValidateBackup(file: File): Promise<{
  zip: JSZip;
  manifest: BackupManifest;
  missingBlobCount: number;
  checksumValid: boolean;
}> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch {
    throw new Error('文件不是有效的 ZIP 备份包，或文件已损坏');
  }

  const manifestFile = zip.file('backup-manifest.json');
  if (!manifestFile) {
    throw new Error('压缩包内缺少 backup-manifest.json，请确认是本软件生成的全量备份包');
  }

  let manifest: BackupManifest;
  try {
    const text = await manifestFile.async('string');
    manifest = JSON.parse(text) as BackupManifest;
  } catch {
    throw new Error('备份清单解析失败，文件可能已损坏');
  }

  if (manifest.format !== BACKUP_FORMAT) {
    throw new Error('备份格式不匹配，无法恢复');
  }
  if (!Array.isArray(manifest.projects) || !Array.isArray(manifest.photos)) {
    throw new Error('备份数据结构不完整');
  }

  const expectedChecksum = computeChecksum(manifest.projects, manifest.photos);
  const checksumValid =
    !manifest.checksum || manifest.checksum === expectedChecksum;

  let missingBlobCount = 0;
  for (const photo of manifest.photos) {
    if (!zip.file(`blobs/${photo.id}.jpg`)) {
      missingBlobCount += 1;
    }
  }

  return { zip, manifest, missingBlobCount, checksumValid };
}

export async function inspectBackupZip(file: File): Promise<BackupInspectResult> {
  const { manifest, missingBlobCount, checksumValid } =
    await parseAndValidateBackup(file);
  const annotationCount = manifest.photos.reduce(
    (sum, p) => sum + (Array.isArray(p.annotations) ? p.annotations.length : 0),
    0
  );
  return {
    createdAt: manifest.createdAt || Date.now(),
    projectCount: manifest.projects.length,
    photoCount: manifest.photos.length,
    annotationCount,
    missingBlobCount,
    checksumValid,
  };
}

export async function restoreFromBackupZip(
  file: File,
  mode: 'merge' | 'overwrite',
  onProgress?: (progress: BackupProgress) => void
): Promise<RestoreSummary> {
  onProgress?.({ current: 0, total: 1, label: '正在校验备份包完整性...' });
  const { zip, manifest, checksumValid } = await parseAndValidateBackup(file);
  if (!checksumValid) {
    throw new Error('备份包校验和异常，为防止数据损坏已中止恢复');
  }

  const blobMap = new Map<string, PhotoBlobRecord>();
  const total = manifest.photos.length;

  for (let i = 0; i < total; i++) {
    const photo = manifest.photos[i];
    onProgress?.({
      current: i + 1,
      total: Math.max(1, total),
      label: `正在恢复照片 ${i + 1}/${total}：${photo.name}`,
    });
    const entry = zip.file(`blobs/${photo.id}.jpg`);
    if (entry) {
      const ab = await entry.async('arraybuffer');
      const blob = new Blob([ab], { type: 'image/jpeg' });
      let thumbBlob: Blob = blob;
      try {
        thumbBlob = await recreateThumbnail(blob);
      } catch {
        // 缩略图重建失败时回退原图，确保照片不丢失
        thumbBlob = blob;
      }
      blobMap.set(photo.id, { id: photo.id, blob, thumbBlob });
    }
  }

  onProgress?.({
    current: Math.max(1, total),
    total: Math.max(1, total),
    label: '正在写入本地数据库...',
  });

  return putRestoredRecords(manifest.projects, manifest.photos, blobMap, mode);
}
