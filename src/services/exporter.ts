import JSZip from 'jszip';
import {
  DEFAULT_CLEARANCE_TOLERANCE_MM,
  getTriClearanceStats,
} from '../utils/clearance';
import { drawAnnotations } from './renderer';
import { getPhotoBlob, listPhotos } from './storage';
import type {
  DesktopPhotoEntry,
  DesktopProjectManifest,
  PhotoItem,
  Project,
} from '../types/measure';

/** 清理文件名与目录中的非法字符 */
export function sanitizeFileName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || '未命名';
}

function loadBitmapOrImage(blob: Blob): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(blob, { imageOrientation: 'from-image' })
      .then((bitmap) => ({
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      }))
      .catch(() => fallbackLoadImage(blob));
  }
  return fallbackLoadImage(blob);
}

function fallbackLoadImage(blob: Blob): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () =>
      resolve({
        source: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        cleanup: () => URL.revokeObjectURL(url),
      });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('导出时图片解码失败'));
    };
    img.src = url;
  });
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('导出 JPG 编码失败'));
      },
      'image/jpeg',
      quality
    );
  });
}

/** 将单张照片与矢量标注无损合成高清 JPG */
export async function renderAnnotatedPhoto(
  photo: PhotoItem,
  hideUnitMm = true,
  clearanceToleranceMm = DEFAULT_CLEARANCE_TOLERANCE_MM
): Promise<Blob> {
  const rawBlob = await getPhotoBlob(photo.id);
  if (!rawBlob) {
    throw new Error(`找不到照片原图：${photo.name}`);
  }
  const decoded = await loadBitmapOrImage(rawBlob);
  const canvas = document.createElement('canvas');
  canvas.width = decoded.width;
  canvas.height = decoded.height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建离屏画布上下文');
    ctx.drawImage(decoded.source, 0, 0, decoded.width, decoded.height);
    drawAnnotations(ctx, decoded.width, decoded.height, photo.annotations, {
      mode: 'export',
      hideUnitMm,
      clearanceToleranceMm,
    });
    return await canvasToJpegBlob(canvas, 0.92);
  } finally {
    decoded.cleanup();
    canvas.width = 0;
    canvas.height = 0;
  }
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 3000);
}

/** 优先使用 Web Share API 唤起系统分享面板（直发微信），否则自动降级下载 */
export async function shareOrDownloadFile(
  blob: Blob,
  filename: string,
  mimeType: string,
  title: string
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([blob], filename, { type: mimeType });

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] }))
  ) {
    try {
      await navigator.share({
        title,
        files: [file],
      });
      return 'shared';
    } catch (err) {
      const error = err as Error;
      if (error.name === 'AbortError') {
        return 'cancelled';
      }
      // 其他分享失败则降级为浏览器下载
    }
  }

  triggerDownload(blob, filename);
  return 'downloaded';
}

export interface ExportProgress {
  current: number;
  total: number;
  stage: 'rendering' | 'zipping' | 'sharing';
  label: string;
}

export interface ExportZipOptions {
  hideUnitMm?: boolean;
  includeDesktopPackage?: boolean;
  calibrationOffsetMm?: number;
  clearanceToleranceMm?: number;
}

function csvCell(value: string | number | boolean | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatIsoLocal(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(
    d.getHours()
  )}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function buildMeasurementsCsv(
  entries: DesktopPhotoEntry[],
  clearanceToleranceMm = DEFAULT_CLEARANCE_TOLERANCE_MM
): string {
  const header = [
    '序号',
    '空间名称',
    '类型',
    '数值(mm)',
    '备注或文字',
    '颜色',
    '数据来源',
    '是否锁定',
    '照片创建时间',
    '标注更新时间',
    '成品图文件',
    '原图文件',
  ].join(',');

  const typeLabelMap = {
    line: '尺寸线',
    rect: '矩形框',
    text: '文字备注',
  } as const;

  const sourceLabelMap = {
    ble: '蓝牙测距',
    manual: '手动输入',
    sim: '模拟数据',
  } as const;

  const rows: string[] = [header];
  for (const photo of entries) {
    const seq = String(photo.index).padStart(2, '0');
    const photoCreated = formatIsoLocal(photo.createdAt);

    if (photo.annotations.length === 0) {
      rows.push(
        [
          csvCell(seq),
          csvCell(photo.name),
          csvCell('无标注'),
          csvCell(''),
          csvCell(''),
          csvCell(''),
          csvCell(''),
          csvCell(''),
          csvCell(photoCreated),
          csvCell(formatIsoLocal(photo.updatedAt)),
          csvCell(photo.annotatedImage),
          csvCell(photo.rawImage),
        ].join(',')
      );
      continue;
    }

    for (const ann of photo.annotations) {
      const valueMm = ann.type === 'line' && ann.valueMm !== null ? ann.valueMm : '';
      let textOrLabel = ann.type === 'text' ? ann.text : ann.label || '';
      if (ann.type === 'line' && ann.triClearance) {
        const tri = getTriClearanceStats(ann.triClearance, clearanceToleranceMm);
        if (tri && tri.filledCount >= 1) {
          const triSummary = `[三段:${tri.samplesText}${
            tri.minMm !== null ? ` 最小:${tri.minMm}` : ''
          }${tri.spreadMm !== null ? ` 差:${tri.spreadMm}mm` : ''}${
            tri.isOverTolerance ? ' 超差' : ''
          }]`;
          textOrLabel = textOrLabel ? `${textOrLabel} ${triSummary}` : triSummary;
        }
      }
      const src =
        ann.type === 'line' && ann.source ? sourceLabelMap[ann.source] : '';
      rows.push(
        [
          csvCell(seq),
          csvCell(photo.name),
          csvCell(typeLabelMap[ann.type]),
          csvCell(valueMm),
          csvCell(textOrLabel),
          csvCell(ann.color),
          csvCell(src),
          csvCell(ann.locked ? '是' : '否'),
          csvCell(photoCreated),
          csvCell(formatIsoLocal(ann.updatedAt)),
          csvCell(photo.annotatedImage),
          csvCell(photo.rawImage),
        ].join(',')
      );
    }
  }

  // 加 UTF-8 BOM 保证 Excel / WPS 双击直接正常显示中文
  return '\uFEFF' + rows.join('\r\n');
}

/**
 * 一键打包导出整个小区项目为“一包两用”ZIP：
 * - {小区项目名}/01_空间名.jpg         （已合成标注成品图）
 * - {小区项目名}/project.json          （供电脑端看图软件读取的矢量数据清单）
 * - {小区项目名}/measurements.csv      （Excel / WPS 可直接打开的尺寸明细表）
 * - {小区项目名}/raw/01_空间名.jpg     （无标注纯净原图，供电脑端叠加矢量渲染）
 */
export async function exportProjectAsZip(
  project: Project,
  onProgress?: (progress: ExportProgress) => void,
  optionsOrHideUnit: boolean | ExportZipOptions = true
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const opts: ExportZipOptions =
    typeof optionsOrHideUnit === 'boolean'
      ? { hideUnitMm: optionsOrHideUnit, includeDesktopPackage: true }
      : optionsOrHideUnit;
  const hideUnitMm = opts.hideUnitMm ?? true;
  const includeDesktopPackage = opts.includeDesktopPackage ?? true;
  const calibrationOffsetMm = opts.calibrationOffsetMm ?? 0;
  const clearanceToleranceMm = opts.clearanceToleranceMm ?? DEFAULT_CLEARANCE_TOLERANCE_MM;

  const photos = await listPhotos(project.id);
  if (photos.length === 0) {
    throw new Error('当前项目还没有照片，无法导出');
  }

  const folderName = sanitizeFileName(project.name);
  const zip = new JSZip();
  const folder = zip.folder(folderName);
  if (!folder) {
    throw new Error('无法创建 ZIP 目录');
  }
  const rawFolder = includeDesktopPackage ? folder.folder('raw') : null;

  const desktopPhotos: DesktopPhotoEntry[] = [];
  let lineCount = 0;
  let measuredLineCount = 0;
  let rectCount = 0;
  let textCount = 0;

  for (let i = 0; i < photos.length; i++) {
    const photo = photos[i];
    const seq = String(i + 1).padStart(2, '0');
    const photoFileName = `${seq}_${sanitizeFileName(photo.name)}.jpg`;
    const rawRelPath = `raw/${photoFileName}`;

    onProgress?.({
      current: i + 1,
      total: photos.length,
      stage: 'rendering',
      label: includeDesktopPackage
        ? `正在合成成品图并打包原图 ${i + 1}/${photos.length}：${photo.name}`
        : `正在合成第 ${i + 1}/${photos.length} 张：${photo.name}`,
    });

    const jpgBlob = await renderAnnotatedPhoto(photo, hideUnitMm, clearanceToleranceMm);
    folder.file(photoFileName, jpgBlob);

    if (includeDesktopPackage && rawFolder) {
      const rawBlob = await getPhotoBlob(photo.id);
      if (rawBlob) {
        // STORE 模式免重复压缩 JPEG，速度更快且零画质损失
        rawFolder.file(photoFileName, rawBlob, { compression: 'STORE' });
      }
      for (const ann of photo.annotations) {
        if (ann.type === 'line') {
          lineCount += 1;
          if (ann.valueMm !== null) measuredLineCount += 1;
        } else if (ann.type === 'rect') {
          rectCount += 1;
        } else {
          textCount += 1;
        }
      }
      desktopPhotos.push({
        index: i + 1,
        id: photo.id,
        name: photo.name,
        width: photo.width,
        height: photo.height,
        createdAt: photo.createdAt,
        updatedAt: photo.updatedAt,
        annotatedImage: photoFileName,
        rawImage: rawRelPath,
        annotations: photo.annotations,
        ...(photo.checklist ? { checklist: photo.checklist } : {}),
      });
    }
  }

  if (includeDesktopPackage) {
    const exportedAt = Date.now();
    const manifest: DesktopProjectManifest = {
      schema: 'bosch-measure-project',
      schemaVersion: 1,
      exportedAt,
      exportedAtIso: new Date(exportedAt).toISOString(),
      unit: 'mm',
      displayOptions: {
        hideUnitMm,
        calibrationOffsetMm,
      },
      project: {
        id: project.id,
        name: project.name,
        note: project.note,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
      },
      summary: {
        photoCount: photos.length,
        totalAnnotations: lineCount + rectCount + textCount,
        lineCount,
        measuredLineCount,
        rectCount,
        textCount,
      },
      photos: desktopPhotos,
    };
    folder.file('project.json', JSON.stringify(manifest, null, 2));
    folder.file('measurements.csv', buildMeasurementsCsv(desktopPhotos, clearanceToleranceMm));
  }

  onProgress?.({
    current: photos.length,
    total: photos.length,
    stage: 'zipping',
    label: includeDesktopPackage
      ? '正在生成 ZIP（含原图 + 矢量数据 + 明细表）...'
      : '正在打包 ZIP 文件...',
  });

  const zipBlob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 3 },
  });

  const zipFileName = `${folderName}_量房图.zip`;
  onProgress?.({
    current: photos.length,
    total: photos.length,
    stage: 'sharing',
    label: '正在打开分享/下载...',
  });

  return shareOrDownloadFile(zipBlob, zipFileName, 'application/zip', `${project.name} 量房图`);
}

/** 导出单张高清标注图 */
export async function exportSinglePhoto(
  project: Project,
  photo: PhotoItem,
  hideUnitMm = true,
  clearanceToleranceMm = DEFAULT_CLEARANCE_TOLERANCE_MM
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const jpgBlob = await renderAnnotatedPhoto(photo, hideUnitMm, clearanceToleranceMm);
  const fileName = `${sanitizeFileName(project.name)}_${sanitizeFileName(photo.name)}.jpg`;
  return shareOrDownloadFile(jpgBlob, fileName, 'image/jpeg', `${project.name} - ${photo.name}`);
}
