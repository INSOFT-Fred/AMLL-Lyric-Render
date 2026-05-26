import { useEffect, useRef } from 'react';
import { useRenderParamsStore } from '../store/renderParamsStore';

export function RenderLog() {
  const logs = useRenderParamsStore((s) => s.renderLogs);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [logs]);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Log</span>
        {logs.length > 0 && (
          <button
            onClick={() => useRenderParamsStore.setState({ renderLogs: [] })}
            className="text-[10px] text-zinc-600 hover:text-zinc-400 transition-colors cursor-pointer"
          >
            Clear
          </button>
        )}
      </div>
      <div
        ref={containerRef}
        className="h-32 overflow-y-auto bg-black/40 border border-zinc-800 rounded-md p-2 font-mono text-[11px] leading-relaxed"
      >
        {logs.length === 0 ? (
          <span className="text-zinc-700">Waiting for render output...</span>
        ) : (
          logs.map((entry, i) => (
            <div key={i} className="text-zinc-400 hover:text-zinc-300">
              <span className="text-zinc-700 select-none">{entry.timestamp}</span>{' '}
              {entry.message}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
