import JSZip from 'jszip';
import { drawAnnotations } from './renderer';
import { getPhotoBlob, listPhotos } from './storage';
import type { PhotoItem, Project } from '../types/measure';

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
  hideUnitMm = true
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

/** 一键打包导出整个小区项目为 ZIP（目录结构：{小区项目名}/01_空间名.jpg） */
export async function exportProjectAsZip(
  project: Project,
  onProgress?: (progress: ExportProgress) => void,
  hideUnitMm = true
): Promise<'shared' | 'downloaded' | 'cancelled'> {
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

  for (let i = 0; i < photos.length; i++) {
    const photo = photos[i];
    onProgress?.({
      current: i + 1,
      total: photos.length,
      stage: 'rendering',
      label: `正在合成第 ${i + 1}/${photos.length} 张：${photo.name}`,
    });
    const jpgBlob = await renderAnnotatedPhoto(photo, hideUnitMm);
    const seq = String(i + 1).padStart(2, '0');
    const photoFileName = `${seq}_${sanitizeFileName(photo.name)}.jpg`;
    folder.file(photoFileName, jpgBlob);
  }

  onProgress?.({
    current: photos.length,
    total: photos.length,
    stage: 'zipping',
    label: '正在打包 ZIP 文件...',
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
  hideUnitMm = true
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const jpgBlob = await renderAnnotatedPhoto(photo, hideUnitMm);
  const fileName = `${sanitizeFileName(project.name)}_${sanitizeFileName(photo.name)}.jpg`;
  return shareOrDownloadFile(jpgBlob, fileName, 'image/jpeg', `${project.name} - ${photo.name}`);
}
