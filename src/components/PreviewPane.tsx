import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Slider from '@radix-ui/react-slider';
import { useAppStore } from '../store/appStore';
import { buildPreviewUrl, formatTimeMs } from '../lib/previewUrl';
import type { PreviewState } from '../lib/types';

type PreviewStatus = 'waiting-server' | 'loading' | 'ready' | 'failed';

/** Electron <webview> 元素（仅声明用到的方法） */
interface WebviewElement extends HTMLElement {
  executeJavaScript: (code: string) => Promise<any>;
  reload: () => void;
  addEventListener: HTMLElement['addEventListener'];
}

export function PreviewPane() {
  const serverRunning = useAppStore((s) => s.serverRunning);
  const params = useAppStore((s) => s.params);
  const renderStatus = useAppStore((s) => s.renderStatus);

  const targetUrl = useMemo(() => buildPreviewUrl(params), [params]);
  const [activeUrl, setActiveUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<PreviewStatus>('waiting-server');
  const [transport, setTransport] = useState<PreviewState | null>(null);
  const [scale, setScale] = useState(1);

  const webviewRef = useRef<WebviewElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  // 每次导航自增，作废旧的就绪轮询
  const loadGeneration = useRef(0);
  const readyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const detachWebview = useRef<(() => void) | null>(null);
  // 重载后恢复播放位置
  const lastTransportRef = useRef<PreviewState | null>(null);
  const loadedTtmlPath = useRef<string | null>(null);

  const invalidateLoad = useCallback(() => {
    loadGeneration.current++;
    if (readyTimer.current) clearTimeout(readyTimer.current);
    if (retryTimer.current) clearTimeout(retryTimer.current);
    readyTimer.current = null;
    retryTimer.current = null;
  }, []);

  /* ── 参数变化 → 防抖重载预览 ── */
  useEffect(() => {
    if (!serverRunning) {
      invalidateLoad();
      setActiveUrl(null);
      setTransport(null);
      setStatus('waiting-server');
      return;
    }
    const navigate = () => {
      invalidateLoad();
      if (loadedTtmlPath.current !== params.ttmlPath) lastTransportRef.current = null;
      loadedTtmlPath.current = params.ttmlPath;
      setActiveUrl(targetUrl);
      setTransport(null);
      setStatus('loading');
    };
    if (activeUrl === null) {
      navigate();
      return;
    }
    if (activeUrl === targetUrl) return;
    const timer = setTimeout(navigate, 450);
    return () => clearTimeout(timer);
  }, [targetUrl, serverRunning, activeUrl, params.ttmlPath, invalidateLoad]);

  const retry = useCallback(() => {
    const webview = webviewRef.current;
    if (!webview) return;
    invalidateLoad();
    setTransport(null);
    setStatus('loading');
    try { webview.reload(); } catch (_) { setStatus('failed'); }
  }, [invalidateLoad]);

  const failLoad = useCallback(() => {
    invalidateLoad();
    setTransport(null);
    setStatus('failed');
    retryTimer.current = setTimeout(retry, 1500);
  }, [invalidateLoad, retry]);

  /* ── 就绪探测：dom-ready 后轮询 window.__amllReady ── */
  const beginReadyPolling = useCallback(() => {
    invalidateLoad();
    const generation = loadGeneration.current;
    const startedAt = Date.now();

    const poll = async () => {
      if (generation !== loadGeneration.current) return;
      const webview = webviewRef.current;
      if (!webview) return;
      try {
        const ready = await webview.executeJavaScript('!!(window.__amllReady && window.__amllPreviewControl)');
        if (generation !== loadGeneration.current) return;
        if (ready) {
          // 恢复上次的播放位置与暂停状态
          const last = lastTransportRef.current;
          const mustPause = useAppStore.getState().renderStatus === 'running' || last?.paused;
          const restore = [
            mustPause ? 'c.pause();' : '',
            last && Number.isFinite(last.time) ? `await c.seek(${last.time});` : '',
            'return c.getState();',
          ].join('');
          const state = await webview.executeJavaScript(`(async () => { const c = window.__amllPreviewControl; ${restore} })()`);
          if (generation !== loadGeneration.current) return;
          setTransport(state);
          lastTransportRef.current = state;
          setStatus('ready');
          return;
        }
      } catch (_) {
        /* 页面尚未可执行脚本 */
      }
      if (generation !== loadGeneration.current) return;
      if (Date.now() - startedAt > 45000) {
        failLoad();
        return;
      }
      readyTimer.current = setTimeout(poll, 180);
    };
    poll();
  }, [invalidateLoad, failLoad]);

  /* ── webview 挂载与事件 ── */
  const handleWebviewRef = useCallback(
    (node: WebviewElement | null) => {
      detachWebview.current?.();
      detachWebview.current = null;
      invalidateLoad();
      webviewRef.current = node;
      if (!node) return;
      const onStart = () => {
        invalidateLoad();
        setTransport(null);
        setStatus('loading');
      };
      const onFailure = (event: Event) => {
        const failure = event as Event & { errorCode: number; isMainFrame: boolean };
        // -3 = ERR_ABORTED，导航被新的加载打断，忽略
        if (failure.errorCode === -3 || failure.isMainFrame === false) return;
        failLoad();
      };
      node.addEventListener('did-start-loading', onStart);
      node.addEventListener('dom-ready', beginReadyPolling);
      node.addEventListener('did-fail-load', onFailure);
      detachWebview.current = () => {
        node.removeEventListener('did-start-loading', onStart);
        node.removeEventListener('dom-ready', beginReadyPolling);
        node.removeEventListener('did-fail-load', onFailure);
      };
    },
    [beginReadyPolling, invalidateLoad, failLoad],
  );

  useEffect(() => () => {
    invalidateLoad();
  }, [invalidateLoad]);

  /* ── 播放状态轮询 ── */
  useEffect(() => {
    if (status !== 'ready') return;
    let cancelled = false;
    const generation = loadGeneration.current;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async () => {
      const webview = webviewRef.current;
      if (!webview || cancelled) return;
      try {
        const state = await webview.executeJavaScript(
          'window.__amllPreviewControl ? window.__amllPreviewControl.getState() : null',
        );
        if (!cancelled && generation === loadGeneration.current && state) {
          setTransport(state);
          lastTransportRef.current = state;
        }
      } catch (_) {
        /* ignore */
      }
      if (!cancelled) timer = setTimeout(poll, 250);
    };
    poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [status, activeUrl]);

  /* ── 渲染任务开始时自动暂停预览，避免争抢 CPU/GPU ── */
  useEffect(() => {
    if (renderStatus === 'running' && status === 'ready' && transport && !transport.paused) {
      webviewRef.current
        ?.executeJavaScript('window.__amllPreviewControl && window.__amllPreviewControl.pause()')
        .catch(() => {});
      setTransport((t) => (t ? { ...t, paused: true } : t));
      if (lastTransportRef.current) lastTransportRef.current = { ...lastTransportRef.current, paused: true };
    }
  }, [renderStatus, status, transport?.paused]);

  /* ── 按输出分辨率等比缩放（页面视口 = 输出分辨率，逐像素所见即所得） ── */
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const pad = 24;
      const s = Math.min((rect.width - pad) / params.width, (rect.height - pad) / params.height);
      setScale(Math.max(0.01, s));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [params.width, params.height]);

  /* ── 播放控制 ── */
  const togglePlay = useCallback(() => {
    const webview = webviewRef.current;
    if (!webview || !transport || status !== 'ready' || renderStatus === 'running') return;
    const method = transport.paused ? 'play' : 'pause';
    webview
      .executeJavaScript(`window.__amllPreviewControl && window.__amllPreviewControl.${method}()`)
      .catch(() => {});
    setTransport({ ...transport, paused: !transport.paused });
    lastTransportRef.current = { ...transport, paused: !transport.paused };
  }, [transport, status, renderStatus]);

  const seek = useCallback(
    (ms: number) => {
      const webview = webviewRef.current;
      if (!webview || !Number.isFinite(ms)) return;
      const state = lastTransportRef.current;
      if (state) ms = Math.min(Math.max(ms, 0), state.endTime);
      webview
        .executeJavaScript(`window.__amllPreviewControl && window.__amllPreviewControl.seek(${ms})`)
        .catch(() => {});
      setTransport((t) => (t ? { ...t, time: ms } : t));
      if (lastTransportRef.current) lastTransportRef.current = { ...lastTransportRef.current, time: ms };
    },
    [],
  );

  const stageW = params.width * scale;
  const stageH = params.height * scale;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[#0a0a0c]">
      {/* 信息条 */}
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-white/[0.06] px-3">
        <span className="text-[11px] font-medium text-zinc-400">预览</span>
        <span className="rounded bg-white/[0.05] px-1.5 py-0.5 text-[10px] tabular-nums text-zinc-500">
          {params.width}×{params.height} · {params.fps}fps
        </span>
        <span className="rounded bg-white/[0.05] px-1.5 py-0.5 text-[10px] tabular-nums text-zinc-500">
          缩放 {(scale * 100).toFixed(0)}%
        </span>
        <span className="ml-auto text-[10px] text-zinc-600">与最终渲染共用同一页面 · 所见即所得</span>
      </div>

      {/* 舞台 */}
      <div ref={containerRef} className="preview-stage relative min-h-0 flex-1 overflow-hidden">
        {activeUrl && (
          <div
            className="absolute left-1/2 top-1/2 overflow-hidden rounded-sm shadow-[0_0_0_1px_rgba(255,255,255,0.08),0_8px_40px_rgba(0,0,0,0.5)]"
            style={{ width: stageW, height: stageH, transform: 'translate(-50%, -50%)' }}
          >
            <div
              style={{
                width: params.width,
                height: params.height,
                transform: `scale(${scale})`,
                transformOrigin: 'top left',
              }}
            >
              <webview
                ref={handleWebviewRef as any}
                src={activeUrl}
                {...({ allowtransparency: 'true' } as any)}
                style={{ width: '100%', height: '100%', backgroundColor: 'transparent' }}
              />
            </div>
          </div>
        )}

        {/* 状态浮层 */}
        {status === 'waiting-server' && (
          <Overlay>
            <Spinner />
            <p className="text-xs text-zinc-500">正在启动本地渲染服务器…</p>
          </Overlay>
        )}
        {status === 'loading' && activeUrl && (
          <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2">
            <div className="flex items-center gap-2 rounded-full border border-white/[0.08] bg-black/70 px-3 py-1.5 backdrop-blur">
              <Spinner small />
              <span className="text-[11px] text-zinc-400">正在更新预览…</span>
            </div>
          </div>
        )}
        {status === 'failed' && (
          <Overlay>
            <p className="text-xs text-red-400">预览加载失败，正在自动重试…</p>
            <button
              type="button"
              className="btn-secondary"
              onClick={retry}
            >
              立即重试
            </button>
          </Overlay>
        )}
      </div>

      {/* 播放控制 */}
      <div className="flex h-11 shrink-0 items-center gap-3 border-t border-white/[0.06] px-3">
        <button
          type="button"
          onClick={togglePlay}
          disabled={status !== 'ready' || !transport || renderStatus === 'running'}
          className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white/[0.08] text-zinc-200 transition-colors hover:bg-white/[0.15] disabled:cursor-default disabled:opacity-30"
          aria-label={transport?.paused ? '播放' : '暂停'}
        >
          {transport?.paused !== false ? (
            <svg width="10" height="12" viewBox="0 0 10 12"><path d="M0 0l10 6-10 6z" fill="currentColor" /></svg>
          ) : (
            <svg width="10" height="12" viewBox="0 0 10 12"><path d="M0 0h3.4v12H0zM6.6 0H10v12H6.6z" fill="currentColor" /></svg>
          )}
        </button>

        <span className="w-[44px] shrink-0 text-right font-mono text-[11px] tabular-nums text-zinc-400">
          {transport ? formatTimeMs(transport.time) : '--:--'}
        </span>

        <Slider.Root
          className="relative flex h-4 min-w-0 flex-1 cursor-pointer touch-none items-center"
          value={[transport ? Math.min(transport.time, transport.endTime) : 0]}
          min={0}
          max={transport?.endTime || 1}
          step={100}
          disabled={status !== 'ready' || !transport}
          onValueChange={([v]) => seek(v)}
        >
          <Slider.Track className="relative h-[3px] w-full rounded-full bg-zinc-800">
            <Slider.Range className="absolute h-full rounded-full bg-zinc-400" />
          </Slider.Track>
          <Slider.Thumb aria-label="播放进度" className="block h-3 w-3 rounded-full bg-white shadow focus:outline-none data-[disabled]:hidden" />
        </Slider.Root>

        <span className="w-[44px] shrink-0 font-mono text-[11px] tabular-nums text-zinc-600">
          {transport ? formatTimeMs(transport.endTime) : '--:--'}
        </span>
      </div>
    </div>
  );
}

function Overlay({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[#0a0a0c]/85">
      {children}
    </div>
  );
}

function Spinner({ small }: { small?: boolean }) {
  return (
    <div
      className={`animate-spin rounded-full border-2 border-zinc-700 border-t-sky-500 ${
        small ? 'h-3 w-3' : 'h-7 w-7'
      }`}
    />
  );
}
