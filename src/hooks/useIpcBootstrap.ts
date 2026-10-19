import { useEffect } from 'react';
import { useAppStore } from '../store/appStore';
import { IPC, IPC_EVENTS, invoke, on } from '../lib/ipc';
import type { RenderProgress } from '../lib/types';

/**
 * 应用级 IPC 桥接：只在 App 挂载时执行一次。
 *
 * - 订阅渲染进度 / 日志 / 完成 / 错误事件
 * - 订阅服务器事件，并主动轮询 server:status 以发现启动及异常退出
 *   （修复旧版预览空白问题：server:event 可能在渲染进程订阅前就已发出）
 * - 获取系统信息（物理核心数 → 并行渲染默认并发）
 */
export function useIpcBootstrap() {
  useEffect(() => {
    let cancelled = false;
    let serverEventVersion = 0;

    const unsubProgress = on(IPC_EVENTS.RENDER_PROGRESS, (data: RenderProgress) => {
      const s = useAppStore.getState();
      if (s.renderStatus === 'running') s.setProgress(data);
    });

    const unsubLog = on(IPC_EVENTS.RENDER_LOG, (data: { message: string }) => {
      useAppStore.getState().appendLog(data.message);
    });

    const unsubComplete = on(IPC_EVENTS.RENDER_COMPLETE, (data: { outputPath: string }) => {
      const s = useAppStore.getState();
      if (s.renderStatus !== 'running') return;
      s.appendLog(`渲染完成 → ${data.outputPath}`);
      s.markRenderDone(data.outputPath);
    });

    const unsubError = on(IPC_EVENTS.RENDER_ERROR, (data: { error: string }) => {
      const s = useAppStore.getState();
      if (s.renderStatus !== 'running') return;
      s.appendLog(`错误: ${data.error}`);
      s.markRenderError(data.error);
    });

    const unsubServer = on(IPC_EVENTS.SERVER_EVENT, (event: { type: string; port?: number }) => {
      serverEventVersion++;
      const s = useAppStore.getState();
      if (event.type === 'started') {
        if (event.port) s.setParam('serverPort', event.port);
        s.setServerRunning(true);
      }
      else if (event.type === 'stopped' || event.type === 'error') s.setServerRunning(false);
    });

    // 系统信息（一次性）
    invoke(IPC.SYSTEM_INFO)
      .then((info) => {
        if (!cancelled && info) useAppStore.getState().setSystem(info);
      })
      .catch(() => {});

    // 后端异常退出可能没有 server:event；低频轮询同时负责恢复与失联检测。
    let timer: ReturnType<typeof setTimeout> | null = null;
    const checkServer = async () => {
      const eventVersion = serverEventVersion;
      try {
        const status = await invoke(IPC.SERVER_STATUS);
        if (cancelled) return;
        if (eventVersion === serverEventVersion) {
          const s = useAppStore.getState();
          if (status?.port && s.params.serverPort !== status.port) s.setParam('serverPort', status.port);
          s.setServerRunning(Boolean(status?.running));
        }
      } catch (_) {
        /* keep polling */
      }
      if (!cancelled) timer = setTimeout(checkServer, 1500);
    };
    checkServer();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      unsubProgress();
      unsubLog();
      unsubComplete();
      unsubError();
      unsubServer();
    };
  }, []);
}
