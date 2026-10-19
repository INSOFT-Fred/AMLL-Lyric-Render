import { create } from 'zustand';
import type {
  RenderParams,
  RenderProgress,
  RenderLogEntry,
  StrokeSettings,
  ShadowSettings,
  SystemInfo,
} from '../lib/types';
import { DEFAULT_RENDER_ENCODER_ID } from '../lib/renderEncoders';

const MAX_LOG_ENTRIES = 2000;

export type RenderStatus = 'idle' | 'running' | 'done' | 'error';

const defaultParams: RenderParams = {
  ttmlPath: './assets/test.ttml',
  visibleLines: 1,
  alignPosition: 0.5,
  origFontFamily: 'orig-font.otf',
  origFontSize: '',
  origFontWeight: 'normal',
  origLineHeight: '',
  transFontFamily: 'trans-font.ttf',
  transFontSize: '',
  transFontWeight: 'normal',
  transLineHeight: '',
  stroke: { enabled: false, color: '#000000', width: 3 },
  shadow: { enabled: false, offsetX: 1, offsetY: 2, blur: 2, opacity: 0.7 },
  // AMLL 原生值：焦点行未唱部分 0.4，翻译行 0.3
  unsungOpacity: 0.4,
  transOpacity: 0.3,
  offsetX: 0,
  offsetY: 0,
  width: 1920,
  height: 1080,
  fps: 30,
  encoder: DEFAULT_RENDER_ENCODER_ID,
  outputPath: './output.mov',
  serverPort: 3000,
  serverHost: 'http://localhost',
  parallel: false,
  // 占位值；system:info 返回后若用户未改过则替换为物理核心数
  concurrency: 8,
  overlapMs: 5000,
};

interface AppState {
  params: RenderParams;
  concurrencyTouched: boolean;
  system: SystemInfo | null;
  serverRunning: boolean;

  renderStatus: RenderStatus;
  renderError: string | null;
  lastOutputPath: string | null;
  renderStartedAt: number | null;
  progress: RenderProgress | null;
  logs: RenderLogEntry[];
  consoleOpen: boolean;
}

interface AppActions {
  setParam: <K extends keyof RenderParams>(key: K, value: RenderParams[K]) => void;
  patchParams: (patch: Partial<RenderParams>) => void;
  patchStroke: (patch: Partial<StrokeSettings>) => void;
  patchShadow: (patch: Partial<ShadowSettings>) => void;
  setConcurrency: (n: number) => void;
  setSystem: (info: SystemInfo) => void;
  setServerRunning: (running: boolean) => void;

  markRenderStarted: () => void;
  markRenderDone: (outputPath: string) => void;
  markRenderError: (error: string) => void;
  markRenderCancelled: () => void;
  setProgress: (p: RenderProgress) => void;
  appendLog: (message: string) => void;
  clearLogs: () => void;
  setConsoleOpen: (open: boolean) => void;
}

function logTimestamp() {
  return new Date().toLocaleTimeString('zh-CN', { hour12: false });
}

export const useAppStore = create<AppState & AppActions>((set) => ({
  params: defaultParams,
  concurrencyTouched: false,
  system: null,
  serverRunning: false,

  renderStatus: 'idle',
  renderError: null,
  lastOutputPath: null,
  renderStartedAt: null,
  progress: null,
  logs: [],
  consoleOpen: false,

  setParam: (key, value) => set((s) => ({ params: { ...s.params, [key]: value } })),
  patchParams: (patch) => set((s) => ({ params: { ...s.params, ...patch } })),
  patchStroke: (patch) =>
    set((s) => ({ params: { ...s.params, stroke: { ...s.params.stroke, ...patch } } })),
  patchShadow: (patch) =>
    set((s) => ({ params: { ...s.params, shadow: { ...s.params.shadow, ...patch } } })),
  setConcurrency: (n) =>
    set((s) => ({ concurrencyTouched: true, params: { ...s.params, concurrency: n } })),
  setSystem: (info) =>
    set((s) => ({
      system: info,
      // 默认并发取物理核心数（而非逻辑核心数），除非用户已手动修改
      params: s.concurrencyTouched
        ? s.params
        : { ...s.params, concurrency: info.physicalCores },
    })),
  setServerRunning: (running) => set({ serverRunning: running }),

  markRenderStarted: () =>
    set({
      renderStatus: 'running',
      renderError: null,
      lastOutputPath: null,
      renderStartedAt: Date.now(),
      progress: null,
      logs: [],
    }),
  markRenderDone: (outputPath) =>
    set({ renderStatus: 'done', lastOutputPath: outputPath, renderStartedAt: null }),
  markRenderError: (error) =>
    set({ renderStatus: 'error', renderError: error, renderStartedAt: null }),
  markRenderCancelled: () =>
    set({ renderStatus: 'idle', renderStartedAt: null, renderError: null, progress: null }),
  setProgress: (p) => set({ progress: p }),
  appendLog: (message) =>
    set((s) => {
      const logs = [...s.logs, { timestamp: logTimestamp(), message }];
      return { logs: logs.length > MAX_LOG_ENTRIES ? logs.slice(-MAX_LOG_ENTRIES) : logs };
    }),
  clearLogs: () => set({ logs: [] }),
  setConsoleOpen: (open) => set({ consoleOpen: open }),
}));
