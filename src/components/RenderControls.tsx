import { useRenderParamsStore } from '../store/renderParamsStore';
import { IPC } from '../lib/ipc-channels';
import type { RenderParams } from '../lib/types';

export function RenderControls() {
  const isRendering = useRenderParamsStore((s) => s.isRendering);
  const renderProgress = useRenderParamsStore((s) => s.renderProgress);
  const setIsRendering = useRenderParamsStore((s) => s.setIsRendering);
  const setRenderProgress = useRenderParamsStore((s) => s.setRenderProgress);

  const handleStart = async () => {
    const s = useRenderParamsStore.getState();
    const params: RenderParams = {
      ttmlPath: s.ttmlPath, visibleLines: s.visibleLines, alignPosition: s.alignPosition,
      origFontFamily: s.origFontFamily, origFontSize: s.origFontSize, origFontWeight: s.origFontWeight,
      transFontFamily: s.transFontFamily, transFontSize: s.transFontSize, transFontWeight: s.transFontWeight,
      stroke: s.stroke, shadow: s.shadow,
      width: s.width, height: s.height, fps: s.fps, encoder: s.encoder, outputPath: s.outputPath,
      serverPort: s.serverPort, serverHost: s.serverHost,
      parallel: s.parallel,
      concurrency: s.concurrency,
      overlapMs: s.overlapMs,
    };
    setIsRendering(true);
    setRenderProgress(null);
    useRenderParamsStore.setState({ renderLogs: [] });
    await window.electronAPI.invoke(IPC.RENDER_START, params);
  };

  const handleCancel = async () => {
    await window.electronAPI.invoke(IPC.RENDER_CANCEL);
    setIsRendering(false);
    setRenderProgress(null);
  };

  return (
    <div className="space-y-2.5">
      {renderProgress && (
        <div className="space-y-2">
          {/* Overall progress */}
          <div className="space-y-1.5">
            <div className="flex justify-between text-[11px]">
              <span className="text-zinc-400 tabular-nums">
                {renderProgress.overall.currentFrames} / {renderProgress.overall.totalFrames}
              </span>
              <div className="flex items-center gap-2">
                {renderProgress.overall.totalSegments > 0 && (
                  <span className="text-[10px] text-zinc-600">
                    {renderProgress.overall.completedSegments}/{renderProgress.overall.totalSegments} seg
                  </span>
                )}
                {renderProgress.overall.activeWorkers > 0 && (
                  <span className="text-[10px] text-blue-500">
                    {renderProgress.overall.activeWorkers}w
                  </span>
                )}
                <span className="text-blue-400 font-semibold tabular-nums">
                  {renderProgress.overall.percent.toFixed(1)}%
                </span>
              </div>
            </div>
            <div className="w-full h-1.5 bg-zinc-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-500 rounded-full transition-all duration-300 ease-out"
                style={{ width: `${Math.min(renderProgress.overall.percent, 100)}%` }}
              />
            </div>
            <div className="flex justify-between text-[10px] text-zinc-600 tabular-nums">
              <span>{renderProgress.phase} · Elapsed {renderProgress.overall.elapsed}s</span>
              <span>ETA {renderProgress.overall.eta}s</span>
            </div>
          </div>

          {/* Worker / Segment list */}
          {renderProgress.workers.length > 0 && (
            <div className="space-y-1">
              {renderProgress.workers.map((w) => (
                <div key={w.workerId} className="flex items-center gap-2 text-[10px]">
                  <span className="text-zinc-500 w-4">w{w.workerId}</span>
                  <span className="text-zinc-600">seg{w.segmentIndex}</span>
                  <div className="flex-1 h-1 bg-zinc-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-zinc-600 rounded-full transition-all duration-300"
                      style={{ width: `${Math.min(w.percent, 100)}%` }}
                    />
                  </div>
                  <span className="text-zinc-500 tabular-nums">{w.percent.toFixed(0)}%</span>
                  <span className="text-zinc-600">{w.status}</span>
                </div>
              ))}
            </div>
          )}

          {/* Segment status bar (when no workers but segments exist) */}
          {renderProgress.workers.length === 0 && renderProgress.segments.length > 0 && (
            <div className="flex gap-1 flex-wrap">
              {renderProgress.segments.map((seg) => (
                <div
                  key={seg.segmentIndex}
                  className={`w-5 h-5 rounded text-[9px] flex items-center justify-center font-medium ${
                    seg.status === 'done' ? 'bg-green-700 text-green-300' :
                    seg.status === 'encoded' ? 'bg-teal-700 text-teal-200' :
                    seg.status === 'rendering' ? 'bg-blue-700 text-blue-200' :
                    seg.status === 'warming' ? 'bg-yellow-700 text-yellow-200' :
                    seg.status === 'encoding' ? 'bg-purple-700 text-purple-200' :
                    seg.status === 'error' ? 'bg-red-700 text-red-200' :
                    'bg-zinc-800 text-zinc-500'
                  }`}
                >
                  {seg.segmentIndex}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="flex gap-2">
        <button onClick={handleStart} disabled={isRendering} className="btn-primary flex-1">
          {isRendering ? 'Rendering...' : 'Start Render'}
        </button>
        {isRendering && (
          <button onClick={handleCancel} className="btn-danger">Cancel</button>
        )}
      </div>
    </div>
  );
}
