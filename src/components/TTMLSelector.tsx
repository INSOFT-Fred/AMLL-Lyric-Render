import { IPC } from '../lib/ipc-channels';

interface Props {
  value: string;
  onChange: (v: string) => void;
}

export function TTMLSelector({ value, onChange }: Props) {
  const handleBrowse = async () => {
    const filePath = await window.electronAPI.invoke(IPC.DIALOG_OPEN, {
      filters: [{ name: 'TTML Lyrics', extensions: ['ttml', 'xml'] }],
    });
    if (filePath) onChange(filePath);
  };

  return (
    <div className="space-y-1.5">
      <label className="text-[11px] font-medium text-zinc-400">TTML File</label>
      <div className="flex gap-1.5">
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="./assets/test.ttml"
          className="input-field flex-1"
        />
        <button onClick={handleBrowse} className="btn-secondary text-[11px]">
          Browse
        </button>
      </div>
    </div>
  );
}
