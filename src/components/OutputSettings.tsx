import { IPC } from '../lib/ipc-channels';
import { useRenderParamsStore } from '../store/renderParamsStore';
import { RENDER_ENCODERS, getRenderEncoderById, replaceOutputExtension } from '../lib/renderEncoders';
import type { RenderEncoderId } from '../lib/types';

interface Props {
  width: number; height: number; fps: number; encoder: RenderEncoderId; outputPath: string;
  onWidthChange: (v: number) => void; onHeightChange: (v: number) => void;
  onFpsChange: (v: number) => void; onEncoderChange: (v: RenderEncoderId) => void; onOutputPathChange: (v: string) => void;
}

const RES_PRESETS = [
  { label: '720p', w: 1280, h: 720 },
  { label: '1080p', w: 1920, h: 1080 },
  { label: '4K', w: 3840, h: 2160 },
];
const FPS_PRESETS = [24, 30, 60];

export function OutputSettings({
  width, height, fps, encoder, outputPath,
  onWidthChange, onHeightChange, onFpsChange, onEncoderChange, onOutputPathChange,
}: Props) {
  const selectedEncoder = getRenderEncoderById(encoder);

  const handleBrowse = async () => {
    const filePath = await window.electronAPI.invoke(IPC.DIALOG_SAVE, {
      encoder,
      filters: [{ name: selectedEncoder.outputName, extensions: [selectedEncoder.extension] }],
      defaultPath: replaceOutputExtension(outputPath || './output.mov', selectedEncoder.extension),
    });
    if (filePath) onOutputPathChange(filePath);
  };

  return (
    <div className="space-y-3">
      {/* Resolution */}
      <div className="space-y-1.5">
        <label className="text-[11px] font-medium text-zinc-400">Resolution</label>
        <div className="flex gap-1">
          {RES_PRESETS.map((p) => (
            <button
              key={p.label}
              onClick={() => { onWidthChange(p.w); onHeightChange(p.h); }}
              className={`flex-1 h-7 text-[11px] font-medium rounded-md border transition-all duration-150 cursor-pointer ${
                width === p.w && height === p.h
                  ? 'bg-blue-600/15 border-blue-500/50 text-blue-400'
                  : 'bg-zinc-800/50 border-zinc-700 text-zinc-400 hover:border-zinc-600 hover:text-zinc-300'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <div className="flex-1 flex items-center gap-1.5">
            <span className="text-[10px] font-medium text-zinc-600 w-3">W</span>
            <input type="number" value={width} onChange={(e) => onWidthChange(parseInt(e.target.value, 10) || 0)} className="input-field" />
          </div>
          <div className="flex-1 flex items-center gap-1.5">
            <span className="text-[10px] font-medium text-zinc-600 w-3">H</span>
            <input type="number" value={height} onChange={(e) => onHeightChange(parseInt(e.target.value, 10) || 0)} className="input-field" />
          </div>
        </div>
      </div>

      {/* FPS */}
      <div className="space-y-1.5">
        <label className="text-[11px] font-medium text-zinc-400">Frame Rate</label>
        <div className="flex gap-1">
          {FPS_PRESETS.map((f) => (
            <button
              key={f}
              onClick={() => onFpsChange(f)}
              className={`flex-1 h-7 text-[11px] font-medium rounded-md border transition-all duration-150 cursor-pointer ${
                fps === f
                  ? 'bg-blue-600/15 border-blue-500/50 text-blue-400'
                  : 'bg-zinc-800/50 border-zinc-700 text-zinc-400 hover:border-zinc-600 hover:text-zinc-300'
              }`}
            >
              {f} fps
            </button>
          ))}
          <input type="number" value={fps} onChange={(e) => onFpsChange(parseInt(e.target.value, 10) || 0)} className="input-field w-[56px] text-center" />
        </div>
      </div>

      {/* Output path */}
      <div className="space-y-1.5">
        <label className="text-[11px] font-medium text-zinc-400">Output File</label>
        <div className="space-y-1.5 rounded-lg border border-zinc-800 bg-zinc-900/40 p-2.5">
          <div className="flex items-center justify-between gap-3">
            <label className="text-[11px] font-medium text-zinc-300">Encoder</label>
            <span className="text-[10px] text-zinc-500">{selectedEncoder.containerLabel} · .{selectedEncoder.extension}</span>
          </div>
          <div className="space-y-1.5">
            {RENDER_ENCODERS.map((option) => (
              <button
                key={option.id}
                onClick={() => {
                  onEncoderChange(option.id as RenderEncoderId);
                  onOutputPathChange(replaceOutputExtension(outputPath || './output.mov', option.extension));
                }}
                className={`w-full rounded-md border px-2.5 py-2 text-left transition-all duration-150 cursor-pointer ${
                  encoder === option.id
                    ? 'bg-blue-600/12 border-blue-500/50 text-blue-100'
                    : 'bg-zinc-950/50 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] font-medium">{option.label}</span>
                  <span className="text-[10px] text-zinc-500">{option.containerLabel}</span>
                </div>
                <p className="mt-1 text-[10px] leading-4 text-zinc-500">{option.description}</p>
              </button>
            ))}
          </div>
        </div>
        <div className="flex gap-1.5">
          <input
            type="text"
            value={outputPath}
            onChange={(e) => onOutputPathChange(e.target.value)}
            placeholder={replaceOutputExtension('./output.mov', selectedEncoder.extension)}
            className="input-field flex-1"
          />
          <button onClick={handleBrowse} className="btn-secondary text-[11px]">Browse</button>
        </div>
        <p className="text-[10px] leading-4 text-zinc-500">
          所有可选编码器都默认输出带 Alpha 通道的文件；当前容器为 {selectedEncoder.containerLabel}。
        </p>
      </div>

      {/* Parallel Rendering */}
      <ParallelSettings />
    </div>
  );
}

function ParallelSettings() {
  const parallel = useRenderParamsStore((s) => s.parallel);
  const concurrency = useRenderParamsStore((s) => s.concurrency);
  const overlapMs = useRenderParamsStore((s) => s.overlapMs);
  const setParallel = useRenderParamsStore((s) => s.setParallel);
  const setConcurrency = useRenderParamsStore((s) => s.setConcurrency);
  const setOverlapMs = useRenderParamsStore((s) => s.setOverlapMs);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <label className="text-[11px] font-medium text-zinc-400">Parallel Rendering</label>
        <button
          onClick={() => setParallel(!parallel)}
          className={`w-9 h-5 rounded-full transition-all duration-200 cursor-pointer ${
            parallel ? 'bg-blue-600' : 'bg-zinc-700'
          }`}
        >
          <div className={`w-4 h-4 rounded-full bg-white transition-transform duration-200 ${
            parallel ? 'translate-x-[18px]' : 'translate-x-[2px]'
          }`} />
        </button>
      </div>

      {parallel && (
        <div className="space-y-2 pl-2 border-l-2 border-zinc-700">
          <div className="flex items-center gap-2">
            <span className="text-[10px] text-zinc-500 w-16 shrink-0">Workers</span>
            <input
              type="number"
              min={1} max={16}
              value={concurrency}
              onChange={(e) => setConcurrency(Math.max(1, parseInt(e.target.value, 10) || 1))}
              className="input-field w-16 text-center"
            />
            <span className="text-[10px] text-zinc-600">并发进程数（自动均分帧数）</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] text-zinc-500 w-16 shrink-0">Overlap</span>
            <input
              type="number"
              min={0} max={10000} step={100}
              value={overlapMs}
              onChange={(e) => setOverlapMs(Math.max(0, parseInt(e.target.value, 10) || 0))}
              className="input-field w-16 text-center"
            />
            <span className="text-[10px] text-zinc-600">ms 预热 overlap</span>
          </div>
        </div>
      )}
    </div>
  );
}
