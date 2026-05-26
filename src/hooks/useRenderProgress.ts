import { useEffect } from 'react';
import { useRenderParamsStore } from '../store/renderParamsStore';
import { IPC_EVENTS } from '../lib/ipc-channels';

export function useRenderProgress() {
  const setIsRendering = useRenderParamsStore((s) => s.setIsRendering);
  const setRenderProgress = useRenderParamsStore((s) => s.setRenderProgress);
  const addLog = useRenderParamsStore((s) => s.addLog);

  useEffect(() => {
    const unsubProgress = window.electronAPI.on(IPC_EVENTS.RENDER_PROGRESS, (data: any) => {
      setRenderProgress({
        current: data.current,
        total: data.total,
        percent: data.percent,
        elapsed: data.elapsed,
        eta: data.eta,
      });
    });

    const unsubLog = window.electronAPI.on(IPC_EVENTS.RENDER_LOG, (data: any) => {
      addLog(data.message);
    });

    const unsubComplete = window.electronAPI.on(IPC_EVENTS.RENDER_COMPLETE, (data: any) => {
      setIsRendering(false);
      setRenderProgress(null);
      useRenderParamsStore.setState((s) => ({
        renderLogs: [
          ...s.renderLogs,
          { timestamp: new Date().toISOString().slice(11, 19), message: `Render complete: ${data.outputPath}` },
        ],
      }));
    });

    const unsubError = window.electronAPI.on(IPC_EVENTS.RENDER_ERROR, (data: any) => {
      setIsRendering(false);
      setRenderProgress(null);
      useRenderParamsStore.setState((s) => ({
        renderLogs: [
          ...s.renderLogs,
          { timestamp: new Date().toISOString().slice(11, 19), message: `ERROR: ${data.error}` },
        ],
      }));
    });

    return () => {
      unsubProgress();
      unsubLog();
      unsubComplete();
      unsubError();
    };
  }, [setIsRendering, setRenderProgress, addLog]);
}
