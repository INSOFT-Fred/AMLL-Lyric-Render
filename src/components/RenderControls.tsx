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
      width: s.width, height: s.height, fps: s.fps, outputPath: s.outputPath,
      serverPort: s.serverPort, serverHost: s.serverHost,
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
          <div className="flex justify-between text-[11px]">
            <span className="text-zinc-400 tabular-nums">{renderProgress.current} / {renderProgress.total}</span>
            <span className="text-blue-400 font-semibold tabular-nums">{renderProgress.percent.toFixed(1)}%</span>
          </div>
          <div className="w-full h-1.5 bg-zinc-800 rounded-full overflow-hidden">
            <div className="h-full bg-blue-500 rounded-full transition-all duration-300 ease-out" style={{ width: `${Math.min(renderProgress.percent, 100)}%` }} />
          </div>
          <div className="flex justify-between text-[10px] text-zinc-600 tabular-nums">
            <span>Elapsed {renderProgress.elapsed}s</span>
            <span>ETA {renderProgress.eta}s</span>
          </div>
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
