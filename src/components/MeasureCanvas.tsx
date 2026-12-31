import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bluetooth,
  Crosshair,
  Hand,
  Keyboard,
  Loader2,
  Lock,
  Maximize2,
  Pencil,
  RefreshCw,
  Trash2,
  Unlock,
} from 'lucide-react';
import {
  applyAngleSnap,
  drawAnnotations,
  hitTestAnnotations,
} from '../services/renderer';
import {
  ANNOTATION_COLORS,
  createId,
  type Annotation,
  type LineAnnotation,
  type Point,
  type RectAnnotation,
  type ToolMode,
} from '../types/measure';

interface MeasureCanvasProps {
  imageBlob: Blob | null;
  imageWidth: number;
  imageHeight: number;
  annotations: Annotation[];
  selectedId: string | null;
  tool: ToolMode;
  defaultColor: string;
  snapAngleDeg: number;
  showMagnifier: boolean;
  hideUnitMm: boolean;
  readOnly?: boolean;
  bleConnected: boolean;
  bleCanReconnect: boolean;
  bleBusy: boolean;
  laserArmed: boolean;
  twoStepRemoteMeasure: boolean;
  onLaserMeasureAction: () => void;
  onTurnLaserOff: () => void;
  onSelect: (id: string | null) => void;
  onToolChange: (tool: ToolMode) => void;
  onAnnotationsChange: (next: Annotation[], recordHistory: boolean) => void;
  onEditLineValue: (line: LineAnnotation) => void;
  onEditRectLabel: (rect: RectAnnotation) => void;
  onRequestNewText: (pos: Point) => void;
  onEditText: (id: string) => void;
  onToggleLock: (id: string) => void;
  onLockedBlocked: (actionText: string) => void;
  onDeleteSelected: () => void;
}

type DragAction =
  | { kind: 'pan'; startX: number; startY: number; startOffX: number; startOffY: number }
  | { kind: 'create-line'; id: string; anchor: Point }
  | { kind: 'create-rect'; id: string; anchor: Point }
  | { kind: 'move-handle'; id: string; which: 'p1' | 'p2'; anchor: Point; beforeSnap: Annotation[] }
  | { kind: 'move-body'; id: string; startPt: Point; orig: Annotation; beforeSnap: Annotation[]; moved: boolean };

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function MeasureCanvas({
  imageBlob,
  imageWidth,
  imageHeight,
  annotations,
  selectedId,
  tool,
  defaultColor,
  snapAngleDeg,
  showMagnifier,
  hideUnitMm,
  readOnly = false,
  bleConnected,
  bleCanReconnect,
  bleBusy,
  laserArmed,
  twoStepRemoteMeasure,
  onLaserMeasureAction,
  onTurnLaserOff,
  onSelect,
  onToolChange,
  onAnnotationsChange,
  onEditLineValue,
  onEditRectLabel,
  onRequestNewText,
  onEditText,
  onToggleLock,
  onLockedBlocked,
  onDeleteSelected,
}: MeasureCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [imgLoaded, setImgLoaded] = useState(false);

  const viewRef = useRef({ zoom: 1, offX: 0, offY: 0, vw: 1, vh: 1, fitScale: 1 });
  const [zoomPct, setZoomPct] = useState(100);
  const [snapAxis, setSnapAxis] = useState<'H' | 'V' | null>(null);

  const stateRef = useRef({
    annotations,
    selectedId,
    snapHint: null as { axis: 'H' | 'V'; anchor: Point } | null,
    magnifier: null as { screenX: number; screenY: number; pt: Point; color: string } | null,
    showMagnifier,
    hideUnitMm,
    readOnly,
  });
  stateRef.current.annotations = annotations;
  stateRef.current.selectedId = selectedId;
  stateRef.current.showMagnifier = showMagnifier;
  stateRef.current.hideUnitMm = hideUnitMm;
  stateRef.current.readOnly = readOnly;

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    startDist: number;
    startZoom: number;
    startMidX: number;
    startMidY: number;
    startOffX: number;
    startOffY: number;
  } | null>(null);
  const dragRef = useRef<DragAction | null>(null);
  const draftAnnotationsRef = useRef<Annotation[] | null>(null);
  const tapCandidateRef = useRef<{
    x: number;
    y: number;
    time: number;
    hitId: string | null;
    hitType: string;
  } | null>(null);
  const rafRef = useRef<number | null>(null);

  const render = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const rect = container.getBoundingClientRect();
    const vw = Math.max(1, rect.width);
    const vh = Math.max(1, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    if (canvas.width !== Math.round(vw * dpr) || canvas.height !== Math.round(vh * dpr)) {
      canvas.width = Math.round(vw * dpr);
      canvas.height = Math.round(vh * dpr);
    }

    const img = imgRef.current;
    const iw = img?.naturalWidth || imageWidth || 1000;
    const ih = img?.naturalHeight || imageHeight || 1000;
    const fitScale = Math.min((vw * 0.96) / iw, (vh * 0.96) / ih);
    viewRef.current.vw = vw;
    viewRef.current.vh = vh;
    viewRef.current.fitScale = fitScale;

    const { zoom, offX, offY } = viewRef.current;
    const totalScale = fitScale * zoom;
    const originX = (vw - iw * totalScale) / 2 + offX;
    const originY = (vh - ih * totalScale) / 2 + offY;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#090d12';
    ctx.fillRect(0, 0, vw, vh);

    ctx.save();
    ctx.translate(originX, originY);
    ctx.scale(totalScale, totalScale);

    ctx.fillStyle = '#121821';
    ctx.fillRect(0, 0, iw, ih);
    if (img && img.complete && img.naturalWidth > 0) {
      ctx.drawImage(img, 0, 0, iw, ih);
    }

    const listToDraw = draftAnnotationsRef.current ?? stateRef.current.annotations;
    drawAnnotations(ctx, iw, ih, listToDraw, {
      mode: 'viewport',
      selectedId: stateRef.current.readOnly ? null : stateRef.current.selectedId,
      scale: totalScale,
      snapHint: stateRef.current.readOnly ? null : stateRef.current.snapHint,
      hideUnitMm: stateRef.current.hideUnitMm,
      hideLockIcons: stateRef.current.readOnly,
    });

    ctx.restore();

    // 2.5x 局部放大镜 + 精准十字准星
    const mag = stateRef.current.magnifier;
    if (mag && stateRef.current.showMagnifier && img && img.complete) {
      const radius = 58;
      const loupeZoom = 2.5;
      const cx = mag.screenX > vw / 2 ? radius + 14 : vw - radius - 14;
      const cy = radius + 54;

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius + 2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.clip();

      ctx.fillStyle = '#090d12';
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

      const magScale = totalScale * loupeZoom;
      const srcOriginX = cx - mag.pt.x * iw * magScale;
      const srcOriginY = cy - mag.pt.y * ih * magScale;
      ctx.translate(srcOriginX, srcOriginY);
      ctx.scale(magScale, magScale);
      ctx.drawImage(img, 0, 0, iw, ih);
      drawAnnotations(ctx, iw, ih, listToDraw, {
        mode: 'viewport',
        selectedId: stateRef.current.selectedId,
        scale: magScale,
        snapHint: stateRef.current.snapHint,
        hideUnitMm: stateRef.current.hideUnitMm,
      });
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = mag.color;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(cx - 16, cy);
      ctx.lineTo(cx - 4, cy);
      ctx.moveTo(cx + 4, cy);
      ctx.lineTo(cx + 16, cy);
      ctx.moveTo(cx, cy - 16);
      ctx.lineTo(cx, cy - 4);
      ctx.moveTo(cx, cy + 4);
      ctx.lineTo(cx, cy + 16);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = mag.color;
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }, [imageWidth, imageHeight]);

  const scheduleRender = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      render();
    });
  }, [render]);

  useEffect(() => {
    setImgLoaded(false);
    if (!imageBlob) {
      imgRef.current = null;
      scheduleRender();
      return;
    }
    const url = URL.createObjectURL(imageBlob);
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      viewRef.current.zoom = 1;
      viewRef.current.offX = 0;
      viewRef.current.offY = 0;
      setZoomPct(100);
      setImgLoaded(true);
      scheduleRender();
    };
    img.src = url;
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [imageBlob, scheduleRender]);

  useEffect(() => {
    draftAnnotationsRef.current = null;
    scheduleRender();
  }, [annotations, selectedId, showMagnifier, hideUnitMm, readOnly, imgLoaded, scheduleRender]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const ro = new ResizeObserver(() => scheduleRender());
    ro.observe(container);
    return () => ro.disconnect();
  }, [scheduleRender]);

  const resetView = () => {
    viewRef.current.zoom = 1;
    viewRef.current.offX = 0;
    viewRef.current.offY = 0;
    setZoomPct(100);
    scheduleRender();
  };

  const getImageDims = () => ({
    iw: imgRef.current?.naturalWidth || imageWidth || 1000,
    ih: imgRef.current?.naturalHeight || imageHeight || 1000,
  });

  const screenToLocal = (clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { sx: 0, sy: 0 };
    return { sx: clientX - rect.left, sy: clientY - rect.top };
  };

  const screenToImageNorm = (sx: number, sy: number): Point => {
    const { iw, ih } = getImageDims();
    const { vw, vh, fitScale, zoom, offX, offY } = viewRef.current;
    const totalScale = fitScale * zoom;
    const originX = (vw - iw * totalScale) / 2 + offX;
    const originY = (vh - ih * totalScale) / 2 + offY;
    return {
      x: (sx - originX) / (iw * totalScale),
      y: (sy - originY) / (ih * totalScale),
    };
  };

  const getTotalScale = () => viewRef.current.fitScale * viewRef.current.zoom;

  const startPinch = () => {
    const pts = Array.from(pointersRef.current.values());
    if (pts.length < 2) return;
    const dx = pts[1].x - pts[0].x;
    const dy = pts[1].y - pts[0].y;
    pinchRef.current = {
      startDist: Math.max(10, Math.hypot(dx, dy)),
      startZoom: viewRef.current.zoom,
      startMidX: (pts[0].x + pts[1].x) / 2,
      startMidY: (pts[0].y + pts[1].y) / 2,
      startOffX: viewRef.current.offX,
      startOffY: viewRef.current.offY,
    };
    if (dragRef.current?.kind === 'create-line' || dragRef.current?.kind === 'create-rect') {
      draftAnnotationsRef.current = null;
    }
    dragRef.current = null;
    stateRef.current.snapHint = null;
    stateRef.current.magnifier = null;
    setSnapAxis(null);
    scheduleRender();
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const { sx, sy } = screenToLocal(e.clientX, e.clientY);
    pointersRef.current.set(e.pointerId, { x: sx, y: sy });

    if (pointersRef.current.size >= 2) {
      startPinch();
      return;
    }

    // 阅读模式严格只读：单指始终仅用于平移浏览
    if (readOnly) {
      dragRef.current = {
        kind: 'pan',
        startX: sx,
        startY: sy,
        startOffX: viewRef.current.offX,
        startOffY: viewRef.current.offY,
      };
      return;
    }

    const { iw, ih } = getImageDims();
    const rawPt = screenToImageNorm(sx, sy);
    const clampedPt = { x: clamp01(rawPt.x), y: clamp01(rawPt.y) };
    const hit = hitTestAnnotations(
      annotations,
      rawPt,
      iw,
      ih,
      getTotalScale(),
      selectedId,
      hideUnitMm
    );

    tapCandidateRef.current = {
      x: sx,
      y: sy,
      time: Date.now(),
      hitId: hit.type !== 'none' ? hit.id : null,
      hitType: hit.type,
    };

    // 命中标注手柄
    if (hit.type === 'handle') {
      const target = annotations.find((a) => a.id === hit.id);
      if (target && (target.type === 'line' || target.type === 'rect')) {
        onSelect(target.id);
        if (target.locked) {
          onLockedBlocked('拖动位置');
          return;
        }
        const anchor = hit.which === 'p1' ? target.p2 : target.p1;
        dragRef.current = {
          kind: 'move-handle',
          id: target.id,
          which: hit.which,
          anchor,
          beforeSnap: annotations,
        };
        draftAnnotationsRef.current = [...annotations];
        stateRef.current.magnifier = {
          screenX: sx,
          screenY: sy,
          pt: hit.which === 'p1' ? target.p1 : target.p2,
          color: target.color,
        };
        scheduleRender();
        return;
      }
    }

    // 命中标签或主体
    if (hit.type === 'label' || hit.type === 'body') {
      const target = annotations.find((a) => a.id === hit.id);
      if (target) {
        onSelect(target.id);
        // 已锁定元素禁止启动拖动
        if (target.locked) {
          if (hit.type === 'label') {
            onLockedBlocked('编辑数值');
          }
          scheduleRender();
          return;
        }
        dragRef.current = {
          kind: 'move-body',
          id: target.id,
          startPt: rawPt,
          orig: target,
          beforeSnap: annotations,
          moved: false,
        };
        draftAnnotationsRef.current = [...annotations];
        scheduleRender();
        return;
      }
    }

    // 空白区域操作按当前工具分流
    if (tool === 'line') {
      const id = createId();
      const newLine: LineAnnotation = {
        id,
        type: 'line',
        p1: clampedPt,
        p2: clampedPt,
        valueMm: null,
        color: defaultColor,
        updatedAt: Date.now(),
      };
      draftAnnotationsRef.current = [...annotations, newLine];
      dragRef.current = { kind: 'create-line', id, anchor: clampedPt };
      stateRef.current.magnifier = {
        screenX: sx,
        screenY: sy,
        pt: clampedPt,
        color: defaultColor,
      };
      scheduleRender();
      return;
    }

    if (tool === 'rect') {
      const id = createId();
      const newRect: RectAnnotation = {
        id,
        type: 'rect',
        p1: clampedPt,
        p2: clampedPt,
        color: defaultColor,
        updatedAt: Date.now(),
      };
      draftAnnotationsRef.current = [...annotations, newRect];
      dragRef.current = { kind: 'create-rect', id, anchor: clampedPt };
      stateRef.current.magnifier = {
        screenX: sx,
        screenY: sy,
        pt: clampedPt,
        color: defaultColor,
      };
      scheduleRender();
      return;
    }

    dragRef.current = {
      kind: 'pan',
      startX: sx,
      startY: sy,
      startOffX: viewRef.current.offX,
      startOffY: viewRef.current.offY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { sx, sy } = screenToLocal(e.clientX, e.clientY);
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: sx, y: sy });

    if (pointersRef.current.size >= 2 && pinchRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const p = pinchRef.current;

      const nextZoom = Math.max(0.6, Math.min(8, p.startZoom * (dist / p.startDist)));
      const ratio = nextZoom / p.startZoom;
      const { vw, vh } = viewRef.current;

      const relMidX = p.startMidX - vw / 2 - p.startOffX;
      const relMidY = p.startMidY - vh / 2 - p.startOffY;
      viewRef.current.zoom = nextZoom;
      viewRef.current.offX = midX - vw / 2 - relMidX * ratio;
      viewRef.current.offY = midY - vh / 2 - relMidY * ratio;
      setZoomPct(Math.round(nextZoom * 100));
      scheduleRender();
      return;
    }

    const drag = dragRef.current;
    if (!drag) return;

    if (drag.kind === 'pan') {
      viewRef.current.offX = drag.startOffX + (sx - drag.startX);
      viewRef.current.offY = drag.startOffY + (sy - drag.startY);
      scheduleRender();
      return;
    }

    const { iw, ih } = getImageDims();
    const rawPt = screenToImageNorm(sx, sy);
    const clampedPt = { x: clamp01(rawPt.x), y: clamp01(rawPt.y) };

    if (drag.kind === 'create-line') {
      const snapped = applyAngleSnap(drag.anchor, clampedPt, iw, ih, snapAngleDeg);
      const list = draftAnnotationsRef.current ?? annotations;
      draftAnnotationsRef.current = list.map((a) =>
        a.id === drag.id && a.type === 'line' ? { ...a, p2: snapped.point } : a
      );
      stateRef.current.snapHint = snapped.axis
        ? { axis: snapped.axis, anchor: drag.anchor }
        : null;
      setSnapAxis(snapped.axis);
      stateRef.current.magnifier = {
        screenX: sx,
        screenY: sy,
        pt: snapped.point,
        color: defaultColor,
      };
      scheduleRender();
      return;
    }

    if (drag.kind === 'create-rect') {
      const list = draftAnnotationsRef.current ?? annotations;
      draftAnnotationsRef.current = list.map((a) =>
        a.id === drag.id && a.type === 'rect' ? { ...a, p2: clampedPt } : a
      );
      stateRef.current.magnifier = {
        screenX: sx,
        screenY: sy,
        pt: clampedPt,
        color: defaultColor,
      };
      scheduleRender();
      return;
    }

    if (drag.kind === 'move-handle') {
      const target = (draftAnnotationsRef.current ?? annotations).find(
        (a) => a.id === drag.id
      );
      if (!target) return;
      let nextPt = clampedPt;
      if (target.type === 'line') {
        const snapped = applyAngleSnap(drag.anchor, clampedPt, iw, ih, snapAngleDeg);
        nextPt = snapped.point;
        stateRef.current.snapHint = snapped.axis
          ? { axis: snapped.axis, anchor: drag.anchor }
          : null;
        setSnapAxis(snapped.axis);
      }
      const list = draftAnnotationsRef.current ?? annotations;
      draftAnnotationsRef.current = list.map((a) => {
        if (a.id !== drag.id || (a.type !== 'line' && a.type !== 'rect')) return a;
        return drag.which === 'p1'
          ? { ...a, p1: nextPt, updatedAt: Date.now() }
          : { ...a, p2: nextPt, updatedAt: Date.now() };
      });
      stateRef.current.magnifier = {
        screenX: sx,
        screenY: sy,
        pt: nextPt,
        color: target.color,
      };
      scheduleRender();
      return;
    }

    if (drag.kind === 'move-body') {
      const dx = rawPt.x - drag.startPt.x;
      const dy = rawPt.y - drag.startPt.y;
      if (Math.hypot(dx * iw, dy * ih) * getTotalScale() > 4) {
        drag.moved = true;
      }
      if (!drag.moved) return;
      const list = draftAnnotationsRef.current ?? annotations;
      draftAnnotationsRef.current = list.map((a) => {
        if (a.id !== drag.id) return a;
        if (drag.orig.type === 'text' && a.type === 'text') {
          return {
            ...a,
            pos: { x: clamp01(drag.orig.pos.x + dx), y: clamp01(drag.orig.pos.y + dy) },
            updatedAt: Date.now(),
          };
        }
        if (
          (drag.orig.type === 'line' || drag.orig.type === 'rect') &&
          (a.type === 'line' || a.type === 'rect')
        ) {
          return {
            ...a,
            p1: { x: clamp01(drag.orig.p1.x + dx), y: clamp01(drag.orig.p1.y + dy) },
            p2: { x: clamp01(drag.orig.p2.x + dx), y: clamp01(drag.orig.p2.y + dy) },
            updatedAt: Date.now(),
          };
        }
        return a;
      });
      scheduleRender();
    }
  };

  const finishPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
    }

    const { sx, sy } = screenToLocal(e.clientX, e.clientY);
    const drag = dragRef.current;
    const tap = tapCandidateRef.current;
    dragRef.current = null;
    tapCandidateRef.current = null;
    stateRef.current.snapHint = null;
    stateRef.current.magnifier = null;
    setSnapAxis(null);

    if (!drag) {
      scheduleRender();
      return;
    }

    const isTap =
      tap && Math.hypot(sx - tap.x, sy - tap.y) < 10 && Date.now() - tap.time < 450;
    const { iw, ih } = getImageDims();

    if (drag.kind === 'create-line') {
      const draft = draftAnnotationsRef.current;
      draftAnnotationsRef.current = null;
      const created = draft?.find((a) => a.id === drag.id);
      if (created && created.type === 'line') {
        const pxLen =
          Math.hypot(
            (created.p2.x - created.p1.x) * iw,
            (created.p2.y - created.p1.y) * ih
          ) * getTotalScale();
        if (pxLen >= 20 && draft) {
          onAnnotationsChange(draft, true);
          onSelect(created.id);
          return;
        }
      }
      onSelect(null);
      scheduleRender();
      return;
    }

    if (drag.kind === 'create-rect') {
      const draft = draftAnnotationsRef.current;
      draftAnnotationsRef.current = null;
      const created = draft?.find((a) => a.id === drag.id);
      if (created && created.type === 'rect') {
        const w = Math.abs(created.p2.x - created.p1.x) * iw * getTotalScale();
        const h = Math.abs(created.p2.y - created.p1.y) * ih * getTotalScale();
        if ((w >= 16 || h >= 16) && draft) {
          onAnnotationsChange(draft, true);
          onSelect(created.id);
          return;
        }
      }
      onSelect(null);
      scheduleRender();
      return;
    }

    if (drag.kind === 'move-handle') {
      const draft = draftAnnotationsRef.current;
      draftAnnotationsRef.current = null;
      if (draft) {
        onAnnotationsChange(draft, true);
      }
      return;
    }

    if (drag.kind === 'move-body') {
      const draft = draftAnnotationsRef.current;
      draftAnnotationsRef.current = null;
      if (drag.moved && draft) {
        onAnnotationsChange(draft, true);
        return;
      }
      if (isTap && tap.hitType === 'label') {
        const target = annotations.find((a) => a.id === drag.id);
        if (target && target.type === 'line') {
          if (target.locked) {
            onLockedBlocked('编辑数值');
          } else {
            onEditLineValue(target);
          }
        }
      }
      scheduleRender();
      return;
    }

    if (drag.kind === 'pan' && isTap) {
      if (readOnly) {
        scheduleRender();
        return;
      }
      if (tool === 'text') {
        const norm = screenToImageNorm(sx, sy);
        if (norm.x >= -0.05 && norm.x <= 1.05 && norm.y >= -0.05 && norm.y <= 1.05) {
          onRequestNewText({ x: clamp01(norm.x), y: clamp01(norm.y) });
          return;
        }
      }
      onSelect(null);
    }

    scheduleRender();
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const { sx, sy } = screenToLocal(e.clientX, e.clientY);
    const { vw, vh, zoom, offX, offY } = viewRef.current;
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextZoom = Math.max(0.6, Math.min(8, zoom * factor));
    const ratio = nextZoom / zoom;
    viewRef.current.offX = sx - vw / 2 - (sx - vw / 2 - offX) * ratio;
    viewRef.current.offY = sy - vh / 2 - (sy - vh / 2 - offY) * ratio;
    viewRef.current.zoom = nextZoom;
    setZoomPct(Math.round(nextZoom * 100));
    scheduleRender();
  };

  const selectedAnn = annotations.find((a) => a.id === selectedId) ?? null;
  const isLocked = Boolean(selectedAnn?.locked);

  const handleSetColor = (color: string) => {
    if (!selectedAnn) return;
    if (selectedAnn.locked) {
      onLockedBlocked('修改颜色');
      return;
    }
    const next = annotations.map((a) =>
      a.id === selectedAnn.id ? { ...a, color, updatedAt: Date.now() } : a
    );
    onAnnotationsChange(next, true);
  };

  return (
    <div ref={containerRef} className="relative flex-1 min-h-0 w-full overflow-hidden bg-[#090d12]">
      <canvas
        ref={canvasRef}
        className={`w-full h-full block touch-none ${
          readOnly ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'
        }`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={finishPointer}
        onWheel={handleWheel}
      />

      {/* 顶部居中：选中标注浮动属性条（阅读模式隐藏） */}
      {!readOnly && selectedAnn && (
        <div className="absolute left-1/2 -translate-x-1/2 top-2.5 z-20 max-w-[92%] flex items-center gap-1.5 px-2 py-1.5 rounded-2xl bg-[#10161f]/92 border border-canvas-border shadow-2xl backdrop-blur overflow-x-auto">
          {/* 锁定 / 解锁按钮 */}
          <button
            type="button"
            onClick={() => onToggleLock(selectedAnn.id)}
            className={`h-8 px-2.5 rounded-lg border text-xs font-extrabold flex items-center gap-1 shrink-0 active:scale-95 transition-colors ${
              isLocked
                ? 'bg-amber-400 border-amber-300 text-[#1b1603]'
                : 'bg-canvas-elevated border-canvas-border text-slate-200'
            }`}
            title={isLocked ? '点击解锁以允许修改或删除' : '锁定以防误删、误拖或误测覆盖'}
          >
            {isLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
            <span>{isLocked ? '已锁' : '锁定'}</span>
          </button>

          {/* 颜色快选 */}
          <div
            className={`flex items-center gap-1.5 px-1.5 border-x border-canvas-border shrink-0 ${
              isLocked ? 'opacity-35' : ''
            }`}
          >
            {ANNOTATION_COLORS.map((c) => (
              <button
                key={c.value}
                type="button"
                onClick={() => handleSetColor(c.value)}
                className={`w-5 h-5 rounded-full border-2 transition-transform active:scale-90 ${
                  selectedAnn.color === c.value ? 'border-white scale-110' : 'border-transparent'
                }`}
                style={{ backgroundColor: c.value }}
                title={c.name}
              />
            ))}
          </div>

          {selectedAnn.type === 'line' && (
            <button
              type="button"
              onClick={() => {
                if (isLocked) onLockedBlocked('编辑数值');
                else onEditLineValue(selectedAnn);
              }}
              className={`h-8 px-2 rounded-lg border text-xs font-bold flex items-center gap-1 whitespace-nowrap shrink-0 active:scale-95 ${
                isLocked
                  ? 'bg-canvas-bg border-canvas-border text-slate-500'
                  : 'bg-emerald-500/20 border-emerald-500/45 text-emerald-300'
              }`}
            >
              <Keyboard className="w-3.5 h-3.5" />
              {selectedAnn.valueMm !== null ? `${selectedAnn.valueMm}` : '填数'}
            </button>
          )}

          {selectedAnn.type === 'rect' && (
            <button
              type="button"
              onClick={() => {
                if (isLocked) onLockedBlocked('修改标签');
                else onEditRectLabel(selectedAnn);
              }}
              className={`h-8 px-2 rounded-lg border text-xs font-bold flex items-center gap-1 whitespace-nowrap shrink-0 active:scale-95 ${
                isLocked
                  ? 'bg-canvas-bg border-canvas-border text-slate-500'
                  : 'bg-sky-500/20 border-sky-500/45 text-sky-300'
              }`}
            >
              <Pencil className="w-3.5 h-3.5" />
              {selectedAnn.label || '标签'}
            </button>
          )}

          {selectedAnn.type === 'text' && (
            <button
              type="button"
              onClick={() => {
                if (isLocked) onLockedBlocked('修改文字');
                else onEditText(selectedAnn.id);
              }}
              className={`h-8 px-2 rounded-lg border text-xs font-bold flex items-center gap-1 whitespace-nowrap shrink-0 active:scale-95 ${
                isLocked
                  ? 'bg-canvas-bg border-canvas-border text-slate-500'
                  : 'bg-yellow-400/20 border-yellow-400/45 text-yellow-300'
              }`}
            >
              <Pencil className="w-3.5 h-3.5" />
              改字
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (isLocked) onLockedBlocked('删除');
              else onDeleteSelected();
            }}
            className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 active:scale-95 ${
              isLocked
                ? 'bg-canvas-bg border-canvas-border text-slate-600'
                : 'bg-rose-500/20 border-rose-500/45 text-rose-300'
            }`}
            title={isLocked ? '已锁定，请先解锁' : '删除标注'}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 右上角轻量控制浮标：编辑模式含平移切换；阅读模式仅保留缩放/复位 */}
      <div className={`absolute right-2.5 ${readOnly ? 'top-2.5' : 'top-14'} flex flex-col gap-1.5 z-10`}>
        {!readOnly && (
          <button
            type="button"
            onClick={() => onToolChange(tool === 'select' ? 'line' : 'select')}
            className={`w-10 h-10 rounded-xl border flex items-center justify-center shadow-lg active:scale-95 transition-colors ${
              tool === 'select'
                ? 'bg-emerald-500 border-emerald-400 text-[#052e16]'
                : 'bg-[#121821]/85 border-canvas-border text-slate-200'
            }`}
            title="单指平移/选择模式"
          >
            <Hand className="w-4 h-4" />
          </button>
        )}

        <button
          type="button"
          onClick={resetView}
          className="w-10 h-10 rounded-xl bg-[#121821]/85 border border-canvas-border text-slate-200 flex flex-col items-center justify-center shadow-lg active:scale-95"
          title="复位适配屏幕"
        >
          <Maximize2 className="w-3.5 h-3.5" />
          <span className="text-[9px] font-mono leading-none mt-0.5">{zoomPct}%</span>
        </button>
      </div>

      {/* 水平/垂直自动吸附提示徽章 */}
      {!readOnly && snapAxis && (
        <div
          className={`absolute left-1/2 -translate-x-1/2 ${
            selectedAnn ? 'top-14' : 'top-3'
          } px-3 py-1 rounded-full text-xs font-bold border shadow-lg pointer-events-none z-10 ${
            snapAxis === 'H'
              ? 'bg-sky-500/20 border-sky-400 text-sky-200'
              : 'bg-yellow-400/20 border-yellow-300 text-yellow-200'
          }`}
        >
          {snapAxis === 'H' ? '— 水平已自动拉直' : '| 垂直已自动拉直'}
        </div>
      )}

      {/* 左下角极简单位说明角标 */}
      {hideUnitMm && (
        <div className="pointer-events-none absolute left-2.5 bottom-3 z-10 px-2 py-0.5 rounded-md bg-black/45 border border-white/15 text-[11px] font-bold text-slate-200/90 backdrop-blur-[2px]">
          单位: mm
        </div>
      )}

      {/* 空白引导提示（阅读模式不显示编辑引导） */}
      {!readOnly && annotations.length === 0 && (
        <div className="pointer-events-none absolute left-2.5 bottom-10 px-2.5 py-1 rounded-full bg-black/60 border border-canvas-border text-[10px] text-slate-300 whitespace-nowrap">
          单指{tool === 'line' ? '拖动画线' : tool === 'rect' ? '拖动框选' : tool === 'text' ? '点击加字' : '拖拽平移'} · 双指缩放
        </div>
      )}

      {/* 右下角常驻单手大号两步「开启激光 → 点击测距」拇指操作区（阅读模式隐藏） */}
      {!readOnly && (
        <div className="absolute right-3 bottom-3 z-20 flex flex-col items-end gap-1.5">
          {bleConnected && twoStepRemoteMeasure && laserArmed && (
            <button
              type="button"
              onClick={onTurnLaserOff}
              className="h-8 px-3 rounded-xl bg-black/80 border border-amber-300/60 text-amber-200 text-[11px] font-bold shadow-lg active:scale-95"
            >
              关激光
            </button>
          )}
          <button
            type="button"
            disabled={bleBusy}
            onClick={onLaserMeasureAction}
            className={`h-14 px-4 rounded-2xl border-2 font-extrabold text-sm flex items-center gap-2 shadow-2xl active:scale-95 transition-all ${
              bleBusy
                ? 'bg-amber-500/25 border-amber-400/60 text-amber-200'
                : bleConnected
                ? twoStepRemoteMeasure && laserArmed
                  ? 'bg-amber-400 border-white text-[#1b1603] shadow-[0_0_26px_rgba(250,204,21,0.65)] animate-pulse'
                  : 'bg-emerald-500 border-emerald-300 text-[#052e16] shadow-[0_0_24px_rgba(34,197,94,0.45)]'
                : bleCanReconnect
                ? 'bg-amber-400 border-amber-200 text-[#1b1603] shadow-[0_0_18px_rgba(250,204,21,0.35)]'
                : 'bg-[#111923]/92 border-emerald-500/70 text-emerald-300'
            }`}
          >
            {bleBusy ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>连接中...</span>
              </>
            ) : bleConnected ? (
              twoStepRemoteMeasure && !laserArmed ? (
                <>
                  <Crosshair className="w-5 h-5 stroke-[2.5]" />
                  <span>开启激光</span>
                </>
              ) : twoStepRemoteMeasure && laserArmed ? (
                <>
                  <Crosshair className="w-5 h-5 stroke-[2.8]" />
                  <span>点击测距</span>
                </>
              ) : (
                <>
                  <Crosshair className="w-5 h-5 stroke-[2.5]" />
                  <span>激光测距</span>
                </>
              )
            ) : bleCanReconnect ? (
              <>
                <RefreshCw className="w-5 h-5 stroke-[2.4]" />
                <span>重连测距</span>
              </>
            ) : (
              <>
                <Bluetooth className="w-5 h-5" />
                <span>连测距仪</span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
