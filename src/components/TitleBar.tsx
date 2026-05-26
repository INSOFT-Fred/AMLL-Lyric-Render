import { useState, useEffect } from 'react';
import { IPC } from '../lib/ipc-channels';
import { ServerStatus } from './ServerStatus';

export function TitleBar() {
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    window.electronAPI.invoke(IPC.WINDOW_IS_MAXIMIZED).then(setIsMaximized);
  }, []);

  return (
    <div className="titlebar-drag flex items-center h-8 shrink-0 bg-[#0b0b0d] border-b border-zinc-800 select-none">
      {/* Left: App icon + name + server status */}
      <div className="titlebar-no-drag flex items-center gap-2.5 pl-3">
        <div className="w-4 h-4 rounded bg-blue-600 flex items-center justify-center">
          <span className="text-[9px] font-bold text-white">A</span>
        </div>
        <span className="text-[11px] font-medium text-zinc-300 tracking-wide">
          AMLL Lyric Render
        </span>
        <div className="w-px h-3 bg-zinc-700" />
        <ServerStatus />
      </div>

      {/* Right: window controls */}
      <div className="titlebar-no-drag flex items-center ml-auto">
        <button
          onClick={() => window.electronAPI.invoke(IPC.WINDOW_MINIMIZE)}
          className="w-10 h-8 flex items-center justify-center text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
        >
          <svg width="10" height="1.5" viewBox="0 0 10 1.5">
            <rect width="10" height="1.5" fill="currentColor" rx="0.75" />
          </svg>
        </button>
        <button
          onClick={() => {
            window.electronAPI.invoke(IPC.WINDOW_MAXIMIZE);
            setIsMaximized(!isMaximized);
          }}
          className="w-10 h-8 flex items-center justify-center text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
        >
          {isMaximized ? (
            <svg width="10" height="10" viewBox="0 0 10 10">
              <rect x="1.5" width="7" height="7" rx="0.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
              <rect y="1.5" width="7" height="7" rx="0.5" fill="#0b0b0d" stroke="currentColor" strokeWidth="1.2" />
            </svg>
          ) : (
            <svg width="10" height="10" viewBox="0 0 10 10">
              <rect x="0.5" y="0.5" width="9" height="9" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" />
            </svg>
          )}
        </button>
        <button
          onClick={() => window.electronAPI.invoke(IPC.WINDOW_CLOSE)}
          className="w-10 h-8 flex items-center justify-center text-zinc-400 hover:text-white hover:bg-red-600 transition-colors"
        >
          <svg width="10" height="10" viewBox="0 0 10 10">
            <path d="M1 1l8 8M9 1L1 9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </div>
  );
}
