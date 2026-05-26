import * as Slider from '@radix-ui/react-slider';

interface Props {
  value: number;
  onChange: (v: number) => void;
}

export function AlignPositionControl({ value, onChange }: Props) {
  const label = value <= 0.1 ? 'Top' : value >= 0.9 ? 'Bottom' : value >= 0.45 && value <= 0.55 ? 'Center' : '';

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="text-[11px] font-medium text-zinc-400">Align Position</label>
        <span className="text-[11px] font-semibold text-zinc-200 tabular-nums bg-zinc-800 px-2 py-0.5 rounded-md">
          {value.toFixed(2)}{label ? ` · ${label}` : ''}
        </span>
      </div>

      <Slider.Root
        className="relative flex items-center w-full h-5 cursor-pointer"
        value={[value]}
        min={0}
        max={1}
        step={0.05}
        onValueChange={([v]) => onChange(v)}
      >
        <Slider.Track className="relative w-full h-1 bg-zinc-700 rounded-full">
          <Slider.Range className="absolute h-full bg-blue-500 rounded-full" />
        </Slider.Track>
        <Slider.Thumb className="block w-3.5 h-3.5 bg-white rounded-full shadow-md hover:bg-blue-100 focus:outline-none focus:ring-2 focus:ring-blue-500/50 transition-colors" />
      </Slider.Root>

      <div className="flex justify-between text-[10px] text-zinc-600 px-0.5 select-none">
        <span>Top</span>
        <span>Center</span>
        <span>Bottom</span>
      </div>
    </div>
  );
}
