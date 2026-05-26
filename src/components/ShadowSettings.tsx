import * as Slider from '@radix-ui/react-slider';
import type { ShadowSettings as ShadowSettingsType } from '../lib/types';

interface Props {
  value: ShadowSettingsType;
  onEnabledChange: (v: boolean) => void;
  onOffsetXChange: (x: number) => void;
  onOffsetYChange: (y: number) => void;
  onBlurChange: (b: number) => void;
  onOpacityChange: (o: number) => void;
}

export function ShadowSettings({ value, onEnabledChange, onOffsetXChange, onOffsetYChange, onBlurChange, onOpacityChange }: Props) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <label className="text-[11px] font-medium text-zinc-400">Shadow</label>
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
          <div className="grid grid-cols-2 gap-2">
            <div>
              <div className="flex items-center justify-between">
                <label className="text-[10px] text-zinc-500">Offset X</label>
                <span className="text-[10px] tabular-nums text-zinc-300">{value.offsetX}px</span>
              </div>
              <Slider.Root
                className="relative flex items-center w-full h-5 cursor-pointer"
                value={[value.offsetX]}
                min={-8}
                max={8}
                step={1}
                onValueChange={([v]) => onOffsetXChange(v)}
              >
                <Slider.Track className="relative w-full h-1 bg-zinc-700 rounded-full">
                  <Slider.Range className="absolute h-full bg-blue-500 rounded-full" />
                </Slider.Track>
                <Slider.Thumb className="block w-3 h-3 bg-white rounded-full shadow-md hover:bg-blue-100 focus:outline-none" />
              </Slider.Root>
            </div>
            <div>
              <div className="flex items-center justify-between">
                <label className="text-[10px] text-zinc-500">Offset Y</label>
                <span className="text-[10px] tabular-nums text-zinc-300">{value.offsetY}px</span>
              </div>
              <Slider.Root
                className="relative flex items-center w-full h-5 cursor-pointer"
                value={[value.offsetY]}
                min={-8}
                max={8}
                step={1}
                onValueChange={([v]) => onOffsetYChange(v)}
              >
                <Slider.Track className="relative w-full h-1 bg-zinc-700 rounded-full">
                  <Slider.Range className="absolute h-full bg-blue-500 rounded-full" />
                </Slider.Track>
                <Slider.Thumb className="block w-3 h-3 bg-white rounded-full shadow-md hover:bg-blue-100 focus:outline-none" />
              </Slider.Root>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="text-[10px] text-zinc-500">Blur</label>
              <span className="text-[10px] tabular-nums text-zinc-300">{value.blur}px</span>
            </div>
            <Slider.Root
              className="relative flex items-center w-full h-5 cursor-pointer"
              value={[value.blur]}
              min={0}
              max={16}
              step={1}
              onValueChange={([v]) => onBlurChange(v)}
            >
              <Slider.Track className="relative w-full h-1 bg-zinc-700 rounded-full">
                <Slider.Range className="absolute h-full bg-blue-500 rounded-full" />
              </Slider.Track>
              <Slider.Thumb className="block w-3 h-3 bg-white rounded-full shadow-md hover:bg-blue-100 focus:outline-none" />
            </Slider.Root>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="text-[10px] text-zinc-500">Opacity</label>
              <span className="text-[10px] tabular-nums text-zinc-300">{value.opacity.toFixed(1)}</span>
            </div>
            <Slider.Root
              className="relative flex items-center w-full h-5 cursor-pointer"
              value={[value.opacity]}
              min={0}
              max={1}
              step={0.05}
              onValueChange={([v]) => onOpacityChange(v)}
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
