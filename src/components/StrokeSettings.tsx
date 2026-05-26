import * as Slider from '@radix-ui/react-slider';
import type { StrokeSettings as StrokeSettingsType } from '../lib/types';

interface Props {
  value: StrokeSettingsType;
  onEnabledChange: (v: boolean) => void;
  onColorChange: (c: string) => void;
  onWidthChange: (w: number) => void;
}

export function StrokeSettings({ value, onEnabledChange, onColorChange, onWidthChange }: Props) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <label className="text-[11px] font-medium text-zinc-400">Stroke</label>
        <button
          type="button"
          onClick={() => onEnabledChange(!value.enabled)}
          className={`w-8 h-4 rounded-full transition-colors relative ${
            value.enabled ? 'bg-blue-500' : 'bg-zinc-700'
          }`}
        >
          <span
            className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-transform ${
              value.enabled ? 'left-[18px]' : 'left-0.5'
            }`}
          />
        </button>
      </div>

      {value.enabled && (
        <>
          <div className="flex items-center gap-2">
            <label className="text-[10px] text-zinc-500 w-8 shrink-0">Color</label>
            <input
              type="color"
              value={value.color}
              onChange={(e) => onColorChange(e.target.value)}
              className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent p-0"
            />
            <span className="text-[10px] text-zinc-500 font-mono">{value.color}</span>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="text-[10px] text-zinc-500">Width</label>
              <span className="text-[10px] tabular-nums text-zinc-300">{value.width}px</span>
            </div>
            <Slider.Root
              className="relative flex items-center w-full h-5 cursor-pointer"
              value={[value.width]}
              min={1}
              max={8}
              step={0.5}
              onValueChange={([v]) => onWidthChange(v)}
            >
              <Slider.Track className="relative w-full h-1 bg-zinc-700 rounded-full">
                <Slider.Range className="absolute h-full bg-blue-500 rounded-full" />
              </Slider.Track>
              <Slider.Thumb className="block w-3 h-3 bg-white rounded-full shadow-md hover:bg-blue-100 focus:outline-none" />
            </Slider.Root>
          </div>
        </>
      )}
    </div>
  );
}
