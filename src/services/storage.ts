import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
  DEFAULT_SETTINGS,
  createId,
  type Annotation,
  type AppSettings,
  type PhotoChecklist,
  type PhotoItem,
  type PhotoSummaryItem,
  type Project,
  type ProjectWithStats,
  type TrashSnapshot,
} from '../types/measure';

export interface PhotoBlobRecord {
  id: string;
  blob: Blob;
  thumbBlob: Blob;
}

interface MeasureDBSchema extends DBSchema {
  projects: {
    key: string;
    value: Project;
  };
  photos: {
    key: string;
    value: PhotoItem;
    indexes: { 'by-project': string };
  };
  photoBlobs: {
    key: string;
    value: PhotoBlobRecord;
  };
}

const DB_NAME = 'bosch-measure-db';
const DB_VERSION = 1;
const SETTINGS_KEY = 'bosch-measure-settings-v1';

let dbPromise: Promise<IDBPDatabase<MeasureDBSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<MeasureDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<MeasureDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('projects')) {
          db.createObjectStore('projects', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('photos')) {
          const photoStore = db.createObjectStore('photos', { keyPath: 'id' });
          photoStore.createIndex('by-project', 'projectId');
        }
        if (!db.objectStoreNames.contains('photoBlobs')) {
          db.createObjectStore('photoBlobs', { keyPath: 'id' });
        }
      },
    });
  }
  return dbPromise;
}

// ==================== 设置持久化 ====================

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      // 若旧版未显式开启过 enableSnapGuide，默认取消水平/垂直辅助线显示
      enableSnapGuide: parsed.enableSnapGuide === true ? true : false,
      snapAngleDeg:
        parsed.enableSnapGuide === true && typeof parsed.snapAngleDeg === 'number' && parsed.snapAngleDeg > 0
          ? parsed.snapAngleDeg
          : 0,
      remoteMode:
        parsed.remoteMode === 'raw-legacy' ? 'raw-legacy' : 'sync-button',
      remoteSyncTriggerHex:
        typeof parsed.remoteSyncTriggerHex === 'string' && parsed.remoteSyncTriggerHex.trim()
          ? parsed.remoteSyncTriggerHex
          : DEFAULT_SETTINGS.remoteSyncTriggerHex,
      remoteBodyOffsetMm:
        typeof parsed.remoteBodyOffsetMm === 'number' && Number.isFinite(parsed.remoteBodyOffsetMm)
          ? Math.round(parsed.remoteBodyOffsetMm)
          : DEFAULT_SETTINGS.remoteBodyOffsetMm,
      calibrationOffsetMm:
        typeof parsed.calibrationOffsetMm === 'number' && Number.isFinite(parsed.calibrationOffsetMm)
          ? Math.round(parsed.calibrationOffsetMm)
          : 0,
      ildmCalibrationOffsetMm:
        typeof parsed.ildmCalibrationOffsetMm === 'number' &&
        Number.isFinite(parsed.ildmCalibrationOffsetMm)
          ? Math.round(parsed.ildmCalibrationOffsetMm)
          : 0,
      ildmTriggerHex:
        typeof parsed.ildmTriggerHex === 'string' && parsed.ildmTriggerHex.trim()
          ? parsed.ildmTriggerHex
          : DEFAULT_SETTINGS.ildmTriggerHex,
      // 每次启动默认处于加锁状态，防止误改校准值
      calibrationLocked: true,
      laserFabPos:
        parsed.laserFabPos &&
        typeof parsed.laserFabPos.xPct === 'number' &&
        typeof parsed.laserFabPos.yPct === 'number'
          ? parsed.laserFabPos
          : { ...DEFAULT_SETTINGS.laserFabPos },
      deductFabPos:
        parsed.deductFabPos &&
        typeof parsed.deductFabPos.xPct === 'number' &&
        typeof parsed.deductFabPos.yPct === 'number'
          ? parsed.deductFabPos
          : { ...DEFAULT_SETTINGS.deductFabPos },
      customTextPresets: Array.isArray(parsed.customTextPresets)
        ? parsed.customTextPresets
        : [...DEFAULT_SETTINGS.customTextPresets],
      customSpacePresets: Array.isArray(parsed.customSpacePresets)
        ? parsed.customSpacePresets
        : [...DEFAULT_SETTINGS.customSpacePresets],
      customLineLabelPresets: Array.isArray(parsed.customLineLabelPresets)
        ? parsed.customLineLabelPresets
        : [...DEFAULT_SETTINGS.customLineLabelPresets],
      customStepPresets: Array.isArray(parsed.customStepPresets)
        ? parsed.customStepPresets
        : [...DEFAULT_SETTINGS.customStepPresets],
      includeDesktopPackageInZip:
        parsed.includeDesktopPackageInZip === false ? false : true,
      voiceEnabled:
        parsed.voiceEnabled === false ? false : true,
      voiceRate:
        parsed.voiceRate === 'slow' || parsed.voiceRate === 'fast'
          ? parsed.voiceRate
          : 'normal',
      clearanceToleranceMm:
        typeof parsed.clearanceToleranceMm === 'number' &&
        Number.isFinite(parsed.clearanceToleranceMm) &&
        parsed.clearanceToleranceMm >= 1 &&
        parsed.clearanceToleranceMm <= 200
          ? Math.round(parsed.clearanceToleranceMm)
          : DEFAULT_SETTINGS.clearanceToleranceMm,
      preferMinOnMinMaxFrame:
        parsed.preferMinOnMinMaxFrame === false ? false : true,
      customChecklistTemplates:
        parsed.customChecklistTemplates &&
        typeof parsed.customChecklistTemplates === 'object' &&
        !Array.isArray(parsed.customChecklistTemplates)
          ? parsed.customChecklistTemplates
          : {},
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // 忽略配额异常
  }
}

// ==================== 图片压缩与缩略图管线 ====================

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Canvas 图片编码失败'));
      },
      'image/jpeg',
      quality
    );
  });
}

async function decodeImageSource(file: File | Blob): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: 'from-image',
      });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // 某些旧内核不支持 imageOrientation 选项，降级处理
    }
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        cleanup: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('无法解码所选图片'));
    };
    img.src = url;
  });
}

/** 从原图 Blob 重建缩略图（恢复备份包时复用） */
export async function recreateThumbnail(blob: Blob): Promise<Blob> {
  const decoded = await decodeImageSource(blob);
  try {
    const longest = Math.max(decoded.width, decoded.height);
    const thumbMax = 480;
    const scale = longest > thumbMax ? thumbMax / longest : 1;
    const thumbW = Math.max(1, Math.round(decoded.width * scale));
    const thumbH = Math.max(1, Math.round(decoded.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = thumbW;
    canvas.height = thumbH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建缩略图上下文');
    ctx.drawImage(decoded.source, 0, 0, thumbW, thumbH);
    const thumbBlob = await canvasToBlob(canvas, 0.75);
    canvas.width = 0;
    canvas.height = 0;
    return thumbBlob;
  } finally {
    decoded.cleanup();
  }
}

export async function processImageFile(
  file: File,
  maxDimension: number
): Promise<{ blob: Blob; thumbBlob: Blob; width: number; height: number }> {
  const decoded = await decodeImageSource(file);
  try {
    const srcW = decoded.width;
    const srcH = decoded.height;
    const longest = Math.max(srcW, srcH);

    let targetW = srcW;
    let targetH = srcH;
    let mainBlob: Blob;

    if (maxDimension > 0 && longest > maxDimension) {
      const scale = maxDimension / longest;
      targetW = Math.round(srcW * scale);
      targetH = Math.round(srcH * scale);
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('无法创建 2D 上下文');
      ctx.drawImage(decoded.source, 0, 0, targetW, targetH);
      mainBlob = await canvasToBlob(canvas, 0.9);
      canvas.width = 0;
      canvas.height = 0;
    } else if (
      file.type === 'image/jpeg' ||
      file.type === 'image/png' ||
      file.type === 'image/webp'
    ) {
      mainBlob = file;
    } else {
      const canvas = document.createElement('canvas');
      canvas.width = srcW;
      canvas.height = srcH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('无法创建 2D 上下文');
      ctx.drawImage(decoded.source, 0, 0, srcW, srcH);
      mainBlob = await canvasToBlob(canvas, 0.92);
      canvas.width = 0;
      canvas.height = 0;
    }

    const thumbMax = 480;
    const thumbScale = longest > thumbMax ? thumbMax / longest : 1;
    const thumbW = Math.max(1, Math.round(srcW * thumbScale));
    const thumbH = Math.max(1, Math.round(srcH * thumbScale));
    const tCanvas = document.createElement('canvas');
    tCanvas.width = thumbW;
    tCanvas.height = thumbH;
    const tCtx = tCanvas.getContext('2d');
    if (!tCtx) throw new Error('无法创建缩略图上下文');
    tCtx.drawImage(decoded.source, 0, 0, thumbW, thumbH);
    const thumbBlob = await canvasToBlob(tCanvas, 0.75);
    tCanvas.width = 0;
    tCanvas.height = 0;

    return { blob: mainBlob, thumbBlob, width: targetW, height: targetH };
  } finally {
    decoded.cleanup();
  }
}

function buildPhotoSearchText(photo: PhotoItem): string {
  const parts: string[] = [photo.name];
  for (const ann of photo.annotations) {
    if (ann.type === 'line') {
      if (ann.label) parts.push(ann.label);
      if (ann.valueMm !== null) parts.push(String(ann.valueMm));
    } else if (ann.type === 'rect') {
      if (ann.label) parts.push(ann.label);
    } else if (ann.type === 'text') {
      if (ann.text) parts.push(ann.text);
    }
  }
  return parts.join(' ').toLowerCase();
}

// ==================== 项目 CRUD（默认按创建时间倒序） ====================

export async function listProjectsWithStats(): Promise<ProjectWithStats[]> {
  const db = await getDb();
  const allProjects = await db.getAll('projects');
  const projects = allProjects
    .filter((p) => !p.deletedAt)
    .sort((a, b) => b.createdAt - a.createdAt);

  const results: ProjectWithStats[] = [];
  for (const project of projects) {
    const rawPhotos = await db.getAllFromIndex('photos', 'by-project', project.id);
    const photos = rawPhotos
      .filter((p) => !p.deletedAt)
      .sort((a, b) => b.createdAt - a.createdAt);

    const annotationCount = photos.reduce((sum, p) => sum + p.annotations.length, 0);
    let coverThumbUrl: string | undefined;
    if (photos.length > 0) {
      const rec = await db.get('photoBlobs', photos[0].id);
      if (rec?.thumbBlob) {
        coverThumbUrl = URL.createObjectURL(rec.thumbBlob);
      }
    }

    const photosSummary: PhotoSummaryItem[] = photos.map((p) => ({
      id: p.id,
      name: p.name,
      searchText: buildPhotoSearchText(p),
      createdAt: p.createdAt,
    }));

    results.push({
      ...project,
      photoCount: photos.length,
      annotationCount,
      coverThumbUrl,
      photosSummary,
    });
  }
  return results;
}

export async function createProject(name: string, note = ''): Promise<Project> {
  const db = await getDb();
  const now = Date.now();
  const project: Project = {
    id: createId(),
    name: name.trim(),
    note: note.trim() || undefined,
    createdAt: now,
    updatedAt: now,
  };
  await db.put('projects', project);
  return project;
}

export async function renameProject(
  projectId: string,
  name: string,
  note?: string
): Promise<void> {
  const db = await getDb();
  const existing = await db.get('projects', projectId);
  if (!existing) return;
  existing.name = name.trim();
  if (note !== undefined) {
    existing.note = note.trim() || undefined;
  }
  existing.updatedAt = Date.now();
  await db.put('projects', existing);
}

// ==================== 照片与标注 CRUD（默认按创建时间倒序） ====================

export async function listPhotos(projectId: string): Promise<PhotoItem[]> {
  const db = await getDb();
  const photos = await db.getAllFromIndex('photos', 'by-project', projectId);
  return photos
    .filter((p) => !p.deletedAt)
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function getPhoto(photoId: string): Promise<PhotoItem | undefined> {
  const db = await getDb();
  return db.get('photos', photoId);
}

export async function getPhotoBlob(photoId: string): Promise<Blob | undefined> {
  const db = await getDb();
  const rec = await db.get('photoBlobs', photoId);
  return rec?.blob;
}

export async function getPhotoThumbBlob(photoId: string): Promise<Blob | undefined> {
  const db = await getDb();
  const rec = await db.get('photoBlobs', photoId);
  return rec?.thumbBlob ?? rec?.blob;
}

export async function addPhoto(
  projectId: string,
  file: File,
  maxDimension: number,
  defaultName?: string
): Promise<PhotoItem> {
  const processed = await processImageFile(file, maxDimension);
  const db = await getDb();
  const existing = await db.getAllFromIndex('photos', 'by-project', projectId);
  const activeCount = existing.filter((p) => !p.deletedAt).length;
  const now = Date.now();
  const id = createId();

  const photo: PhotoItem = {
    id,
    projectId,
    name: defaultName?.trim() || `照片${String(activeCount + 1).padStart(2, '0')}`,
    width: processed.width,
    height: processed.height,
    annotations: [],
    createdAt: now,
    updatedAt: now,
  };

  const tx = db.transaction(['projects', 'photos', 'photoBlobs'], 'readwrite');
  await tx.objectStore('photos').put(photo);
  await tx.objectStore('photoBlobs').put({
    id,
    blob: processed.blob,
    thumbBlob: processed.thumbBlob,
  });
  const project = await tx.objectStore('projects').get(projectId);
  if (project) {
    project.updatedAt = now;
    await tx.objectStore('projects').put(project);
  }
  await tx.done;

  return photo;
}

export async function renamePhoto(photoId: string, name: string): Promise<void> {
  const db = await getDb();
  const photo = await db.get('photos', photoId);
  if (!photo) return;
  photo.name = name.trim();
  photo.updatedAt = Date.now();
  await db.put('photos', photo);
}

export async function savePhotoAnnotations(
  photoId: string,
  annotations: Annotation[],
  explicitUpdatedAt?: number
): Promise<void> {
  const db = await getDb();
  const photo = await db.get('photos', photoId);
  if (!photo) return;
  const now = explicitUpdatedAt ?? Date.now();
  photo.annotations = annotations;
  photo.updatedAt = now;
  const tx = db.transaction(['photos', 'projects'], 'readwrite');
  await tx.objectStore('photos').put(photo);
  const project = await tx.objectStore('projects').get(photo.projectId);
  if (project) {
    project.updatedAt = now;
    await tx.objectStore('projects').put(project);
  }
  await tx.done;
}

export async function savePhotoChecklist(
  photoId: string,
  checklist: PhotoChecklist
): Promise<void> {
  const db = await getDb();
  const photo = await db.get('photos', photoId);
  if (!photo) return;
  const now = checklist.updatedAt || Date.now();
  photo.checklist = { ...checklist, updatedAt: now };
  photo.updatedAt = now;
  const tx = db.transaction(['photos', 'projects'], 'readwrite');
  await tx.objectStore('photos').put(photo);
  const project = await tx.objectStore('projects').get(photo.projectId);
  if (project) {
    project.updatedAt = now;
    await tx.objectStore('projects').put(project);
  }
  await tx.done;
}

// ==================== 软删除与回收站（防误删可找回） ====================

export async function softDeleteProject(projectId: string): Promise<void> {
  const db = await getDb();
  const now = Date.now();
  const project = await db.get('projects', projectId);
  if (!project) return;
  project.deletedAt = now;
  project.updatedAt = now;
  await db.put('projects', project);
}

export async function softDeletePhoto(photoId: string): Promise<void> {
  const db = await getDb();
  const now = Date.now();
  const photo = await db.get('photos', photoId);
  if (!photo) return;
  photo.deletedAt = now;
  photo.updatedAt = now;
  const tx = db.transaction(['photos', 'projects'], 'readwrite');
  await tx.objectStore('photos').put(photo);
  const project = await tx.objectStore('projects').get(photo.projectId);
  if (project) {
    project.updatedAt = now;
    await tx.objectStore('projects').put(project);
  }
  await tx.done;
}

export async function listTrash(): Promise<TrashSnapshot> {
  const db = await getDb();
  const allProjects = await db.getAll('projects');
  const allPhotos = await db.getAll('photos');
  const projectMap = new Map<string, Project>();
  allProjects.forEach((p) => projectMap.set(p.id, p));

  const deletedProjects = allProjects
    .filter((p) => Boolean(p.deletedAt))
    .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));

  const deletedPhotos = allPhotos
    .filter((p) => Boolean(p.deletedAt))
    .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0))
    .map((p) => ({
      ...p,
      projectName: projectMap.get(p.projectId)?.name || '未知小区',
    }));

  return { projects: deletedProjects, photos: deletedPhotos };
}

export async function restoreProject(projectId: string): Promise<void> {
  const db = await getDb();
  const project = await db.get('projects', projectId);
  if (!project) return;
  delete project.deletedAt;
  project.updatedAt = Date.now();
  await db.put('projects', project);
}

export async function restorePhoto(photoId: string): Promise<void> {
  const db = await getDb();
  const photo = await db.get('photos', photoId);
  if (!photo) return;
  const now = Date.now();
  delete photo.deletedAt;
  photo.updatedAt = now;

  const tx = db.transaction(['photos', 'projects'], 'readwrite');
  await tx.objectStore('photos').put(photo);
  const project = await tx.objectStore('projects').get(photo.projectId);
  if (project && project.deletedAt) {
    // 若所属项目仍在回收站，自动同步恢复以保证关联完整
    delete project.deletedAt;
    project.updatedAt = now;
    await tx.objectStore('projects').put(project);
  }
  await tx.done;
}

export async function permanentlyDeleteProject(projectId: string): Promise<void> {
  const db = await getDb();
  const photos = await db.getAllFromIndex('photos', 'by-project', projectId);
  const tx = db.transaction(['projects', 'photos', 'photoBlobs'], 'readwrite');
  for (const p of photos) {
    await tx.objectStore('photos').delete(p.id);
    await tx.objectStore('photoBlobs').delete(p.id);
  }
  await tx.objectStore('projects').delete(projectId);
  await tx.done;
}

export async function permanentlyDeletePhoto(photoId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['photos', 'photoBlobs'], 'readwrite');
  await tx.objectStore('photos').delete(photoId);
  await tx.objectStore('photoBlobs').delete(photoId);
  await tx.done;
}

export async function emptyTrash(): Promise<void> {
  const db = await getDb();
  const allProjects = await db.getAll('projects');
  const allPhotos = await db.getAll('photos');
  const deletedProjectIds = new Set(
    allProjects.filter((p) => Boolean(p.deletedAt)).map((p) => p.id)
  );

  const tx = db.transaction(['projects', 'photos', 'photoBlobs'], 'readwrite');
  for (const projId of deletedProjectIds) {
    await tx.objectStore('projects').delete(projId);
  }
  for (const photo of allPhotos) {
    if (photo.deletedAt || deletedProjectIds.has(photo.projectId)) {
      await tx.objectStore('photos').delete(photo.id);
      await tx.objectStore('photoBlobs').delete(photo.id);
    }
  }
  await tx.done;
}

export async function getDbStats(): Promise<{
  activeProjects: number;
  activePhotos: number;
  trashCount: number;
}> {
  const db = await getDb();
  const projects = await db.getAll('projects');
  const photos = await db.getAll('photos');
  const activeProjects = projects.filter((p) => !p.deletedAt).length;
  const activePhotos = photos.filter((p) => !p.deletedAt).length;
  const trashCount =
    projects.filter((p) => Boolean(p.deletedAt)).length +
    photos.filter((p) => Boolean(p.deletedAt)).length;
  return { activeProjects, activePhotos, trashCount };
}

// ==================== 全量备份与恢复底层读写 ====================

export async function exportAllDbRecords(): Promise<{
  projects: Project[];
  photos: PhotoItem[];
  photoBlobs: PhotoBlobRecord[];
}> {
  const db = await getDb();
  const [projects, photos, photoBlobs] = await Promise.all([
    db.getAll('projects'),
    db.getAll('photos'),
    db.getAll('photoBlobs'),
  ]);
  return { projects, photos, photoBlobs };
}

export interface RestoreSummary {
  addedProjects: number;
  addedPhotos: number;
  renamedConflicts: number;
}

export async function putRestoredRecords(
  incomingProjects: Project[],
  incomingPhotos: PhotoItem[],
  blobMap: Map<string, PhotoBlobRecord>,
  mode: 'merge' | 'overwrite'
): Promise<RestoreSummary> {
  const db = await getDb();

  if (mode === 'overwrite') {
    const tx = db.transaction(['projects', 'photos', 'photoBlobs'], 'readwrite');
    await tx.objectStore('projects').clear();
    await tx.objectStore('photos').clear();
    await tx.objectStore('photoBlobs').clear();

    for (const proj of incomingProjects) {
      await tx.objectStore('projects').put(proj);
    }
    for (const photo of incomingPhotos) {
      await tx.objectStore('photos').put(photo);
      const blobRec = blobMap.get(photo.id);
      if (blobRec) {
        await tx.objectStore('photoBlobs').put(blobRec);
      }
    }
    await tx.done;
    return {
      addedProjects: incomingProjects.length,
      addedPhotos: incomingPhotos.length,
      renamedConflicts: 0,
    };
  }

  // 智能合并模式：绝不覆盖现有本地记录
  const existingProjects = await db.getAll('projects');
  const existingPhotos = await db.getAll('photos');
  const existingProjMap = new Map(existingProjects.map((p) => [p.id, p]));
  const existingPhotoMap = new Map(existingPhotos.map((p) => [p.id, p]));

  const projIdRemap = new Map<string, string>();
  const projectsToPut: Project[] = [];
  const photosToPut: PhotoItem[] = [];
  const blobsToPut: PhotoBlobRecord[] = [];
  let renamedConflicts = 0;

  for (const proj of incomingProjects) {
    const exist = existingProjMap.get(proj.id);
    if (!exist) {
      projIdRemap.set(proj.id, proj.id);
      projectsToPut.push(proj);
    } else if (
      exist.updatedAt === proj.updatedAt &&
      exist.name === proj.name &&
      exist.deletedAt === proj.deletedAt
    ) {
      // 完全一致，复用原 ID，不重复创建
      projIdRemap.set(proj.id, proj.id);
    } else {
      // ID 冲突且内容不同：分配新 ID，保留两份绝不覆盖
      const newId = createId();
      projIdRemap.set(proj.id, newId);
      renamedConflicts += 1;
      projectsToPut.push({
        ...proj,
        id: newId,
        name: `${proj.name} (备份恢复)`,
      });
    }
  }

  for (const photo of incomingPhotos) {
    const mappedProjectId = projIdRemap.get(photo.projectId) ?? photo.projectId;
    const exist = existingPhotoMap.get(photo.id);
    const blobRec = blobMap.get(photo.id);

    if (!exist) {
      photosToPut.push({ ...photo, projectId: mappedProjectId });
      if (blobRec) blobsToPut.push(blobRec);
    } else if (
      exist.updatedAt === photo.updatedAt &&
      exist.annotations.length === photo.annotations.length &&
      exist.projectId === mappedProjectId &&
      exist.deletedAt === photo.deletedAt
    ) {
      // 已存在相同版本，跳过避免重复
      continue;
    } else {
      // 冲突：分配新 ID 并复制 Blob，绝不覆盖本地标注
      const newPhotoId = createId();
      renamedConflicts += 1;
      photosToPut.push({
        ...photo,
        id: newPhotoId,
        projectId: mappedProjectId,
        name: `${photo.name} (备份)`,
      });
      if (blobRec) {
        blobsToPut.push({
          id: newPhotoId,
          blob: blobRec.blob,
          thumbBlob: blobRec.thumbBlob,
        });
      }
    }
  }

  const tx = db.transaction(['projects', 'photos', 'photoBlobs'], 'readwrite');
  for (const p of projectsToPut) {
    await tx.objectStore('projects').put(p);
  }
  for (const ph of photosToPut) {
    await tx.objectStore('photos').put(ph);
  }
  for (const b of blobsToPut) {
    await tx.objectStore('photoBlobs').put(b);
  }
  await tx.done;

  return {
    addedProjects: projectsToPut.length,
    addedPhotos: photosToPut.length,
    renamedConflicts,
  };
}
