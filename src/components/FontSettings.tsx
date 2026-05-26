interface FontSettingsProps {
  label: string;
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  onFamilyChange: (v: string) => void;
  onSizeChange: (v: string) => void;
  onWeightChange: (v: string) => void;
}

const WEIGHTS = [
  { v: '100', l: 'Thin' },
  { v: '300', l: 'Light' },
  { v: 'normal', l: 'Regular' },
  { v: '500', l: 'Medium' },
  { v: '600', l: 'Semibold' },
  { v: 'bold', l: 'Bold' },
  { v: '800', l: 'Extrabold' },
  { v: '900', l: 'Black' },
];

export function FontSettings({
  label,
  fontFamily,
  fontSize,
  fontWeight,
  onFamilyChange,
  onSizeChange,
  onWeightChange,
}: FontSettingsProps) {
  return (
    <div className="space-y-2">
      <label className="text-[11px] font-medium text-zinc-400">{label}</label>

      <input
        type="text"
        value={fontFamily}
        onChange={(e) => onFamilyChange(e.target.value)}
        placeholder="Font family (e.g. AMLL-Orig)"
        className="input-field"
      />

      <div className="flex gap-2">
        <input
          type="text"
          value={fontSize}
          onChange={(e) => onSizeChange(e.target.value)}
          placeholder="Size (e.g. 1.2em)"
          className="input-field flex-1"
        />
        <select
          value={fontWeight}
          onChange={(e) => onWeightChange(e.target.value)}
          className="input-field w-[110px] cursor-pointer"
        >
          {WEIGHTS.map((w) => (
            <option key={w.v} value={w.v} className="bg-zinc-900 text-zinc-100">
              {w.l}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
