import { useRef, useState, useEffect, useMemo, useCallback } from 'react';
import { useRenderParamsStore } from '../store/renderParamsStore';
import { usePreviewUpdater } from '../hooks/usePreviewUpdater';

export function PreviewPane() {
  const webviewRef = useRef<any>(null);
  const [ready, setReady] = useState(false);

  const serverPort = useRenderParamsStore((s) => s.serverPort);

  // URL only depends on serverPort — all other params applied via executeJavaScript
  const previewUrl = useMemo(
    () => `http://localhost:${serverPort}/?mode=preview`,
    [serverPort],
  );

  usePreviewUpdater(webviewRef);

  // Attach dom-ready listener
  const handleRef = useCallback((node: any) => {
    webviewRef.current = node;
    if (node) {
      const onDomReady = () => setReady(true);
      node.addEventListener('dom-ready', onDomReady);
    }
  }, []);

  // Apply current settings immediately when webview becomes ready
  useEffect(() => {
    if (!ready) return;
    const s = useRenderParamsStore.getState();
    const settings = {
      visibleLines: s.visibleLines,
      origFontFamily: s.origFontFamily,
      origFontSize: s.origFontSize,
      origFontWeight: s.origFontWeight,
      transFontFamily: s.transFontFamily,
      transFontSize: s.transFontSize,
      transFontWeight: s.transFontWeight,
      stroke: s.stroke,
      shadow: s.shadow,
    };
    try {
      webviewRef.current?.executeJavaScript(
        `if (window.__amllApplySettings) { window.__amllApplySettings(${JSON.stringify(settings)}); }`,
      );
    } catch (_) { /* ignore */ }
  }, [ready]); // only runs once when webview first loads

  return (
    <div className="flex-1 relative bg-[#0b0b0d] overflow-hidden">
      {!ready && (
        <div className="absolute inset-0 flex items-center justify-center z-10 bg-[#0b0b0d]">
          <div className="text-center space-y-3">
            <div className="w-8 h-8 border-2 border-zinc-700 border-t-blue-500 rounded-full animate-spin mx-auto" />
            <p className="text-xs text-zinc-600">Loading preview...</p>
          </div>
        </div>
      )}

      <webview
        ref={handleRef}
        src={previewUrl}
        // @ts-ignore
        allowtransparency="true"
        style={{ width: '100%', height: '100%', backgroundColor: 'transparent' }}
      />
    </div>
  );
}
