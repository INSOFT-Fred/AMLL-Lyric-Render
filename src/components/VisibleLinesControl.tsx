import * as Slider from '@radix-ui/react-slider';

interface Props {
  value: number;
  onChange: (v: number) => void;
}

export function VisibleLinesControl({ value, onChange }: Props) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="text-[11px] font-medium text-zinc-400">Visible Lines</label>
        <span className="text-[11px] font-semibold text-zinc-200 tabular-nums bg-zinc-800 px-2 py-0.5 rounded-md min-w-[28px] text-center">
          {value}
        </span>
      </div>

      <Slider.Root
        className="relative flex items-center w-full h-5 cursor-pointer"
        value={[value]}
        min={1}
        max={10}
        step={1}
        onValueChange={([v]) => onChange(v)}
      >
        <Slider.Track className="relative w-full h-1 bg-zinc-700 rounded-full">
          <Slider.Range className="absolute h-full bg-blue-500 rounded-full" />
        </Slider.Track>
        <Slider.Thumb className="block w-3.5 h-3.5 bg-white rounded-full shadow-md hover:bg-blue-100 focus:outline-none focus:ring-2 focus:ring-blue-500/50 transition-colors" />
      </Slider.Root>

      <div className="flex justify-between text-[10px] text-zinc-600 px-0.5 select-none">
        {[1, 3, 5, 7, 10].map((n) => (
          <span key={n} className={value === n ? 'text-blue-400' : ''}>{n}</span>
        ))}
      </div>
    </div>
  );
}
