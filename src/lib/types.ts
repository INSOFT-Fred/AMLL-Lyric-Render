export interface LyricWord {
  startTime: number;
  endTime: number;
  word: string;
}

export interface LyricLine {
  words: LyricWord[];
  translatedLyric: string;
  romanLyric: string;
  startTime: number;
  endTime: number;
  isBG: boolean;
  isDuet: boolean;
}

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
  transFontFamily: string;
  transFontSize: string;
  transFontWeight: string;
  stroke: StrokeSettings;
  shadow: ShadowSettings;
  width: number;
  height: number;
  fps: number;
  encoder: RenderEncoderId;
  outputPath: string;
  serverPort: number;
  serverHost: string;
  // 并行渲染参数
  parallel?: boolean;
  concurrency?: number;
  overlapMs?: number;
}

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
  status: 'queued' | 'warming' | 'rendering' | 'encoding' | 'encoded' | 'done' | 'error';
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

export interface RenderProgress {
  phase: 'idle' | 'planning' | 'rendering' | 'encoding' | 'concat' | 'cleanup' | 'done' | 'error';
  overall: OverallProgress;
  workers: WorkerState[];
  segments: SegmentState[];
}

export interface RenderLogEntry {
  timestamp: string;
  message: string;
}

export interface ServerEvent {
  type: 'started' | 'stopped' | 'error';
  port?: number;
  error?: string;
}

export type PreviewSettings = Pick<
  RenderParams,
  | 'visibleLines'
  | 'origFontFamily'
  | 'origFontSize'
  | 'origFontWeight'
  | 'transFontFamily'
  | 'transFontSize'
  | 'transFontWeight'
  | 'stroke'
  | 'shadow'
>;

declare global {
  interface Window {
    electronAPI: {
      invoke: (channel: string, ...args: any[]) => Promise<any>;
      on: (channel: string, callback: (...args: any[]) => void) => () => void;
    };
  }
}
