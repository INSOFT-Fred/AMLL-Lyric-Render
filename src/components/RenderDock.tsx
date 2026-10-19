import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore } from '../store/appStore';
import { IPC, invoke } from '../lib/ipc';
import { getRenderEncoderById } from '../lib/renderEncoders';
import { formatDurationSec } from '../lib/previewUrl';
import { ProgressBar } from './ui';
import type { RenderPhase, RenderProgress, SegmentState, WorkerState } from '../lib/types';

const PHASE_LABELS: Record<RenderPhase, string> = {
  idle: '待机',
  planning: '规划分段',
  rendering: '渲染帧',
  assembling: '汇集帧',
  encoding: '编码视频',
  cleanup: '清理',
  done: '完成',
  error: '错误',
};

export function RenderDock() {
  const renderStatus = useAppStore((s) => s.renderStatus);
  const consoleOpen = useAppStore((s) => s.consoleOpen);

  return (
    <div className="shrink-0 border-t border-white/[0.06] bg-[#101014]">
      {consoleOpen && <ConsolePanel />}
      <div className="flex items-center gap-4 px-4 py-3">
        <StartStopButton />
        <div className="min-w-0 flex-1">
          {renderStatus === 'idle' && <IdleSummary />}
          {renderStatus === 'running' && <RunningStatus />}
          {renderStatus === 'done' && <DoneStatus />}
          {renderStatus === 'error' && <ErrorStatus />}
        </div>
        <ConsoleToggle />
      </div>
    </div>
  );
}

/* ────────────────────────── 启动 / 取消 ────────────────────────── */

function StartStopButton() {
  const renderStatus = useAppStore((s) => s.renderStatus);
  const serverRunning = useAppStore((s) => s.serverRunning);
  const [cancelling, setCancelling] = useState(false);
  const requestId = useRef(0);
  const cancelPending = useRef(false);

  const start = async () => {
    const store = useAppStore.getState();
    if (store.renderStatus === 'running' || cancelPending.current || !store.serverRunning) return;
    const request = ++requestId.current;
    store.markRenderStarted();
    store.setConsoleOpen(true);
    try {
      const result = await invoke(IPC.RENDER_START, { ...store.params });
      if (request !== requestId.current || result?.cancelled) return;
      // 正常结束由 render:complete / render:error 事件驱动；
      // 这里只兜底 invoke 直接失败（如已有任务在运行）的情况
      if (result && result.success === false && useAppStore.getState().renderStatus === 'running') {
        useAppStore.getState().markRenderError(result.error || `渲染进程退出码 ${result.code ?? '未知'}`);
      }
    } catch (err: any) {
      if (request === requestId.current && useAppStore.getState().renderStatus === 'running') {
        useAppStore.getState().markRenderError(err?.message || String(err));
      }
    }
  };

  const cancel = async () => {
    if (cancelPending.current) return;
    cancelPending.current = true;
    setCancelling(true);
    try {
      const result = await invoke(IPC.RENDER_CANCEL);
      if (!result?.success) throw new Error(result?.error || '取消渲染失败');
      const store = useAppStore.getState();
      if (store.renderStatus === 'running') {
        requestId.current++;
        store.appendLog('已取消渲染');
        store.markRenderCancelled();
      }
    } catch (err) {
      useAppStore.getState().appendLog(`取消失败: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      cancelPending.current = false;
      setCancelling(false);
    }
  };

  if (renderStatus === 'running') {
    return (
      <button type="button" onClick={cancel} disabled={cancelling} className="btn-danger w-28 shrink-0 disabled:cursor-wait disabled:opacity-50">
        {cancelling ? '正在取消…' : '取消渲染'}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={start}
      disabled={!serverRunning || cancelling}
      className="btn-primary w-28 shrink-0"
      title={serverRunning ? undefined : '等待本地服务器就绪'}
    >
      开始渲染
    </button>
  );
}

/* ────────────────────────── 各状态视图 ────────────────────────── */

function IdleSummary() {
  const params = useAppStore((s) => s.params);
  const encoder = getRenderEncoderById(params.encoder);
  return (
    <div className="flex items-center gap-2 text-[11px] text-zinc-500">
      <Chip>{encoder.label}</Chip>
      <Chip>
        {params.width}×{params.height} · {params.fps}fps
      </Chip>
      <Chip>{params.parallel ? `${params.concurrency} 进程并行` : '单线程'}</Chip>
      <span className="truncate font-mono text-zinc-600">→ {params.outputPath}</span>
    </div>
  );
}

function RunningStatus() {
  const progress = useAppStore((s) => s.progress);
  const startedAt = useAppStore((s) => s.renderStartedAt);
  const elapsed = useElapsedSeconds(startedAt);

  const phase: RenderPhase = progress?.phase ?? 'planning';
  const overall = progress?.overall;
  const isParallel = (progress?.segments?.length ?? 0) > 0;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-3">
        <PhaseBadge phase={phase} />

        {/* 主进度：渲染阶段显示帧进度，编码阶段显示编码进度 */}
        {phase === 'encoding' && progress?.encoding ? (
          <EncodingLine progress={progress} />
        ) : phase === 'assembling' && progress?.assembling ? (
          <span className="text-[11px] tabular-nums text-zinc-400">
            正在汇集 PNG 帧 {progress.assembling.current}/{progress.assembling.total}
          </span>
        ) : overall && overall.totalFrames > 0 ? (
          <span className="text-[11px] tabular-nums text-zinc-400">
            {overall.currentFrames}/{overall.totalFrames} 帧
            <span className="ml-2 font-semibold text-sky-400">{overall.percent.toFixed(1)}%</span>
          </span>
        ) : (
          <span className="text-[11px] text-zinc-500">正在启动渲染进程…</span>
        )}

        <span className="ml-auto shrink-0 text-[10px] tabular-nums text-zinc-600">
          已用 {formatDurationSec(elapsed)}
          {overall && overall.eta > 0 && phase === 'rendering' && ` · 预计剩余 ${formatDurationSec(overall.eta)}`}
          {progress?.encoding && phase === 'encoding' && progress.encoding.eta > 0 && ` · 预计剩余 ${formatDurationSec(progress.encoding.eta)}`}
        </span>
      </div>

      {/* 进度轨道 */}
      {phase === 'encoding' && progress?.encoding ? (
        <ProgressBar percent={progress.encoding.percent} barClassName="bg-violet-500" />
      ) : phase === 'assembling' && progress?.assembling ? (
        <ProgressBar
          percent={(progress.assembling.current / Math.max(1, progress.assembling.total)) * 100}
          barClassName="bg-amber-500"
        />
      ) : isParallel && progress ? (
        <SegmentTrack progress={progress} />
      ) : (
        <ProgressBar percent={overall?.percent ?? 0} />
      )}

      {/* 并行渲染时的 worker 明细 */}
      {isParallel && phase === 'rendering' && progress && <WorkerChips progress={progress} />}
    </div>
  );
}

function EncodingLine({ progress }: { progress: RenderProgress }) {
  const enc = progress.encoding!;
  return (
    <span className="text-[11px] tabular-nums text-zinc-400">
      {enc.currentFrames}/{enc.totalFrames} 帧
      <span className="ml-2 font-semibold text-violet-400">{enc.percent.toFixed(1)}%</span>
      {enc.fps > 0 && <span className="ml-2 text-zinc-500">{enc.fps.toFixed(0)} fps</span>}
      {enc.speed && <span className="ml-2 text-zinc-500">{enc.speed}</span>}
    </span>
  );
}

function DoneStatus() {
  const outputPath = useAppStore((s) => s.lastOutputPath);
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-400">
        <svg width="9" height="7" viewBox="0 0 9 7"><path d="M1 3.5L3.5 6 8 1" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </span>
      <span className="text-xs text-emerald-300">渲染完成</span>
      <span className="truncate font-mono text-[11px] text-zinc-500">{outputPath}</span>
      {outputPath && (
        <button
          type="button"
          onClick={() => invoke(IPC.SHELL_REVEAL, outputPath).catch(() => {})}
          className="shrink-0 cursor-pointer text-[11px] text-sky-400 hover:text-sky-300"
        >
          在文件夹中显示
        </button>
      )}
    </div>
  );
}

function ErrorStatus() {
  const error = useAppStore((s) => s.renderError);
  const setConsoleOpen = useAppStore((s) => s.setConsoleOpen);
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-red-500/20 text-red-400">
        <svg width="8" height="8" viewBox="0 0 8 8"><path d="M1 1l6 6M7 1L1 7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
      </span>
      <span className="truncate text-xs text-red-300">{error || '渲染失败'}</span>
      <button
        type="button"
        onClick={() => setConsoleOpen(true)}
        className="shrink-0 cursor-pointer text-[11px] text-sky-400 hover:text-sky-300"
      >
        查看日志
      </button>
    </div>
  );
}

/* ────────────────────────── 并行进度可视化 ────────────────────────── */

/**
 * 分段轨道：整条轨道即完整时间线，按各段帧数比例划分，
 * 每段内部按其 worker 的进度填充，颜色反映状态。
 */
function SegmentTrack({ progress }: { progress: RenderProgress }) {
  const segments = useMemo(
    () => [...progress.segments].sort((a, b) => a.segmentIndex - b.segmentIndex),
    [progress.segments],
  );
  const workerBySegment = useMemo(() => {
    const map = new Map<number, WorkerState>();
    for (const w of progress.workers) map.set(w.segmentIndex, w);
    return map;
  }, [progress.workers]);

  return (
    <div className="flex h-1.5 w-full gap-[2px]">
      {segments.map((seg) => {
        const worker = workerBySegment.get(seg.segmentIndex);
        const frames = Math.max(1, seg.outputEndFrameExclusive - seg.outputStartFrame);
        const fill = segmentFillPercent(seg, worker);
        return (
          <div
            key={seg.segmentIndex}
            className="relative h-full overflow-hidden rounded-full bg-white/[0.07] first:rounded-l-full last:rounded-r-full"
            style={{ flexGrow: frames }}
            title={`段 ${seg.segmentIndex} · ${statusLabel(seg.status)}${worker ? ` · ${worker.percent.toFixed(0)}%` : ''}`}
          >
            <div
              className={`h-full transition-[width] duration-300 ease-out ${segmentColor(seg.status)}`}
              style={{ width: `${fill}%` }}
            />
          </div>
        );
      })}
    </div>
  );
}

function segmentFillPercent(seg: SegmentState, worker?: WorkerState) {
  if (seg.status === 'done') return 100;
  if (seg.status === 'error') return 100;
  return Math.min(worker?.percent ?? 0, 100);
}

function segmentColor(status: SegmentState['status']) {
  switch (status) {
    case 'done':
      return 'bg-emerald-500';
    case 'error':
      return 'bg-red-500';
    case 'warming':
      return 'bg-amber-400';
    case 'rendering':
      return 'bg-sky-500';
    default:
      return 'bg-zinc-600';
  }
}

function statusLabel(status: SegmentState['status']) {
  switch (status) {
    case 'queued': return '排队中';
    case 'warming': return '预热中';
    case 'rendering': return '渲染中';
    case 'done': return '已完成';
    case 'error': return '出错';
    default: return status;
  }
}

function WorkerChips({ progress }: { progress: RenderProgress }) {
  const done = progress.overall.completedSegments;
  const total = progress.overall.totalSegments;
  const active = useMemo(
    () =>
      progress.workers
        .filter((w) => w.status === 'rendering' || w.status === 'warming')
        .sort((a, b) => a.segmentIndex - b.segmentIndex),
    [progress.workers],
  );

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[10px] tabular-nums text-zinc-600">
        {done}/{total} 段完成
      </span>
      {active.map((w) => (
        <span
          key={String(w.workerId)}
          className="inline-flex items-center gap-1 rounded-full border border-white/[0.07] bg-white/[0.03] px-1.5 py-[1px] text-[10px] tabular-nums text-zinc-400"
        >
          <span className={`h-1 w-1 rounded-full ${w.status === 'rendering' ? 'bg-sky-400' : 'bg-amber-400'}`} />
          段{w.segmentIndex}
          <span className="text-zinc-300">{(w.percent ?? 0).toFixed(0)}%</span>
        </span>
      ))}
    </div>
  );
}

function PhaseBadge({ phase }: { phase: RenderPhase }) {
  const color =
    phase === 'encoding'
      ? 'border-violet-500/40 bg-violet-500/10 text-violet-300'
      : phase === 'assembling'
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
        : 'border-sky-500/40 bg-sky-500/10 text-sky-300';
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-[2px] text-[10px] font-medium ${color}`}>
      <span className="relative flex h-1.5 w-1.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-60" />
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-current" />
      </span>
      {PHASE_LABELS[phase] ?? phase}
    </span>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="shrink-0 rounded bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-zinc-400">{children}</span>
  );
}

/* ────────────────────────── 控制台 ────────────────────────── */

function ConsoleToggle() {
  const consoleOpen = useAppStore((s) => s.consoleOpen);
  const setConsoleOpen = useAppStore((s) => s.setConsoleOpen);
  const lastLog = useAppStore((s) => (s.logs.length ? s.logs[s.logs.length - 1] : null));

  return (
    <div className="flex min-w-0 max-w-[380px] shrink-0 items-center gap-2">
      {!consoleOpen && lastLog && (
        <span className="hidden truncate font-mono text-[10px] text-zinc-600 xl:inline">{lastLog.message}</span>
      )}
      <button
        type="button"
        onClick={() => setConsoleOpen(!consoleOpen)}
        className={`flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-[11px] transition-colors ${
          consoleOpen
            ? 'border-sky-500/40 bg-sky-500/10 text-sky-300'
            : 'border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:border-white/[0.16] hover:text-zinc-200'
        }`}
      >
        <svg width="11" height="9" viewBox="0 0 11 9"><path d="M1 1l3 3.5L1 8M5.5 8H10" stroke="currentColor" strokeWidth="1.3" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
        控制台
      </button>
    </div>
  );
}

function ConsolePanel() {
  const logs = useAppStore((s) => s.logs);
  const clearLogs = useAppStore((s) => s.clearLogs);
  const containerRef = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);

  useEffect(() => {
    if (pinned && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [logs, pinned]);

  const onScroll = () => {
    const el = containerRef.current;
    if (!el) return;
    setPinned(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
  };

  return (
    <div className="border-b border-white/[0.06]">
      <div className="flex h-7 items-center gap-2 px-4">
        <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-zinc-500">控制台输出</span>
        <span className="text-[10px] tabular-nums text-zinc-700">{logs.length} 行</span>
        {!pinned && (
          <button
            type="button"
            onClick={() => {
              setPinned(true);
              if (containerRef.current) containerRef.current.scrollTop = containerRef.current.scrollHeight;
            }}
            className="cursor-pointer text-[10px] text-sky-400 hover:text-sky-300"
          >
            回到底部
          </button>
        )}
        <button
          type="button"
          onClick={clearLogs}
          className="ml-auto cursor-pointer text-[10px] text-zinc-600 transition-colors hover:text-zinc-400"
        >
          清空
        </button>
      </div>
      <div
        ref={containerRef}
        onScroll={onScroll}
        className="h-44 overflow-y-auto bg-black/50 px-4 py-2 font-mono text-[11px] leading-[1.7]"
      >
        {logs.length === 0 ? (
          <span className="text-zinc-700">暂无输出。开始渲染后，render.js / ffmpeg 的命令行输出会显示在这里。</span>
        ) : (
          logs.map((entry, i) => (
            <div key={i} className="whitespace-pre-wrap break-all text-zinc-400">
              <span className="select-none text-zinc-700">{entry.timestamp}</span> {entry.message}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/* ────────────────────────── 工具 ────────────────────────── */

function useElapsedSeconds(startedAt: number | null) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!startedAt) {
      setElapsed(0);
      return;
    }
    const update = () => setElapsed((Date.now() - startedAt) / 1000);
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  return elapsed;
}
