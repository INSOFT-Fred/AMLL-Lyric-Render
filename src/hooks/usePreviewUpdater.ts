import { useEffect, useRef } from 'react';
import { useRenderParamsStore } from '../store/renderParamsStore';
import type { PreviewSettings } from '../lib/types';

export function usePreviewUpdater(webviewRef: React.RefObject<any>) {
  const params = useRenderParamsStore((s) => ({
    visibleLines: s.visibleLines,
    origFontFamily: s.origFontFamily,
    origFontSize: s.origFontSize,
    origFontWeight: s.origFontWeight,
    transFontFamily: s.transFontFamily,
    transFontSize: s.transFontSize,
    transFontWeight: s.transFontWeight,
    stroke: s.stroke,
    shadow: s.shadow,
  }));

  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevRef = useRef<string>('');

  useEffect(() => {
    const serialized = JSON.stringify(params);
    if (serialized === prevRef.current) return;
    prevRef.current = serialized;

    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => {
      const webview = webviewRef.current;
      if (!webview) return;
      try {
        const js = `
          if (window.__amllApplySettings) {
            window.__amllApplySettings(${serialized});
          }
        `;
        webview.executeJavaScript(js);
      } catch (_) {
        // webview not loaded yet
      }
    }, 300);

    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, [params, webviewRef]);
}
