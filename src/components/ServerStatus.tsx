import { useRenderParamsStore } from '../store/renderParamsStore';

export function ServerStatus() {
  const serverRunning = useRenderParamsStore((s) => s.serverRunning);
  const serverPort = useRenderParamsStore((s) => s.serverPort);

  return (
    <div className="flex items-center gap-1.5">
      <span className={`inline-block w-1.5 h-1.5 rounded-full ${
        serverRunning ? 'bg-green-400 shadow-[0_0_4px_rgba(74,222,128,0.5)]' : 'bg-zinc-600'
      }`} />
      <span className="text-[10px] text-zinc-500">
        {serverRunning ? `:${serverPort}` : 'offline'}
      </span>
    </div>
  );
}
