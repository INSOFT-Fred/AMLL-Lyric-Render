import { useEffect, useState } from 'react';
import { IPC, invoke } from '../lib/ipc';
import { useAppStore } from '../store/appStore';

export function TitleBar() {
  const [isMaximized, setIsMaximized] = useState(false);
  const serverRunning = useAppStore((s) => s.serverRunning);
  const serverPort = useAppStore((s) => s.params.serverPort);

  useEffect(() => {
    let active = true;
    const updateMaximized = () => {
      invoke(IPC.WINDOW_IS_MAXIMIZED)
        .then((maximized) => { if (active) setIsMaximized(maximized); })
        .catch(() => {});
    };
    updateMaximized();
    window.addEventListener('resize', updateMaximized);
    return () => {
      active = false;
      window.removeEventListener('resize', updateMaximized);
    };
  }, []);

  return (
    <div className="titlebar-drag flex h-9 shrink-0 select-none items-center border-b border-white/[0.06] bg-[#101014]">
      <div className="titlebar-no-drag flex items-center gap-2.5 pl-3">
        <div className="flex h-4 w-4 items-center justify-center rounded bg-gradient-to-br from-sky-500 to-indigo-600">
          <span className="text-[9px] font-bold text-white">A</span>
        </div>
        <span className="text-[11px] font-medium tracking-wide text-zinc-300">AMLL Lyric Render</span>
        <div className="h-3 w-px bg-white/[0.1]" />
        <div className="flex items-center gap-1.5">
          <span
            className={`inline-block h-1.5 w-1.5 rounded-full ${
              serverRunning ? 'bg-emerald-400 shadow-[0_0_5px_rgba(52,211,153,0.6)]' : 'bg-zinc-600'
            }`}
          />
          <span className="text-[10px] text-zinc-500">
            {serverRunning ? `服务器 :${serverPort}` : '服务器启动中…'}
          </span>
        </div>
      </div>

      <div className="titlebar-no-drag ml-auto flex items-center">
        <button
          onClick={() => invoke(IPC.WINDOW_MINIMIZE).catch(() => {})}
          className="flex h-9 w-11 items-center justify-center text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-200"
          aria-label="最小化"
        >
          <svg width="10" height="2" viewBox="0 0 10 2"><rect width="10" height="1.5" rx="0.75" fill="currentColor" /></svg>
        </button>
        <button
          onClick={() => {
            invoke(IPC.WINDOW_MAXIMIZE)
              .then(() => invoke(IPC.WINDOW_IS_MAXIMIZED))
              .then(setIsMaximized)
              .catch(() => {});
          }}
          className="flex h-9 w-11 items-center justify-center text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-200"
          aria-label={isMaximized ? '还原' : '最大化'}
        >
          {isMaximized ? (
            <svg width="10" height="10" viewBox="0 0 10 10">
              <rect x="1.5" width="7" height="7" rx="0.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
              <rect y="1.5" width="7" height="7" rx="0.5" fill="#101014" stroke="currentColor" strokeWidth="1.2" />
            </svg>
          ) : (
            <svg width="10" height="10" viewBox="0 0 10 10">
              <rect x="0.5" y="0.5" width="9" height="9" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" />
            </svg>
          )}
        </button>
        <button
          onClick={() => invoke(IPC.WINDOW_CLOSE).catch(() => {})}
          className="flex h-9 w-11 items-center justify-center text-zinc-400 transition-colors hover:bg-red-600 hover:text-white"
          aria-label="关闭"
        >
          <svg width="10" height="10" viewBox="0 0 10 10">
            <path d="M1 1l8 8M9 1L1 9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </div>
  );
}
