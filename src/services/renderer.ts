import {
  DEFAULT_CLEARANCE_TOLERANCE_MM,
  getTriClearanceStats,
} from '../utils/clearance';
import type {
  Annotation,
  LineAnnotation,
  Point,
  RectAnnotation,
  TextAnnotation,
} from '../types/measure';

export interface SnapResult {
  point: Point;
  axis: 'H' | 'V' | null;
}

/**
 * 基于真实像素宽高计算水平/垂直自动吸附（默认 ±8°）
 */
export function applyAngleSnap(
  anchor: Point,
  target: Point,
  imgW: number,
  imgH: number,
  snapDeg = 8
): SnapResult {
  if (snapDeg <= 0 || imgW <= 0 || imgH <= 0) {
    return { point: target, axis: null };
  }
  const dx = (target.x - anchor.x) * imgW;
  const dy = (target.y - anchor.y) * imgH;
  const len = Math.hypot(dx, dy);
  if (len < 6) {
    return { point: target, axis: null };
  }

  let deg = (Math.atan2(dy, dx) * 180) / Math.PI; // [-180, 180]
  if (deg < 0) deg += 180; // [0, 180)

  if (deg <= snapDeg || deg >= 180 - snapDeg) {
    return { point: { x: target.x, y: anchor.y }, axis: 'H' };
  }
  if (Math.abs(deg - 90) <= snapDeg) {
    return { point: { x: anchor.x, y: target.y }, axis: 'V' };
  }
  return { point: target, axis: null };
}

export interface DrawOptions {
  mode: 'viewport' | 'export';
  selectedId?: string | null;
  /** viewport 模式下传入当前缩放倍数，以保持屏幕线宽与文字恒定清晰 */
  scale?: number;
  /** 正在拖拽/画线时的吸附提示轴 */
  snapHint?: { axis: 'H' | 'V'; anchor: Point } | null;
  /** 是否隐藏数字后的 mm 单位（默认 true） */
  hideUnitMm?: boolean;
  /** 是否隐藏锁定小锁微标（阅读模式用） */
  hideLockIcons?: boolean;
  /** 三段净空校验默认超差阈值 (mm) */
  clearanceToleranceMm?: number;
}

function formatLineValue(ann: LineAnnotation, hideUnitMm: boolean): string {
  if (ann.valueMm !== null) {
    return hideUnitMm ? String(ann.valueMm) : `${ann.valueMm} mm`;
  }
  return hideUnitMm ? '--' : '-- mm';
}

function drawOutlinedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fillStyle: string,
  strokeWidth: number
): void {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
  ctx.shadowBlur = Math.max(2, strokeWidth * 0.9);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.94)';
  ctx.lineWidth = strokeWidth;
  ctx.strokeText(text, x, y);
  ctx.shadowBlur = 0;
  ctx.fillStyle = fillStyle;
  ctx.fillText(text, x, y);
  ctx.restore();
}

/** 绘制小巧的琥珀金色锁定微标（仅 viewport 模式） */
function drawLockGlyph(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  unit: number
): void {
  const s = 5.2 * unit;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // 锁梁半圆
  ctx.beginPath();
  ctx.arc(0, -s * 0.35, s * 0.56, Math.PI, 0, false);
  ctx.strokeStyle = 'rgba(0,0,0,0.9)';
  ctx.lineWidth = 3.2 * unit;
  ctx.stroke();
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 1.6 * unit;
  ctx.stroke();

  // 锁体矩形
  const bw = s * 1.55;
  const bh = s * 1.25;
  const bx = -bw / 2;
  const by = -s * 0.3;
  ctx.fillStyle = '#fbbf24';
  ctx.strokeStyle = 'rgba(0,0,0,0.9)';
  ctx.lineWidth = 1.5 * unit;
  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, 1.8 * unit);
  ctx.fill();
  ctx.stroke();

  // 锁孔
  ctx.fillStyle = '#1c1603';
  ctx.beginPath();
  ctx.arc(0, by + bh * 0.5, s * 0.22, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

/** 精致手柄（视觉小巧不遮挡，命中仍由 hitTestAnnotations 保持宽裕半径） */
function drawHandle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  unit: number,
  locked: boolean
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, 9 * unit, 0, Math.PI * 2);
  ctx.fillStyle = locked ? 'rgba(251,191,36,0.2)' : 'rgba(255,255,255,0.16)';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(x, y, 5.5 * unit, 0, Math.PI * 2);
  ctx.fillStyle = locked ? '#fbbf24' : color;
  ctx.fill();
  ctx.lineWidth = 1.8 * unit;
  ctx.strokeStyle = 'rgba(0,0,0,0.9)';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(x, y, 1.8 * unit, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();
}

function getTriSubBadgeText(
  ann: LineAnnotation,
  mode: 'viewport' | 'export',
  clearanceToleranceMm: number
): { text: string; isAlert: boolean } | null {
  const stats = getTriClearanceStats(ann.triClearance, clearanceToleranceMm);
  if (!stats) return null;
  if (stats.filledCount >= 2 && stats.spreadMm !== null) {
    return stats.isOverTolerance
      ? { text: `⚠差${stats.spreadMm} (${stats.samplesText})`, isAlert: true }
      : { text: `${stats.samplesText} 差${stats.spreadMm}`, isAlert: false };
  }
  if (mode === 'viewport') {
    return {
      text: stats.filledCount === 1 ? `三段 1/3 (${stats.samplesText})` : '三段 0/3',
      isAlert: false,
    };
  }
  return null;
}

/** 计算线段文字实际中心与包围盒（含短线段法线偏移） */
export function getLineLabelBounds(
  ann: LineAnnotation,
  imgW: number,
  imgH: number,
  unit: number,
  hideUnitMm = true,
  clearanceToleranceMm = DEFAULT_CLEARANCE_TOLERANCE_MM
): { cx: number; cy: number; w: number; h: number; angle: number; offsetAlongNormal: number } {
  const x1 = ann.p1.x * imgW;
  const y1 = ann.p1.y * imgH;
  const x2 = ann.p2.x * imgW;
  const y2 = ann.p2.y * imgH;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);

  let angle = Math.atan2(dy, dx);
  if (angle > Math.PI / 2) angle -= Math.PI;
  if (angle < -Math.PI / 2) angle += Math.PI;

  const mainText = formatLineValue(ann, hideUnitMm);
  const approxTextW = mainText.length * 10.6 * unit;
  const labelW = ann.label ? ann.label.length * 11 * unit : 0;
  const triBadge = getTriSubBadgeText(ann, 'viewport', clearanceToleranceMm);
  const triW = triBadge ? triBadge.text.length * 6.8 * unit : 0;
  const w = Math.max(approxTextW, labelW, triW, 38 * unit) + 12 * unit;
  const extraRows = (ann.label ? 1 : 0) + (triBadge ? 1 : 0);
  const h = (24 + extraRows * 14) * unit;

  const arrowLen = Math.min(11.5 * unit, len * 0.28);
  const canBreakLine = len >= approxTextW + arrowLen * 2 + 18 * unit;
  const offsetAlongNormal = canBreakLine ? 0 : -15 * unit;

  // 让文字始终向正向“上方”偏移（避免短竖线/斜线偏到下面）
  const nx = -Math.sin(angle);
  const ny = Math.cos(angle);
  const cx = (x1 + x2) / 2 + nx * offsetAlongNormal;
  const cy = (y1 + y2) / 2 + ny * offsetAlongNormal;

  return { cx, cy, w, h, angle, offsetAlongNormal };
}

function drawLineAnnotation(
  ctx: CanvasRenderingContext2D,
  ann: LineAnnotation,
  imgW: number,
  imgH: number,
  unit: number,
  selected: boolean,
  mode: 'viewport' | 'export',
  hideUnitMm: boolean,
  hideLockIcons: boolean,
  clearanceToleranceMm: number
): void {
  const x1 = ann.p1.x * imgW;
  const y1 = ann.p1.y * imgH;
  const x2 = ann.p2.x * imgW;
  const y2 = ann.p2.y * imgH;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;

  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;

  const triStats = getTriClearanceStats(ann.triClearance, clearanceToleranceMm);
  const isTriAlert = Boolean(triStats?.isOverTolerance);
  const triBadge = getTriSubBadgeText(ann, mode, clearanceToleranceMm);

  // 精细轻薄线条，最大化保留原图细节
  const lineW = (selected ? 2.4 : 1.75) * unit;
  const outlineW = lineW + 1.8 * unit;
  const tickHalf = 7.5 * unit;
  const arrowLen = Math.min(11.5 * unit, len * 0.28);
  const arrowHalfW = 3.8 * unit;

  let textAngle = Math.atan2(dy, dx);
  if (textAngle > Math.PI / 2) textAngle -= Math.PI;
  if (textAngle < -Math.PI / 2) textAngle += Math.PI;

  const mainText = formatLineValue(ann, hideUnitMm);
  const mainFontSize = (selected ? 18 : 17) * unit;
  const subFontSize = 11.5 * unit;
  const triFontSize = 10.2 * unit;

  ctx.save();
  ctx.font = `800 ${mainFontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  const textW = ctx.measureText(mainText).width;
  const canBreakLine = len >= textW + arrowLen * 2 + 18 * unit;
  const gapHalf = canBreakLine ? textW / 2 + 7 * unit : 0;

  const midX = (x1 + x2) / 2;
  const midY = (y1 + y2) / 2;

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const drawMainPaths = () => {
    ctx.beginPath();
    // 主线（长线段自动在中心留出断线空隙，避免压字）
    if (canBreakLine) {
      ctx.moveTo(x1, y1);
      ctx.lineTo(midX - ux * gapHalf, midY - uy * gapHalf);
      ctx.moveTo(midX + ux * gapHalf, midY + uy * gapHalf);
      ctx.lineTo(x2, y2);
    } else {
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
    }
    // 端点精致垂直刻度
    ctx.moveTo(x1 - nx * tickHalf, y1 - ny * tickHalf);
    ctx.lineTo(x1 + nx * tickHalf, y1 + ny * tickHalf);
    ctx.moveTo(x2 - nx * tickHalf, y2 - ny * tickHalf);
    ctx.lineTo(x2 + nx * tickHalf, y2 + ny * tickHalf);
    ctx.stroke();
  };

  // 超差预警红光晕 / 选中态外晕
  if (isTriAlert) {
    ctx.strokeStyle = 'rgba(244,63,94,0.48)';
    ctx.lineWidth = outlineW + 3.8 * unit;
    drawMainPaths();
  } else if (selected) {
    ctx.strokeStyle = ann.locked ? 'rgba(251,191,36,0.38)' : 'rgba(255,255,255,0.34)';
    ctx.lineWidth = outlineW + 3.2 * unit;
    drawMainPaths();
  }

  // 1. 细腻黑色外描边
  ctx.strokeStyle = 'rgba(0,0,0,0.82)';
  ctx.lineWidth = outlineW;
  drawMainPaths();

  // 2. 高饱和细线芯
  ctx.strokeStyle = isTriAlert ? '#fb7185' : ann.color;
  ctx.lineWidth = lineW;
  drawMainPaths();

  // 3. 小巧锐利实心箭头
  const drawArrowHead = (tipX: number, tipY: number, dirX: number, dirY: number) => {
    const baseX = tipX - dirX * arrowLen;
    const baseY = tipY - dirY * arrowLen;
    const pLeftX = baseX - dirY * arrowHalfW;
    const pLeftY = baseY + dirX * arrowHalfW;
    const pRightX = baseX + dirY * arrowHalfW;
    const pRightY = baseY - dirX * arrowHalfW;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(pLeftX, pLeftY);
    ctx.lineTo(pRightX, pRightY);
    ctx.closePath();
    ctx.fillStyle = isTriAlert ? '#fb7185' : ann.color;
    ctx.fill();
    ctx.lineWidth = 1.1 * unit;
    ctx.strokeStyle = 'rgba(0,0,0,0.82)';
    ctx.stroke();
  };

  drawArrowHead(x1, y1, -ux, -uy);
  drawArrowHead(x2, y2, ux, uy);

  // 4. 无背景高对比度纯黑描边数字
  const offsetAlongNormal = canBreakLine ? 0 : -15 * unit;
  const labelNx = -Math.sin(textAngle);
  const labelNy = Math.cos(textAngle);
  const labelCx = midX + labelNx * offsetAlongNormal;
  const labelCy = midY + labelNy * offsetAlongNormal;

  ctx.save();
  ctx.translate(labelCx, labelCy);
  ctx.rotate(textAngle);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = `800 ${mainFontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  const isManualStepAdjusted =
    ann.valueMm !== null && ann.source === 'manual' && Boolean(ann.stepAdjusted);
  const mainFill = isTriAlert
    ? '#ffe4e6'
    : isManualStepAdjusted
    ? selected
      ? '#ff6b6b'
      : '#ff4d4f'
    : ann.valueMm !== null
    ? selected
      ? '#ffffff'
      : ann.color
    : '#fde047';
  const mainY = ann.label || triBadge ? -4.5 * unit : 0.5 * unit;
  drawOutlinedText(ctx, mainText, 0, mainY, mainFill, 4.4 * unit);

  let nextSubY = mainFontSize * 0.58 + 1 * unit;
  if (ann.label && ann.label.trim().length > 0) {
    ctx.font = `700 ${subFontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`;
    // 可选备注使用与红色明显区分的独立亮青蓝色标记
    drawOutlinedText(ctx, ann.label, 0, nextSubY, '#22d3ee', 3.4 * unit);
    nextSubY += subFontSize * 1.12;
  }

  if (triBadge) {
    ctx.font = `700 ${triFontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, "PingFang SC", sans-serif`;
    drawOutlinedText(
      ctx,
      triBadge.text,
      0,
      nextSubY,
      triBadge.isAlert ? '#ff6b6b' : '#7dd3fc',
      3.3 * unit
    );
  }

  // 锁定微标（仅编辑画板显示，导出图与阅读模式保持纯净）
  if (mode === 'viewport' && ann.locked && !hideLockIcons) {
    drawLockGlyph(ctx, textW / 2 + 10 * unit, mainY - 1 * unit, unit);
  }
  ctx.restore();

  // 5. 选中态手柄
  if (selected) {
    drawHandle(ctx, x1, y1, isTriAlert ? '#fb7185' : ann.color, unit, Boolean(ann.locked));
    drawHandle(ctx, x2, y2, isTriAlert ? '#fb7185' : ann.color, unit, Boolean(ann.locked));
  }

  ctx.restore();
}

function drawRectAnnotation(
  ctx: CanvasRenderingContext2D,
  ann: RectAnnotation,
  imgW: number,
  imgH: number,
  unit: number,
  selected: boolean,
  mode: 'viewport' | 'export',
  hideLockIcons: boolean
): void {
  const x = Math.min(ann.p1.x, ann.p2.x) * imgW;
  const y = Math.min(ann.p1.y, ann.p2.y) * imgH;
  const w = Math.abs(ann.p2.x - ann.p1.x) * imgW;
  const h = Math.abs(ann.p2.y - ann.p1.y) * imgH;

  ctx.save();
  // 极淡浅填充，几乎不遮挡插座/水管细节
  ctx.globalAlpha = 0.06;
  ctx.fillStyle = ann.color;
  ctx.fillRect(x, y, w, h);
  ctx.globalAlpha = 1;

  // 细腻黑色外描边
  ctx.strokeStyle = 'rgba(0,0,0,0.78)';
  ctx.lineWidth = (selected ? 4 : 3.2) * unit;
  ctx.strokeRect(x, y, w, h);

  // 细彩框线
  ctx.strokeStyle = ann.color;
  ctx.lineWidth = (selected ? 2.2 : 1.6) * unit;
  ctx.strokeRect(x, y, w, h);

  // 无背景通透标签
  if (ann.label) {
    const fontSize = 13.5 * unit;
    ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    drawOutlinedText(ctx, ann.label, x + 2 * unit, Math.max(fontSize + 2 * unit, y - 4 * unit), ann.color, 3.6 * unit);
  }

  if (mode === 'viewport' && ann.locked && !hideLockIcons) {
    drawLockGlyph(ctx, x + w - 8 * unit, y + 10 * unit, unit);
  }

  if (selected) {
    drawHandle(ctx, ann.p1.x * imgW, ann.p1.y * imgH, ann.color, unit, Boolean(ann.locked));
    drawHandle(ctx, ann.p2.x * imgW, ann.p2.y * imgH, ann.color, unit, Boolean(ann.locked));
  }
  ctx.restore();
}

function drawTextAnnotation(
  ctx: CanvasRenderingContext2D,
  ann: TextAnnotation,
  imgW: number,
  imgH: number,
  unit: number,
  selected: boolean,
  mode: 'viewport' | 'export',
  hideLockIcons: boolean
): void {
  const x = ann.pos.x * imgW;
  const y = ann.pos.y * imgH;
  const fontSize = 15.5 * unit;
  const text = ann.text || '备注';

  ctx.save();
  ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`;
  const tw = ctx.measureText(text).width;

  // 左侧小巧定位圆点
  const dotX = x - tw / 2 - 7 * unit;
  ctx.beginPath();
  ctx.arc(dotX, y, (selected ? 4.2 : 3.2) * unit, 0, Math.PI * 2);
  ctx.fillStyle = ann.color;
  ctx.fill();
  ctx.lineWidth = 1.4 * unit;
  ctx.strokeStyle = 'rgba(0,0,0,0.9)';
  ctx.stroke();

  // 无底框描边文字
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawOutlinedText(ctx, text, x + 2 * unit, y + 0.5 * unit, selected ? '#ffffff' : ann.color, 4 * unit);

  if (mode === 'viewport' && ann.locked && !hideLockIcons) {
    drawLockGlyph(ctx, x + tw / 2 + 12 * unit, y, unit);
  }

  if (selected) {
    ctx.setLineDash([4 * unit, 3 * unit]);
    ctx.strokeStyle = ann.locked ? 'rgba(251,191,36,0.8)' : 'rgba(255,255,255,0.65)';
    ctx.lineWidth = 1.2 * unit;
    ctx.strokeRect(
      x - tw / 2 - 14 * unit,
      y - fontSize * 0.72,
      tw + 24 * unit,
      fontSize * 1.44
    );
  }
  ctx.restore();
}

/**
 * 统一绘制矢量标注层（画板实时渲染与高分辨率导出完全复用）
 */
export function drawAnnotations(
  ctx: CanvasRenderingContext2D,
  imgW: number,
  imgH: number,
  annotations: Annotation[],
  options: DrawOptions
): void {
  const hideUnitMm = options.hideUnitMm ?? true;
  const hideLockIcons = options.hideLockIcons ?? false;
  const clearanceToleranceMm = options.clearanceToleranceMm ?? DEFAULT_CLEARANCE_TOLERANCE_MM;
  const unit =
    options.mode === 'export'
      ? Math.max(1.2, Math.max(imgW, imgH) / 900)
      : 1 / Math.max(0.2, options.scale ?? 1);

  // 吸附参考虚线（仅 viewport）
  if (options.mode === 'viewport' && options.snapHint) {
    const { axis, anchor } = options.snapHint;
    ctx.save();
    ctx.setLineDash([6 * unit, 5 * unit]);
    ctx.lineWidth = 1.3 * unit;
    ctx.strokeStyle = axis === 'H' ? 'rgba(56, 189, 248, 0.85)' : 'rgba(250, 204, 21, 0.85)';
    ctx.beginPath();
    if (axis === 'H') {
      const py = anchor.y * imgH;
      ctx.moveTo(0, py);
      ctx.lineTo(imgW, py);
    } else {
      const px = anchor.x * imgW;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, imgH);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 非选中元素先画，选中元素置顶绘制
  const normal = annotations.filter((a) => a.id !== options.selectedId);
  const selected = annotations.filter((a) => a.id === options.selectedId);

  for (const ann of [...normal, ...selected]) {
    const isSel = options.mode === 'viewport' && ann.id === options.selectedId;
    if (ann.type === 'line') {
      drawLineAnnotation(
        ctx,
        ann,
        imgW,
        imgH,
        unit,
        isSel,
        options.mode,
        hideUnitMm,
        hideLockIcons,
        clearanceToleranceMm
      );
    } else if (ann.type === 'rect') {
      drawRectAnnotation(ctx, ann, imgW, imgH, unit, isSel, options.mode, hideLockIcons);
    } else {
      drawTextAnnotation(ctx, ann, imgW, imgH, unit, isSel, options.mode, hideLockIcons);
    }
  }

  // 导出图右下角低调单位说明水印
  if (options.mode === 'export' && hideUnitMm) {
    const fontSize = 14.5 * unit;
    ctx.save();
    ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    drawOutlinedText(ctx, '单位: mm', imgW - 18 * unit, imgH - 16 * unit, 'rgba(255,255,255,0.92)', 3.8 * unit);
    ctx.restore();
  }
}

/** 命中测试辅助函数：点到线段距离 */
export function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export type HitResult =
  | { type: 'none' }
  | { type: 'handle'; id: string; which: 'p1' | 'p2' }
  | { type: 'label'; id: string }
  | { type: 'body'; id: string };

/** 在屏幕坐标系（css px）下进行精确命中检测（保持手指触摸宽裕度） */
export function hitTestAnnotations(
  annotations: Annotation[],
  ptImg: Point,
  imgW: number,
  imgH: number,
  screenScale: number,
  selectedId: string | null,
  hideUnitMm = true,
  clearanceToleranceMm = DEFAULT_CLEARANCE_TOLERANCE_MM
): HitResult {
  const px = ptImg.x * imgW;
  const py = ptImg.y * imgH;
  const unit = 1 / Math.max(0.2, screenScale);
  const handleRadius = 24 * unit;
  const lineHitRadius = 18 * unit;

  // 1. 优先命中当前选中元素的端点手柄
  if (selectedId) {
    const sel = annotations.find((a) => a.id === selectedId);
    if (sel && (sel.type === 'line' || sel.type === 'rect')) {
      const d1 = Math.hypot(px - sel.p1.x * imgW, py - sel.p1.y * imgH);
      const d2 = Math.hypot(px - sel.p2.x * imgW, py - sel.p2.y * imgH);
      if (d1 <= handleRadius && d1 <= d2) return { type: 'handle', id: sel.id, which: 'p1' };
      if (d2 <= handleRadius) return { type: 'handle', id: sel.id, which: 'p2' };
    }
  }

  // 2. 倒序检测（最上层优先）
  for (let i = annotations.length - 1; i >= 0; i--) {
    const ann = annotations[i];
    if (ann.type === 'line') {
      const lb = getLineLabelBounds(ann, imgW, imgH, unit, hideUnitMm, clearanceToleranceMm);
      const rx = px - lb.cx;
      const ry = py - lb.cy;
      const cos = Math.cos(-lb.angle);
      const sin = Math.sin(-lb.angle);
      const lx = rx * cos - ry * sin;
      const ly = rx * sin + ry * cos;
      if (Math.abs(lx) <= lb.w / 2 + 8 * unit && Math.abs(ly) <= lb.h / 2 + 8 * unit) {
        return { type: 'label', id: ann.id };
      }

      const d1 = Math.hypot(px - ann.p1.x * imgW, py - ann.p1.y * imgH);
      const d2 = Math.hypot(px - ann.p2.x * imgW, py - ann.p2.y * imgH);
      if (d1 <= handleRadius * 0.85) return { type: 'handle', id: ann.id, which: 'p1' };
      if (d2 <= handleRadius * 0.85) return { type: 'handle', id: ann.id, which: 'p2' };

      const dSeg = distToSegment(
        px,
        py,
        ann.p1.x * imgW,
        ann.p1.y * imgH,
        ann.p2.x * imgW,
        ann.p2.y * imgH
      );
      if (dSeg <= lineHitRadius) return { type: 'body', id: ann.id };
    } else if (ann.type === 'rect') {
      const x1 = Math.min(ann.p1.x, ann.p2.x) * imgW;
      const y1 = Math.min(ann.p1.y, ann.p2.y) * imgH;
      const x2 = Math.max(ann.p1.x, ann.p2.x) * imgW;
      const y2 = Math.max(ann.p1.y, ann.p2.y) * imgH;
      if (
        px >= x1 - 10 * unit &&
        px <= x2 + 10 * unit &&
        py >= y1 - 24 * unit &&
        py <= y2 + 10 * unit
      ) {
        return { type: 'body', id: ann.id };
      }
    } else {
      const tx = ann.pos.x * imgW;
      const ty = ann.pos.y * imgH;
      const halfW = Math.max(40, ann.text.length * 10 + 18) * unit;
      const halfH = 22 * unit;
      if (Math.abs(px - tx) <= halfW && Math.abs(py - ty) <= halfH) {
        return { type: 'body', id: ann.id };
      }
    }
  }

  return { type: 'none' };
}
