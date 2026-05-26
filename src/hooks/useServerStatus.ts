import { useEffect } from 'react';
import { useRenderParamsStore } from '../store/renderParamsStore';
import { IPC_EVENTS } from '../lib/ipc-channels';

export function useServerStatus() {
  const setServerRunning = useRenderParamsStore((s) => s.setServerRunning);
  const setServerPortState = useRenderParamsStore((s) => s.setServerPortState);

  useEffect(() => {
    const unsubscribe = window.electronAPI.on(IPC_EVENTS.SERVER_EVENT, (event: any) => {
      if (event.type === 'started') {
        setServerRunning(true);
        if (event.port) setServerPortState(event.port);
      } else if (event.type === 'stopped') {
        setServerRunning(false);
      } else if (event.type === 'error') {
        setServerRunning(false);
        console.error('[server]', event.error);
      }
    });

    return unsubscribe;
  }, [setServerRunning, setServerPortState]);
}
