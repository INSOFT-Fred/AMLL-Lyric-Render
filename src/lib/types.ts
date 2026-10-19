export interface StrokeSettings {
  enabled: boolean;
  color: string;
  width: number;
}

export interface ShadowSettings {
  enabled: boolean;
  offsetX: number;
  offsetY: number;
  blur: number;
  opacity: number;
}

export type RenderEncoderId = 'prores_4444' | 'qtrle_alpha' | 'ffv1_alpha' | 'vp9_alpha_webm';

export interface RenderParams {
  ttmlPath: string;
  visibleLines: number;
  alignPosition: number;
  origFontFamily: string;
  origFontSize: string;
  origFontWeight: string;
  /** 原文行高（CSS 长度；空字符串表示使用 AMLL 默认值） */
  origLineHeight: string;
  transFontFamily: string;
  transFontSize: string;
  transFontWeight: string;
  /** 翻译行高（CSS 长度；空字符串表示使用 AMLL 默认值） */
  transLineHeight: string;
  stroke: StrokeSettings;
  shadow: ShadowSettings;
  /** 未唱到原词的遮罩不透明度（焦点行基准，AMLL 原生 0.4；非焦点行按比例联动） */
  unsungOpacity: number;
  /** 翻译行不透明度（AMLL 原生 0.3） */
  transOpacity: number;
  /** 可见区域在画布上的水平偏移（px，等量压缩排版宽度以保证行完整） */
  offsetX: number;
  /** 可见区域在画布上的垂直偏移（px，自动钳制以保证行完整） */
  offsetY: number;
  width: number;
  height: number;
  fps: number;
  encoder: RenderEncoderId;
  outputPath: string;
  serverPort: number;
  serverHost: string;
  // 并行渲染
  parallel: boolean;
  concurrency: number;
  overlapMs: number;
}

export type RenderPhase =
  | 'idle'
  | 'planning'
  | 'rendering'
  | 'assembling'
  | 'encoding'
  | 'cleanup'
  | 'done'
  | 'error';

export interface WorkerState {
  workerId: number | string;
  segmentIndex: number;
  status: 'warming' | 'rendering' | 'done' | 'error';
  percent: number;
  localFrames?: number;
  localTotal?: number;
  elapsed: number;
  eta: number;
}

export interface SegmentState {
  segmentIndex: number;
  status: 'queued' | 'warming' | 'rendering' | 'done' | 'error';
  outputStartFrame: number;
  outputEndFrameExclusive: number;
  videoPath?: string;
}

export interface OverallProgress {
  currentFrames: number;
  totalFrames: number;
  percent: number;
  elapsed: number;
  eta: number;
  activeWorkers: number;
  completedSegments: number;
  totalSegments: number;
}

export interface EncodingProgress {
  currentFrames: number;
  totalFrames: number;
  percent: number;
  fps: number;
  speed: string;
  elapsed: number;
  eta: number;
}

export interface AssemblingProgress {
  current: number;
  total: number;
}

export interface RenderProgress {
  phase: RenderPhase;
  overall: OverallProgress;
  workers: WorkerState[];
  segments: SegmentState[];
  encoding?: EncodingProgress | null;
  assembling?: AssemblingProgress | null;
}

export interface RenderLogEntry {
  timestamp: string;
  message: string;
}

export interface SystemInfo {
  physicalCores: number;
  logicalCores: number;
}

/** 预览页 __amllPreviewControl.getState() 的返回值 */
export interface PreviewState {
  time: number;
  startTime: number;
  endTime: number;
  paused: boolean;
}

declare global {
  interface Window {
    electronAPI: {
      invoke: (channel: string, ...args: any[]) => Promise<any>;
      on: (channel: string, callback: (...args: any[]) => void) => () => void;
    };
  }
}
