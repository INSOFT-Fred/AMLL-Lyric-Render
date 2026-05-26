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
  outputPath: string;
  serverPort: number;
  serverHost: string;
}

export interface RenderProgress {
  current: number;
  total: number;
  percent: number;
  elapsed: number;
  eta: number;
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
