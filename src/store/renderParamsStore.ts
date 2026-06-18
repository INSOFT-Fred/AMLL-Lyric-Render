import { create } from 'zustand';
import type { RenderParams, RenderProgress, RenderLogEntry, StrokeSettings, ShadowSettings } from '../lib/types';
import { DEFAULT_RENDER_ENCODER_ID } from '../lib/renderEncoders';

interface RenderParamsState extends RenderParams {
  isRendering: boolean;
  renderProgress: RenderProgress | null;
  renderLogs: RenderLogEntry[];
  serverRunning: boolean;
  serverPort: number;
}

interface RenderParamsActions {
  setTtmlPath: (path: string) => void;
  setVisibleLines: (n: number) => void;
  setAlignPosition: (pos: number) => void;
  setOrigFontFamily: (f: string) => void;
  setOrigFontSize: (s: string) => void;
  setOrigFontWeight: (w: string) => void;
  setTransFontFamily: (f: string) => void;
  setTransFontSize: (s: string) => void;
  setTransFontWeight: (w: string) => void;
  setStrokeEnabled: (v: boolean) => void;
  setStrokeColor: (c: string) => void;
  setStrokeWidth: (w: number) => void;
  setShadowEnabled: (v: boolean) => void;
  setShadowOffsetX: (x: number) => void;
  setShadowOffsetY: (y: number) => void;
  setShadowBlur: (b: number) => void;
  setShadowOpacity: (o: number) => void;
  setWidth: (w: number) => void;
  setHeight: (h: number) => void;
  setFps: (fps: number) => void;
  setEncoder: (encoder: RenderParams['encoder']) => void;
  setOutputPath: (path: string) => void;
  setServerPort: (port: number) => void;
  setParallel: (v: boolean) => void;
  setConcurrency: (n: number) => void;
  setOverlapMs: (n: number) => void;
  setIsRendering: (v: boolean) => void;
  setRenderProgress: (p: RenderProgress | null) => void;
  addLog: (message: string) => void;
  setServerRunning: (v: boolean) => void;
  setServerPortState: (port: number) => void;
  resetParams: () => void;
}

const defaults: RenderParams = {
  ttmlPath: './assets/test.ttml',
  visibleLines: 3,
  alignPosition: 0.5,
  origFontFamily: 'orig-font.otf',
  origFontSize: '',
  origFontWeight: 'normal',
  transFontFamily: 'trans-font.ttf',
  transFontSize: '',
  transFontWeight: 'normal',
  stroke: { enabled: false, color: '#000000', width: 3 },
  shadow: { enabled: false, offsetX: 1, offsetY: 2, blur: 2, opacity: 0.7 },
  width: 1920,
  height: 1080,
  fps: 30,
  encoder: DEFAULT_RENDER_ENCODER_ID,
  outputPath: './output.mov',
  serverPort: 3000,
  serverHost: 'http://localhost',
  // 并行渲染选项
  parallel: false,
  concurrency: navigator.hardwareConcurrency || 4,
  overlapMs: 5000,
};

const initialState: RenderParamsState = {
  ...defaults,
  isRendering: false,
  renderProgress: null,
  renderLogs: [],
  serverRunning: false,
  serverPort: 3000,
};

export const useRenderParamsStore = create<RenderParamsState & RenderParamsActions>((set) => ({
  ...initialState,

  setTtmlPath: (path) => set({ ttmlPath: path }),
  setVisibleLines: (n) => set({ visibleLines: n }),
  setAlignPosition: (pos) => set({ alignPosition: pos }),
  setOrigFontFamily: (f) => set({ origFontFamily: f }),
  setOrigFontSize: (s) => set({ origFontSize: s }),
  setOrigFontWeight: (w) => set({ origFontWeight: w }),
  setTransFontFamily: (f) => set({ transFontFamily: f }),
  setTransFontSize: (s) => set({ transFontSize: s }),
  setTransFontWeight: (w) => set({ transFontWeight: w }),
  setStrokeEnabled: (v) => set((s) => ({ stroke: { ...s.stroke, enabled: v } })),
  setStrokeColor: (c) => set((s) => ({ stroke: { ...s.stroke, color: c } })),
  setStrokeWidth: (w) => set((s) => ({ stroke: { ...s.stroke, width: w } })),
  setShadowEnabled: (v) => set((s) => ({ shadow: { ...s.shadow, enabled: v } })),
  setShadowOffsetX: (x) => set((s) => ({ shadow: { ...s.shadow, offsetX: x } })),
  setShadowOffsetY: (y) => set((s) => ({ shadow: { ...s.shadow, offsetY: y } })),
  setShadowBlur: (b) => set((s) => ({ shadow: { ...s.shadow, blur: b } })),
  setShadowOpacity: (o) => set((s) => ({ shadow: { ...s.shadow, opacity: o } })),
  setWidth: (w) => set({ width: w }),
  setHeight: (h) => set({ height: h }),
  setFps: (fps) => set({ fps }),
  setEncoder: (encoder) => set({ encoder }),
  setOutputPath: (path) => set({ outputPath: path }),
  setServerPort: (port) => set({ serverPort: port }),
  setParallel: (v) => set({ parallel: v }),
  setConcurrency: (n) => set({ concurrency: n }),
  setOverlapMs: (n) => set({ overlapMs: n }),
  setIsRendering: (v) => set({ isRendering: v }),
  setRenderProgress: (p) => set({ renderProgress: p }),
  addLog: (message) =>
    set((s) => ({
      renderLogs: [...s.renderLogs, { timestamp: new Date().toISOString().slice(11, 19), message }],
    })),
  setServerRunning: (v) => set({ serverRunning: v }),
  setServerPortState: (port) => set({ serverPort: port }),
  resetParams: () => set(initialState),
}));
