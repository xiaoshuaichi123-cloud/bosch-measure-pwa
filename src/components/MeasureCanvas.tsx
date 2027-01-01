import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bluetooth,
  Crosshair,
  Hand,
  Keyboard,
  Layers,
  Loader2,
  Lock,
  Maximize2,
  Pencil,
  RefreshCw,
  SlidersHorizontal,
  Unlock,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  applyAngleSnap,
  drawAnnotations,
  hitTestAnnotations,
} from '../services/renderer';
import {
  TRI_SLOT_LABELS,
  getTriClearanceStats,
} from '../utils/clearance';
import {
  ANNOTATION_COLORS,
  createId,
  type Annotation,
  type BleMeasurementEvent,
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
  enableSnapGuide: boolean;
  showMagnifier: boolean;
  hideUnitMm: boolean;
  clearanceToleranceMm: number;
  autoAdvanceToNextEmpty?: boolean;
  activeTriSlot: 0 | 1 | 2;
  onActiveTriSlotChange: (slot: 0 | 1 | 2) => void;
  onToggleTriMode: (lineId: string) => void;
  onEditTriSlot: (line: LineAnnotation, slot: 0 | 1 | 2) => void;
  voiceEnabled: boolean;
  onToggleVoice: () => void;
  recentMinMax: BleMeasurementEvent | null;
  onApplyMinMaxValue: (mm: number) => void;
  onDismissMinMax: () => void;
  readOnly?: boolean;
  bleConnected: boolean;
  bleCanReconnect: boolean;
  bleBusy: boolean;
  laserArmed: boolean;
  twoStepRemoteMeasure: boolean;
  deductBodyOnce: boolean;
  bodyLengthMm: number;
  onToggleDeductBodyOnce: () => void;
  deductFabPos: { xPct: number; yPct: number };
  onDeductFabPosChange: (pos: { xPct: number; yPct: number }) => void;
  laserFabPos: { xPct: number; yPct: number };
  onLaserFabPosChange: (pos: { xPct: number; yPct: number }) => void;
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

function clampFabPct(xPct: number, yPct: number): { xPct: number; yPct: number } {
  return {
    xPct: Math.max(0.08, Math.min(0.92, xPct)),
    yPct: Math.max(0.1, Math.min(0.91, yPct)),
  };
}

function clampDeductFabPct(xPct: number, yPct: number): { xPct: number; yPct: number } {
  return {
    xPct: Math.max(0.12, Math.min(0.88, xPct)),
    yPct: Math.max(0.1, Math.min(0.91, yPct)),
  };
}

const AUTO_HIDE_MS = 3500;

export function MeasureCanvas({
  imageBlob,
  imageWidth,
  imageHeight,
  annotations,
  selectedId,
  tool,
  defaultColor,
  snapAngleDeg,
  enableSnapGuide,
  showMagnifier,
  hideUnitMm,
  clearanceToleranceMm,
  autoAdvanceToNextEmpty = false,
  activeTriSlot,
  onActiveTriSlotChange,
  onToggleTriMode,
  onEditTriSlot,
  voiceEnabled,
  onToggleVoice,
  recentMinMax,
  onApplyMinMaxValue,
  onDismissMinMax,
  readOnly = false,
  bleConnected,
  bleCanReconnect,
  bleBusy,
  laserArmed,
  twoStepRemoteMeasure,
  deductBodyOnce,
  bodyLengthMm,
  onToggleDeductBodyOnce,
  deductFabPos,
  onDeductFabPosChange,
  laserFabPos,
  onLaserFabPosChange,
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
}: MeasureCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [imgLoaded, setImgLoaded] = useState(false);

  const viewRef = useRef({ zoom: 1, offX: 0, offY: 0, vw: 1, vh: 1, fitScale: 1 });
  const [zoomPct, setZoomPct] = useState(100);
  const [snapAxis, setSnapAxis] = useState<'H' | 'V' | null>(null);

  // 自动隐藏浮动 UI 控制（颜色/锁定胶囊 + 右侧迷你按钮）
  const [hudVisible, setHudVisible] = useState(true);
  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  const hideTimerRef = useRef<number | null>(null);

  // 可拖动圆形激光测距按钮状态
  const [fabPos, setFabPos] = useState(() => clampFabPct(laserFabPos.xPct, laserFabPos.yPct));
  const [fabDragging, setFabDragging] = useState(false);
  const fabDragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startXPct: number;
    startYPct: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    if (!fabDragging) {
      setFabPos(clampFabPct(laserFabPos.xPct, laserFabPos.yPct));
    }
  }, [laserFabPos.xPct, laserFabPos.yPct, fabDragging]);

  // 可拖动透明「单次扣除机身长度」悬浮按钮状态
  const [deductPos, setDeductPos] = useState(() =>
    clampDeductFabPct(deductFabPos.xPct, deductFabPos.yPct)
  );
  const [deductDragging, setDeductDragging] = useState(false);
  const deductDragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startXPct: number;
    startYPct: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    if (!deductDragging) {
      setDeductPos(clampDeductFabPct(deductFabPos.xPct, deductFabPos.yPct));
    }
  }, [deductFabPos.xPct, deductFabPos.yPct, deductDragging]);

  const bumpHud = useCallback((keepOpen = false) => {
    setHudVisible(true);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (!keepOpen) {
      hideTimerRef.current = window.setTimeout(() => {
        setHudVisible(false);
        setColorPickerOpen(false);
        hideTimerRef.current = null;
      }, AUTO_HIDE_MS);
    }
  }, []);

  const hideHudNow = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    setHudVisible(false);
    setColorPickerOpen(false);
  }, []);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, []);

  // 每次选中新标注时短暂显现属性胶囊，3.5s 无操作自动隐藏
  useEffect(() => {
    setColorPickerOpen(false);
    if (selectedId && !readOnly) {
      bumpHud(false);
    }
  }, [selectedId, readOnly, bumpHud]);

  const nextAutoTargetId =
    !readOnly && autoAdvanceToNextEmpty
      ? annotations.find(
          (a) =>
            a.type === 'line' &&
            a.id !== selectedId &&
            !a.locked &&
            a.valueMm === null
        )?.id ?? null
      : null;

  const focusRippleStartRef = useRef<number | null>(null);
  const prevSelectedIdRef = useRef<string | null>(null);

  const stateRef = useRef({
    annotations,
    selectedId,
    nextAutoTargetId,
    snapHint: null as { axis: 'H' | 'V'; anchor: Point } | null,
    magnifier: null as { screenX: number; screenY: number; pt: Point; color: string } | null,
    showMagnifier,
    hideUnitMm,
    clearanceToleranceMm,
    readOnly,
  });
  stateRef.current.annotations = annotations;
  stateRef.current.selectedId = selectedId;
  stateRef.current.nextAutoTargetId = nextAutoTargetId;
  stateRef.current.showMagnifier = showMagnifier;
  stateRef.current.hideUnitMm = hideUnitMm;
  stateRef.current.clearanceToleranceMm = clearanceToleranceMm;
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
    const fitScale = Math.min((vw * 0.98) / iw, (vh * 0.98) / ih);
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

    const now = performance.now();
    const pulsePhase = 0.5 + 0.5 * Math.sin(now / 260);
    let focusRippleProgress: number | null = null;
    if (focusRippleStartRef.current !== null && !stateRef.current.readOnly) {
      const elapsed = now - focusRippleStartRef.current;
      if (elapsed >= 0 && elapsed < 850) {
        focusRippleProgress = elapsed / 850;
      } else if (elapsed >= 850) {
        focusRippleStartRef.current = null;
      }
    }

    const listToDraw = draftAnnotationsRef.current ?? stateRef.current.annotations;
    drawAnnotations(ctx, iw, ih, listToDraw, {
      mode: 'viewport',
      selectedId: stateRef.current.readOnly ? null : stateRef.current.selectedId,
      nextAutoTargetId: stateRef.current.readOnly ? null : stateRef.current.nextAutoTargetId,
      pulsePhase,
      focusRippleProgress,
      scale: totalScale,
      snapHint: stateRef.current.readOnly ? null : stateRef.current.snapHint,
      hideUnitMm: stateRef.current.hideUnitMm,
      hideLockIcons: stateRef.current.readOnly,
      clearanceToleranceMm: stateRef.current.clearanceToleranceMm,
    });

    ctx.restore();

    // 2.5x 局部放大镜 + 精准十字准星
    const mag = stateRef.current.magnifier;
    if (mag && stateRef.current.showMagnifier && img && img.complete) {
      const radius = 56;
      const loupeZoom = 2.5;
      const cx = mag.screenX > vw / 2 ? radius + 12 : vw - radius - 12;
      const cy = radius + 48;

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
        nextAutoTargetId: stateRef.current.nextAutoTargetId,
        pulsePhase,
        disableDimming: true,
        scale: magScale,
        snapHint: stateRef.current.snapHint,
        hideUnitMm: stateRef.current.hideUnitMm,
        clearanceToleranceMm: stateRef.current.clearanceToleranceMm,
      });
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = mag.color;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(cx - 15, cy);
      ctx.lineTo(cx - 4, cy);
      ctx.moveTo(cx + 4, cy);
      ctx.lineTo(cx + 15, cy);
      ctx.moveTo(cx, cy - 15);
      ctx.lineTo(cx, cy - 4);
      ctx.moveTo(cx, cy + 4);
      ctx.lineTo(cx, cy + 15);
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
  }, [
    annotations,
    selectedId,
    nextAutoTargetId,
    showMagnifier,
    hideUnitMm,
    clearanceToleranceMm,
    readOnly,
    imgLoaded,
    scheduleRender,
  ]);

  // 切选或自动跳选到新标线时触发 850ms 到达波纹；选中未锁定空线时持续轻呼吸提示，其余静止零耗电
  useEffect(() => {
    if (readOnly) {
      focusRippleStartRef.current = null;
      prevSelectedIdRef.current = selectedId;
      return;
    }
    if (selectedId && selectedId !== prevSelectedIdRef.current) {
      focusRippleStartRef.current = performance.now();
    } else if (!selectedId) {
      focusRippleStartRef.current = null;
    }
    prevSelectedIdRef.current = selectedId;
  }, [selectedId, readOnly]);

  const selectedIsActiveEmptyLine =
    !readOnly &&
    Boolean(selectedId) &&
    annotations.some(
      (a) => a.id === selectedId && a.type === 'line' && !a.locked && a.valueMm === null
    );

  useEffect(() => {
    if (readOnly || !selectedId) return;
    let rafId: number | null = null;
    let cancelled = false;

    const tick = () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        rafId = null;
        return;
      }
      render();
      const hasRipple =
        focusRippleStartRef.current !== null &&
        performance.now() - focusRippleStartRef.current < 850;
      if (selectedIsActiveEmptyLine || hasRipple) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && rafId === null && selectedIsActiveEmptyLine) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [readOnly, selectedId, selectedIsActiveEmptyLine, render]);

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
    bumpHud(false);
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
    hideHudNow();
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
      hideUnitMm,
      clearanceToleranceMm
    );

    tapCandidateRef.current = {
      x: sx,
      y: sy,
      time: Date.now(),
      hitId: hit.type !== 'none' ? hit.id : null,
      hitType: hit.type,
    };

    if (hit.type === 'handle') {
      const target = annotations.find((a) => a.id === hit.id);
      if (target && (target.type === 'line' || target.type === 'rect')) {
        onSelect(target.id);
        if (target.locked) {
          onLockedBlocked('拖动位置');
          bumpHud(false);
          return;
        }
        hideHudNow();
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

    if (hit.type === 'label' || hit.type === 'body') {
      const target = annotations.find((a) => a.id === hit.id);
      if (target) {
        onSelect(target.id);
        bumpHud(false);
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

    if (tool === 'line') {
      hideHudNow();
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
      hideHudNow();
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
      if (Math.hypot(sx - drag.startX, sy - drag.startY) > 6) {
        hideHudNow();
      }
      viewRef.current.offX = drag.startOffX + (sx - drag.startX);
      viewRef.current.offY = drag.startOffY + (sy - drag.startY);
      scheduleRender();
      return;
    }

    const { iw, ih } = getImageDims();
    const rawPt = screenToImageNorm(sx, sy);
    const clampedPt = { x: clamp01(rawPt.x), y: clamp01(rawPt.y) };

    if (drag.kind === 'create-line') {
      const snapped = enableSnapGuide
        ? applyAngleSnap(drag.anchor, clampedPt, iw, ih, snapAngleDeg)
        : { point: clampedPt, axis: null as 'H' | 'V' | null };
      const list = draftAnnotationsRef.current ?? annotations;
      draftAnnotationsRef.current = list.map((a) =>
        a.id === drag.id && a.type === 'line' ? { ...a, p2: snapped.point } : a
      );
      stateRef.current.snapHint =
        enableSnapGuide && snapped.axis ? { axis: snapped.axis, anchor: drag.anchor } : null;
      setSnapAxis(enableSnapGuide ? snapped.axis : null);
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
        const snapped = enableSnapGuide
          ? applyAngleSnap(drag.anchor, clampedPt, iw, ih, snapAngleDeg)
          : { point: clampedPt, axis: null as 'H' | 'V' | null };
        nextPt = snapped.point;
        stateRef.current.snapHint =
          enableSnapGuide && snapped.axis ? { axis: snapped.axis, anchor: drag.anchor } : null;
        setSnapAxis(enableSnapGuide ? snapped.axis : null);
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
        hideHudNow();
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
          bumpHud(false);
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
          bumpHud(false);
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
      bumpHud(false);
      return;
    }

    if (drag.kind === 'move-body') {
      const draft = draftAnnotationsRef.current;
      draftAnnotationsRef.current = null;
      if (drag.moved && draft) {
        onAnnotationsChange(draft, true);
        bumpHud(false);
        return;
      }
      if (isTap && tap.hitType === 'label') {
        const target = annotations.find((a) => a.id === drag.id);
        if (target && target.type === 'line') {
          if (target.locked) {
            onLockedBlocked('编辑数值');
          } else {
            e.preventDefault();
            onEditLineValue(target);
          }
        }
      }
      bumpHud(false);
      scheduleRender();
      return;
    }

    if (drag.kind === 'pan' && isTap) {
      if (readOnly) {
        bumpHud(false);
        scheduleRender();
        return;
      }
      if (tool === 'text') {
        const norm = screenToImageNorm(sx, sy);
        if (norm.x >= -0.05 && norm.x <= 1.05 && norm.y >= -0.05 && norm.y <= 1.05) {
          e.preventDefault();
          onRequestNewText({ x: clamp01(norm.x), y: clamp01(norm.y) });
          return;
        }
      }
      setColorPickerOpen(false);
      onSelect(null);
      bumpHud(false);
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
    bumpHud(false);
    scheduleRender();
  };

  // 可拖动圆形激光测距按钮手势
  const handleFabPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    fabDragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startXPct: fabPos.xPct,
      startYPct: fabPos.yPct,
      moved: false,
    };
  };

  const handleFabPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = fabDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(dx, dy) > 6) {
      drag.moved = true;
      setFabDragging(true);
    }
    if (!drag.moved) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    setFabPos(
      clampFabPct(
        drag.startXPct + dx / rect.width,
        drag.startYPct + dy / rect.height
      )
    );
  };

  const handleFabPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = fabDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    fabDragRef.current = null;
    if (drag.moved) {
      setFabDragging(false);
      const rect = containerRef.current?.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) {
        const finalPos = clampFabPct(
          drag.startXPct + (e.clientX - drag.startClientX) / rect.width,
          drag.startYPct + (e.clientY - drag.startClientY) / rect.height
        );
        setFabPos(finalPos);
        onLaserFabPosChange(finalPos);
      }
      return;
    }
    if (!bleBusy) {
      onLaserMeasureAction();
    }
  };

  // 可拖动透明「单次扣除机身长度」悬浮按钮手势
  const handleDeductPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    deductDragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startXPct: deductPos.xPct,
      startYPct: deductPos.yPct,
      moved: false,
    };
  };

  const handleDeductPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = deductDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(dx, dy) > 6) {
      drag.moved = true;
      setDeductDragging(true);
    }
    if (!drag.moved) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    setDeductPos(
      clampDeductFabPct(
        drag.startXPct + dx / rect.width,
        drag.startYPct + dy / rect.height
      )
    );
  };

  const handleDeductPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = deductDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    deductDragRef.current = null;
    if (drag.moved) {
      setDeductDragging(false);
      const rect = containerRef.current?.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) {
        const finalPos = clampDeductFabPct(
          drag.startXPct + (e.clientX - drag.startClientX) / rect.width,
          drag.startYPct + (e.clientY - drag.startClientY) / rect.height
        );
        setDeductPos(finalPos);
        onDeductFabPosChange(finalPos);
      }
      return;
    }
    onToggleDeductBodyOnce();
  };

  const selectedAnn = annotations.find((a) => a.id === selectedId) ?? null;
  const isLocked = Boolean(selectedAnn?.locked);
  const selectedTriStats =
    selectedAnn?.type === 'line' && selectedAnn.triClearance
      ? getTriClearanceStats(selectedAnn.triClearance, clearanceToleranceMm)
      : null;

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
    setColorPickerOpen(false);
    bumpHud(false);
  };

  const isArmed = bleConnected && twoStepRemoteMeasure && laserArmed;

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

      {/* 顶部居中：常驻三段净空连测操作条 + 极紧凑自动隐藏属性胶囊 */}
      {!readOnly && selectedAnn && (
        <div className="absolute left-1/2 -translate-x-1/2 top-2 z-20 flex flex-col items-center gap-1.5 max-w-[94vw]">
          {selectedAnn.type === 'line' && selectedTriStats && (
            <div className="flex items-center gap-1 px-1.5 py-1 rounded-full bg-[#0e141d]/92 border border-sky-400/45 shadow-xl backdrop-blur-md">
              {([0, 1, 2] as const).map((slot) => {
                const isActive = activeTriSlot === slot;
                const val = selectedTriStats.samples[slot];
                return (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => {
                      if (isLocked) {
                        onLockedBlocked('编辑三段测值');
                        return;
                      }
                      if (isActive) {
                        onEditTriSlot(selectedAnn, slot);
                      } else {
                        onActiveTriSlotChange(slot);
                      }
                    }}
                    className={`h-7 px-2 rounded-full border text-[11px] font-bold flex items-center gap-0.5 active:scale-95 transition-colors ${
                      isActive
                        ? 'bg-emerald-500/30 border-emerald-400 text-emerald-200'
                        : 'bg-white/5 border-white/15 text-slate-300'
                    }`}
                    title={isActive ? `点击手动修改「${TRI_SLOT_LABELS[slot]}」段` : `切换到「${TRI_SLOT_LABELS[slot]}」段接收测距`}
                  >
                    <span>{TRI_SLOT_LABELS[slot]}</span>
                    <span className="font-mono text-[10px]">{val !== null ? val : '-'}</span>
                  </button>
                );
              })}

              {selectedTriStats.spreadMm !== null ? (
                <span
                  className={`h-7 px-2 rounded-full text-[10px] font-extrabold font-mono flex items-center gap-0.5 shrink-0 ${
                    selectedTriStats.isOverTolerance
                      ? 'bg-rose-500/30 border border-rose-400/70 text-rose-200'
                      : 'bg-sky-500/20 border border-sky-400/45 text-sky-200'
                  }`}
                >
                  {selectedTriStats.isOverTolerance && <AlertTriangle className="w-3 h-3" />}
                  差{selectedTriStats.spreadMm}
                </span>
              ) : (
                <span className="h-7 px-1.5 flex items-center text-[10px] font-mono text-slate-400 shrink-0">
                  {selectedTriStats.filledCount}/3
                </span>
              )}
            </div>
          )}

          <div
            className={`flex flex-col items-center gap-1.5 transition-opacity duration-300 ${
              hudVisible || colorPickerOpen
                ? 'opacity-100'
                : 'opacity-0 pointer-events-none'
            }`}
          >
            <div className="flex items-center gap-1 px-1.5 py-1 rounded-full bg-[#0e141d]/82 border border-white/15 shadow-xl backdrop-blur-md">
              <button
                type="button"
                onClick={() => {
                  onToggleLock(selectedAnn.id);
                  bumpHud(false);
                }}
                className={`h-7 px-2 rounded-full text-[11px] font-bold flex items-center gap-1 active:scale-95 transition-colors ${
                  isLocked
                    ? 'bg-amber-400 text-[#1b1603]'
                    : 'bg-white/10 text-slate-200'
                }`}
                title={isLocked ? '点击解锁' : '锁定防误操作'}
              >
                {isLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                <span>{isLocked ? '已锁' : '锁'}</span>
              </button>

              {/* 单色圆点按钮（点开才展开 5 色，极大减少遮挡） */}
              <button
                type="button"
                onClick={() => {
                  if (isLocked) {
                    onLockedBlocked('修改颜色');
                    return;
                  }
                  const nextOpen = !colorPickerOpen;
                  setColorPickerOpen(nextOpen);
                  bumpHud(nextOpen);
                }}
                className={`w-7 h-7 rounded-full flex items-center justify-center bg-white/10 active:scale-95 ${
                  isLocked ? 'opacity-40' : ''
                }`}
                title="切换标注颜色"
              >
                <span
                  className="w-4 h-4 rounded-full border border-white/80"
                  style={{ backgroundColor: selectedAnn.color }}
                />
              </button>

              {selectedAnn.type === 'line' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      if (isLocked) onLockedBlocked('切换三段模式');
                      else {
                        onToggleTriMode(selectedAnn.id);
                        bumpHud(false);
                      }
                    }}
                    className={`h-7 px-2 rounded-full text-[11px] font-bold flex items-center gap-1 active:scale-95 ${
                      isLocked
                        ? 'bg-white/5 text-slate-500'
                        : selectedAnn.triClearance
                        ? 'bg-sky-500/30 border border-sky-400/60 text-sky-200'
                        : 'bg-white/10 text-slate-200'
                    }`}
                    title={selectedAnn.triClearance ? '关闭三段净空校验' : '开启三段净空校验（上/中/下取最小）'}
                  >
                    <Layers className="w-3 h-3" />
                    <span>三段</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (isLocked) onLockedBlocked('编辑数值');
                      else onEditLineValue(selectedAnn);
                    }}
                    className={`h-7 px-2 rounded-full text-[11px] font-bold flex items-center gap-1 active:scale-95 ${
                      isLocked
                        ? 'bg-white/5 text-slate-500'
                        : selectedAnn.source === 'manual' &&
                          selectedAnn.stepAdjusted &&
                          selectedAnn.valueMm !== null
                        ? 'bg-red-500/25 border border-red-400/60 text-red-300'
                        : 'bg-emerald-500/25 text-emerald-200'
                    }`}
                  >
                    <Keyboard className="w-3 h-3" />
                    <span>{selectedAnn.valueMm !== null ? selectedAnn.valueMm : '填数'}</span>
                  </button>
                </>
              )}

              {selectedAnn.type === 'rect' && (
                <button
                  type="button"
                  onClick={() => {
                    if (isLocked) onLockedBlocked('修改标签');
                    else onEditRectLabel(selectedAnn);
                  }}
                  className={`h-7 px-2 rounded-full text-[11px] font-bold flex items-center gap-1 active:scale-95 ${
                    isLocked ? 'bg-white/5 text-slate-500' : 'bg-sky-500/25 text-sky-200'
                  }`}
                >
                  <Pencil className="w-3 h-3" />
                  <span>{selectedAnn.label || '标签'}</span>
                </button>
              )}

              {selectedAnn.type === 'text' && (
                <button
                  type="button"
                  onClick={() => {
                    if (isLocked) onLockedBlocked('修改文字');
                    else onEditText(selectedAnn.id);
                  }}
                  className={`h-7 px-2 rounded-full text-[11px] font-bold flex items-center gap-1 active:scale-95 ${
                    isLocked ? 'bg-white/5 text-slate-500' : 'bg-yellow-400/25 text-yellow-200'
                  }`}
                >
                  <Pencil className="w-3 h-3" />
                  <span>改字</span>
                </button>
              )}
            </div>

            {/* 展开的 5 色小圆点面板 */}
            {colorPickerOpen && !isLocked && (
              <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-full bg-[#0e141d]/90 border border-white/15 shadow-xl backdrop-blur-md">
                {ANNOTATION_COLORS.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    onClick={() => handleSetColor(c.value)}
                    className={`w-6 h-6 rounded-full border-2 transition-transform active:scale-90 ${
                      selectedAnn.color === c.value ? 'border-white scale-110' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: c.value }}
                    title={c.name}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 右上角自动隐藏迷你控制浮标（平移 / 语音 / 缩放复位） */}
      <div
        className={`absolute right-2 top-2 flex flex-col gap-1.5 z-10 transition-opacity duration-300 ${
          hudVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {!readOnly && (
          <>
            <button
              type="button"
              onClick={() => {
                onToolChange(tool === 'select' ? 'line' : 'select');
                bumpHud(false);
              }}
              className={`w-8 h-8 rounded-full border flex items-center justify-center shadow-lg active:scale-95 backdrop-blur-md ${
                tool === 'select'
                  ? 'bg-emerald-500/90 border-emerald-300 text-[#052e16]'
                  : 'bg-[#0e141d]/75 border-white/15 text-slate-200'
              }`}
              title="单指平移/选择"
            >
              <Hand className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                onToggleVoice();
                bumpHud(false);
              }}
              className={`w-8 h-8 rounded-full border flex items-center justify-center shadow-lg active:scale-95 backdrop-blur-md ${
                voiceEnabled
                  ? 'bg-emerald-500/25 border-emerald-400/70 text-emerald-300'
                  : 'bg-[#0e141d]/75 border-white/15 text-slate-400'
              }`}
              title={voiceEnabled ? '关闭纯数字语音播报' : '开启纯数字语音播报'}
            >
              {voiceEnabled ? (
                <Volume2 className="w-3.5 h-3.5" />
              ) : (
                <VolumeX className="w-3.5 h-3.5" />
              )}
            </button>
          </>
        )}

        <button
          type="button"
          onClick={resetView}
          className="w-8 h-8 rounded-full bg-[#0e141d]/75 border border-white/15 text-slate-200 flex flex-col items-center justify-center shadow-lg active:scale-95 backdrop-blur-md"
          title="复位适配屏幕"
        >
          <Maximize2 className="w-3 h-3" />
          <span className="text-[7px] font-mono leading-none mt-0.5">{zoomPct}%</span>
        </button>
      </div>

      {/* 浮标隐藏时右上角极简半透明唤出微点 */}
      {!hudVisible && (
        <button
          type="button"
          onClick={() => bumpHud(false)}
          className="absolute right-2 top-2 z-10 w-7 h-7 rounded-full bg-black/35 border border-white/15 text-white/70 flex items-center justify-center active:scale-95"
          title="显示画板工具"
          aria-label="显示画板工具"
        >
          <SlidersHorizontal className="w-3 h-3" />
        </button>
      )}

      {/* 水平/垂直自动吸附提示徽章（默认关闭，仅用户手动开启时显示） */}
      {!readOnly && enableSnapGuide && snapAxis && (
        <div
          className={`absolute left-1/2 -translate-x-1/2 top-11 px-2.5 py-0.5 rounded-full text-[11px] font-bold border shadow-lg pointer-events-none z-10 ${
            snapAxis === 'H'
              ? 'bg-sky-500/20 border-sky-400 text-sky-200'
              : 'bg-yellow-400/20 border-yellow-300 text-yellow-200'
          }`}
        >
          {snapAxis === 'H' ? '— 水平已拉直' : '| 垂直已拉直'}
        </div>
      )}

      {/* 左下角：Min/Max 连续帧快捷选值胶囊（独立固定位置） */}
      {!readOnly &&
        recentMinMax &&
        recentMinMax.minMm !== undefined &&
        recentMinMax.maxMm !== undefined && (
          <div className="absolute left-2 bottom-9 z-20 flex items-center gap-1 px-2 py-1 rounded-full bg-[#0e141d]/92 border border-sky-400/50 shadow-xl backdrop-blur-md">
            <span className="text-[10px] font-bold text-sky-300 mr-0.5">极值</span>
            <button
              type="button"
              onClick={() => onApplyMinMaxValue(recentMinMax.minMm as number)}
              className="h-6 px-2 rounded-full bg-emerald-500/25 border border-emerald-400/55 font-mono text-[10px] font-extrabold text-emerald-200 active:scale-95"
            >
              最小 {recentMinMax.minMm}
            </button>
            <button
              type="button"
              onClick={() => onApplyMinMaxValue(recentMinMax.maxMm as number)}
              className="h-6 px-2 rounded-full bg-amber-500/20 border border-amber-400/55 font-mono text-[10px] font-extrabold text-amber-200 active:scale-95"
            >
              最大 {recentMinMax.maxMm}
            </button>
            <button
              type="button"
              onClick={onDismissMinMax}
              className="w-5 h-5 rounded-full text-slate-400 flex items-center justify-center"
              aria-label="关闭极值提示"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

      {/* 可自由拖动悬停的高透明「单次扣除机身长度」警示悬浮按钮 */}
      {!readOnly && (
        <button
          type="button"
          aria-pressed={deductBodyOnce}
          onPointerDown={handleDeductPointerDown}
          onPointerMove={handleDeductPointerMove}
          onPointerUp={handleDeductPointerUp}
          onPointerCancel={handleDeductPointerUp}
          style={{
            left: `${deductPos.xPct * 100}%`,
            top: `${deductPos.yPct * 100}%`,
          }}
          className={`absolute z-20 -translate-x-1/2 -translate-y-1/2 h-11 px-2.5 rounded-full border-2 flex items-center gap-1.5 shadow-lg touch-none select-none backdrop-blur-[2px] whitespace-nowrap transition-all ${
            deductDragging ? 'scale-110 opacity-95' : 'active:scale-90'
          } ${
            deductBodyOnce
              ? 'bg-red-600/45 border-yellow-300/95 text-white shadow-[0_0_24px_rgba(239,68,68,0.6)] ring-2 ring-red-400/70 animate-pulse'
              : 'bg-amber-500/18 border-amber-400/75 text-amber-200 shadow-[0_0_12px_rgba(245,158,11,0.22)]'
          }`}
          title={
            deductBodyOnce
              ? `已开启：仅下一次测量自动扣除机身长度 ${bodyLengthMm}mm，再点取消（可拖动调整位置）`
              : `单次扣除机身长度：仅下一次测量减去 ${bodyLengthMm}mm（可拖动调整位置）`
          }
          aria-label={
            deductBodyOnce
              ? `已选中单次扣除机身长度 ${bodyLengthMm} 毫米，再点取消`
              : `单次扣除机身长度 ${bodyLengthMm} 毫米`
          }
        >
          {/* 定制图标：左侧虚线被扣除机身 + 中间粗实线前基准面 + 右侧激光测距箭头 */}
          <svg
            viewBox="0 0 24 24"
            className="w-5 h-5 shrink-0"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="2"
              y="8"
              width="8"
              height="8"
              rx="1.5"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeDasharray="2 1.6"
              opacity="0.85"
            />
            <line
              x1="3.4"
              y1="14.6"
              x2="8.6"
              y2="9.4"
              stroke={deductBodyOnce ? '#fef08a' : '#f87171'}
              strokeWidth="2"
              strokeLinecap="round"
            />
            <line
              x1="12"
              y1="4"
              x2="12"
              y2="20"
              stroke={deductBodyOnce ? '#fef08a' : '#fbbf24'}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <line
              x1="13.5"
              y1="12"
              x2="21.5"
              y2="12"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <polyline
              points="18.2,8.8 21.6,12 18.2,15.2"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>

          {deductBodyOnce ? (
            <span className="flex items-center gap-1 leading-none">
              <AlertTriangle className="w-3.5 h-3.5 text-yellow-200 shrink-0" />
              <span className="text-[11px] font-extrabold tracking-tight">
                扣机身
              </span>
              <span className="font-mono text-xs font-black text-yellow-200">
                -{bodyLengthMm}
              </span>
              <X className="w-3.5 h-3.5 text-yellow-100 shrink-0" />
            </span>
          ) : (
            <span className="flex items-center gap-1 leading-none">
              <span className="text-[11px] font-extrabold tracking-tight">
                扣机身
              </span>
              <span className="font-mono text-xs font-black text-amber-300">
                -{bodyLengthMm}
              </span>
            </span>
          )}
        </button>
      )}

      {/* 左下角极简单位说明角标 */}
      {hideUnitMm && (
        <div className="pointer-events-none absolute left-2 bottom-2 z-10 px-1.5 py-0.5 rounded bg-black/40 border border-white/10 text-[10px] font-bold text-slate-200/85">
          单位: mm
        </div>
      )}

      {/* 可自由拖动的放大高透明圆形「开启激光 → 点击测距」盲操按钮（68px） */}
      {!readOnly && (
        <div
          className="absolute z-20 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-1.5"
          style={{
            left: `${fabPos.xPct * 100}%`,
            top: `${fabPos.yPct * 100}%`,
          }}
        >
          {isArmed && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onTurnLaserOff();
              }}
              className="w-7 h-7 rounded-full bg-black/45 border border-amber-300/65 text-amber-200 flex items-center justify-center shadow-md backdrop-blur-[2px] active:scale-90"
              title="关激光"
              aria-label="关激光"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onPointerDown={handleFabPointerDown}
            onPointerMove={handleFabPointerMove}
            onPointerUp={handleFabPointerUp}
            onPointerCancel={handleFabPointerUp}
            className={`w-[68px] h-[68px] rounded-full border-2 flex items-center justify-center shadow-lg touch-none select-none backdrop-blur-[2px] transition-all ${
              fabDragging ? 'scale-110 opacity-95' : 'active:scale-90'
            } ${
              bleBusy
                ? 'bg-amber-500/20 border-amber-300/80 text-amber-200'
                : isArmed
                ? 'bg-amber-400/28 border-amber-300/95 text-amber-200 shadow-[0_0_24px_rgba(250,204,21,0.45)] animate-pulse'
                : bleConnected
                ? 'bg-emerald-500/20 border-emerald-400/75 text-emerald-300 shadow-[0_0_14px_rgba(34,197,94,0.28)]'
                : bleCanReconnect
                ? 'bg-amber-400/22 border-amber-300/75 text-amber-200'
                : 'bg-[#0b0f14]/35 border-emerald-400/60 text-emerald-300/90'
            }`}
            title={
              bleConnected
                ? twoStepRemoteMeasure
                  ? isArmed
                    ? '点击测距（可拖动调整位置）'
                    : '点击开启激光（可拖动调整位置）'
                  : '点击测距（可拖动调整位置）'
                : bleCanReconnect
                ? '点击重连测距仪（可拖动）'
                : '点击连接测距仪（可拖动）'
            }
            aria-label="激光测距"
          >
            {bleBusy ? (
              <Loader2 className="w-7 h-7 animate-spin" />
            ) : bleConnected ? (
              <Crosshair className={`w-7 h-7 ${isArmed ? 'stroke-[2.5]' : 'stroke-[2.2]'}`} />
            ) : bleCanReconnect ? (
              <RefreshCw className="w-7 h-7 stroke-[2.2]" />
            ) : (
              <Bluetooth className="w-7 h-7" />
            )}
          </button>
        </div>
      )}
    </div>
  );
}
