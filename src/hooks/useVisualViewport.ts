import { useEffect, useState } from 'react';

export interface VisualViewportState {
  height: number;
  offsetTop: number;
  isKeyboardOpen: boolean;
}

/**
 * 监听移动端软键盘弹出后的真实可视区域，避免弹窗输入框与按钮被输入法遮挡
 */
export function useVisualViewport(active: boolean): VisualViewportState {
  const [state, setState] = useState<VisualViewportState>(() => ({
    height: typeof window !== 'undefined' ? window.visualViewport?.height ?? window.innerHeight : 800,
    offsetTop: typeof window !== 'undefined' ? window.visualViewport?.offsetTop ?? 0 : 0,
    isKeyboardOpen: false,
  }));

  useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    const vv = window.visualViewport;
    const baseline = window.innerHeight;

    const update = () => {
      const h = vv ? vv.height : window.innerHeight;
      const top = vv ? vv.offsetTop : 0;
      const maxH = Math.max(baseline, window.innerHeight);
      setState({
        height: h,
        offsetTop: top,
        isKeyboardOpen: h < maxH * 0.78,
      });
    };

    update();
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [active]);

  return state;
}
