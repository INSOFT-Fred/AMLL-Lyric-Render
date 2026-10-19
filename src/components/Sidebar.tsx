import { useAppStore } from '../store/appStore';
import { IPC, invoke } from '../lib/ipc';
import { RENDER_ENCODERS, getRenderEncoderById, replaceOutputExtension } from '../lib/renderEncoders';
import {
  Section,
  SliderField,
  TextField,
  NumberField,
  Segmented,
  SelectField,
  ToggleRow,
  Toggle,
} from './ui';

const FONT_WEIGHTS = [
  { value: '100', label: 'Thin' },
  { value: '300', label: 'Light' },
  { value: 'normal', label: 'Regular' },
  { value: '500', label: 'Medium' },
  { value: '600', label: 'Semibold' },
  { value: 'bold', label: 'Bold' },
  { value: '800', label: 'Extrabold' },
  { value: '900', label: 'Black' },
];

const RES_PRESETS = [
  { value: '1280x720', label: '720p', w: 1280, h: 720 },
  { value: '1920x1080', label: '1080p', w: 1920, h: 1080 },
  { value: '3840x2160', label: '4K', w: 3840, h: 2160 },
];

const FPS_PRESETS = [24, 30, 60];

async function browseFile(channel: typeof IPC.DIALOG_OPEN | typeof IPC.DIALOG_SAVE, options: object) {
  try {
    return await invoke(channel, options) as string | null;
  } catch (error) {
    const store = useAppStore.getState();
    store.appendLog(`文件选择失败: ${error instanceof Error ? error.message : String(error)}`);
    store.setConsoleOpen(true);
    return null;
  }
}

export function Sidebar() {
  return (
    <aside className="flex w-[300px] shrink-0 flex-col overflow-hidden border-r border-white/[0.06] bg-[#101014]">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <SourceSection />
        <LayoutSection />
        <FontSection />
        <EffectsSection />
        <OutputSection />
        <ParallelSection />
      </div>
    </aside>
  );
}

/* ────────────────────────── 歌词文件 ────────────────────────── */

function SourceSection() {
  const ttmlPath = useAppStore((s) => s.params.ttmlPath);
  const setParam = useAppStore((s) => s.setParam);

  const browse = async () => {
    const filePath = await browseFile(IPC.DIALOG_OPEN, {
      filters: [{ name: 'TTML Lyrics', extensions: ['ttml', 'xml'] }],
    });
    if (filePath) setParam('ttmlPath', filePath);
  };

  return (
    <Section title="歌词文件">
      <TextField value={ttmlPath} onChange={(v) => setParam('ttmlPath', v)} placeholder="./assets/test.ttml" mono onBrowse={browse} />
    </Section>
  );
}

/* ────────────────────────── 布局 ────────────────────────── */

function LayoutSection() {
  const visibleLines = useAppStore((s) => s.params.visibleLines);
  const alignPosition = useAppStore((s) => s.params.alignPosition);
  const offsetX = useAppStore((s) => s.params.offsetX);
  const offsetY = useAppStore((s) => s.params.offsetY);
  const setParam = useAppStore((s) => s.setParam);

  const alignLabel =
    alignPosition <= 0.1 ? '顶部' : alignPosition >= 0.9 ? '底部' : alignPosition >= 0.45 && alignPosition <= 0.55 ? '居中' : '';

  return (
    <Section title="布局">
      <SliderField label="可见行数" value={visibleLines} min={1} max={10} step={1} onChange={(v) => setParam('visibleLines', v)} />
      <SliderField
        label="焦点行位置"
        value={alignPosition}
        min={0}
        max={1}
        step={0.05}
        onChange={(v) => setParam('alignPosition', v)}
        format={(v) => `${v.toFixed(2)}${alignLabel ? ` · ${alignLabel}` : ''}`}
      />
      <div className="space-y-1">
        <label className="text-[11px] text-zinc-500">可见区域偏移</label>
        <div className="flex gap-2">
          <NumberField label="X" value={offsetX} min={0} step={10} suffix="px" onChange={(v) => setParam('offsetX', Math.max(0, Math.round(v)))} />
          <NumberField label="Y" value={offsetY} min={0} step={10} suffix="px" onChange={(v) => setParam('offsetY', Math.max(0, Math.round(v)))} />
        </div>
        <p className="text-[10px] leading-4 text-zinc-600">
          相对画布左上角的偏移。Y 会自动钳制保证整行可见；X 会等量压缩排版宽度以防文字越出右边界。
        </p>
      </div>
    </Section>
  );
}

/* ────────────────────────── 字体 ────────────────────────── */

function FontGroup({ title, familyKey, sizeKey, weightKey, lineHeightKey }: {
  title: string;
  familyKey: 'origFontFamily' | 'transFontFamily';
  sizeKey: 'origFontSize' | 'transFontSize';
  weightKey: 'origFontWeight' | 'transFontWeight';
  lineHeightKey: 'origLineHeight' | 'transLineHeight';
}) {
  const family = useAppStore((s) => s.params[familyKey]);
  const size = useAppStore((s) => s.params[sizeKey]);
  const weight = useAppStore((s) => s.params[weightKey]);
  const lineHeight = useAppStore((s) => s.params[lineHeightKey]);
  const setParam = useAppStore((s) => s.setParam);

  const browse = async () => {
    const filePath = await browseFile(IPC.DIALOG_OPEN, {
      filters: [{ name: 'Font Files', extensions: ['otf', 'ttf', 'ttc', 'otc', 'woff', 'woff2'] }],
      defaultPath: './assets',
    });
    if (filePath) setParam(familyKey, filePath);
  };

  // 字号以 px 存储（如 "48px"），0 = 使用 AMLL 自动字号
  const sizePx = Math.max(0, Math.round(parseFloat(size) || 0));
  const lineHeightPx = Math.max(0, Math.round(parseFloat(lineHeight) || 0));

  return (
    <div className="space-y-2">
      <span className="text-xs font-medium text-zinc-300">{title}</span>
      <TextField value={family} onChange={(v) => setParam(familyKey, v)} placeholder="字体文件路径" mono onBrowse={browse} />
      <div className="flex gap-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          <NumberField
            label="字号"
            value={sizePx}
            min={0}
            max={999}
            suffix="px"
            onChange={(v) => {
              const n = Math.max(0, Math.round(v));
              setParam(sizeKey, n > 0 ? `${n}px` : '');
            }}
          />
          <p className="pl-[34px] text-[10px] text-zinc-600">0 = 自动</p>
        </div>
        <SelectField className="w-[104px] shrink-0" value={weight} onChange={(v) => setParam(weightKey, v)} options={FONT_WEIGHTS} />
      </div>
      <div className="space-y-0.5">
        <NumberField
          label="行高"
          value={lineHeightPx}
          min={0}
          max={999}
          suffix="px"
          onChange={(v) => {
            const n = Math.max(0, Math.round(v));
            setParam(lineHeightKey, n > 0 ? `${n}px` : '');
          }}
        />
        <p className="pl-[34px] text-[10px] text-zinc-600">0 = AMLL 默认行高</p>
      </div>
    </div>
  );
}

function FontSection() {
  return (
    <Section title="字体">
      <FontGroup title="原文歌词" familyKey="origFontFamily" sizeKey="origFontSize" weightKey="origFontWeight" lineHeightKey="origLineHeight" />
      <div className="border-t border-white/[0.06] pt-3">
        <FontGroup title="翻译歌词" familyKey="transFontFamily" sizeKey="transFontSize" weightKey="transFontWeight" lineHeightKey="transLineHeight" />
      </div>
    </Section>
  );
}

/* ────────────────────────── 效果 ────────────────────────── */

function EffectsSection() {
  const stroke = useAppStore((s) => s.params.stroke);
  const shadow = useAppStore((s) => s.params.shadow);
  const unsungOpacity = useAppStore((s) => s.params.unsungOpacity);
  const transOpacity = useAppStore((s) => s.params.transOpacity);
  const patchStroke = useAppStore((s) => s.patchStroke);
  const patchShadow = useAppStore((s) => s.patchShadow);
  const setParam = useAppStore((s) => s.setParam);

  return (
    <Section title="效果">
      <ToggleRow label="描边" checked={stroke.enabled} onChange={(v) => patchStroke({ enabled: v })}>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-zinc-500">颜色</span>
          <input
            type="color"
            value={stroke.color}
            onChange={(e) => patchStroke({ color: e.target.value })}
            className="h-6 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
          />
          <span className="font-mono text-[10px] text-zinc-500">{stroke.color}</span>
        </div>
        <SliderField label="宽度" value={stroke.width} min={0.5} max={8} step={0.5} onChange={(v) => patchStroke({ width: v })} format={(v) => `${v}px`} />
      </ToggleRow>

      <div className="border-t border-white/[0.06] pt-3">
        <ToggleRow label="阴影" checked={shadow.enabled} onChange={(v) => patchShadow({ enabled: v })}>
          <div className="grid grid-cols-2 gap-x-3 gap-y-2">
            <SliderField label="偏移 X" value={shadow.offsetX} min={-8} max={8} step={1} onChange={(v) => patchShadow({ offsetX: v })} format={(v) => `${v}px`} />
            <SliderField label="偏移 Y" value={shadow.offsetY} min={-8} max={8} step={1} onChange={(v) => patchShadow({ offsetY: v })} format={(v) => `${v}px`} />
          </div>
          <SliderField label="模糊" value={shadow.blur} min={0} max={16} step={1} onChange={(v) => patchShadow({ blur: v })} format={(v) => `${v}px`} />
          <SliderField label="不透明度" value={shadow.opacity} min={0} max={1} step={0.05} onChange={(v) => patchShadow({ opacity: v })} format={(v) => v.toFixed(2)} />
        </ToggleRow>
      </div>

      <div className="space-y-2.5 border-t border-white/[0.06] pt-3">
        <span className="text-xs text-zinc-300">文字不透明度</span>
        <SliderField label="未唱到的原文" value={unsungOpacity} min={0} max={1} step={0.05} onChange={(v) => setParam('unsungOpacity', v)} format={(v) => v.toFixed(2)} />
        <SliderField label="翻译行" value={transOpacity} min={0} max={1} step={0.05} onChange={(v) => setParam('transOpacity', v)} format={(v) => v.toFixed(2)} />
      </div>
    </Section>
  );
}

/* ────────────────────────── 输出 ────────────────────────── */

function OutputSection() {
  const width = useAppStore((s) => s.params.width);
  const height = useAppStore((s) => s.params.height);
  const fps = useAppStore((s) => s.params.fps);
  const encoder = useAppStore((s) => s.params.encoder);
  const outputPath = useAppStore((s) => s.params.outputPath);
  const setParam = useAppStore((s) => s.setParam);
  const patchParams = useAppStore((s) => s.patchParams);

  const selectedEncoder = getRenderEncoderById(encoder);

  const browse = async () => {
    const filePath = await browseFile(IPC.DIALOG_SAVE, {
      encoder,
      filters: [{ name: selectedEncoder.outputName, extensions: [selectedEncoder.extension] }],
      defaultPath: replaceOutputExtension(outputPath || './output.mov', selectedEncoder.extension),
    });
    if (filePath) setParam('outputPath', filePath);
  };

  return (
    <Section title="输出" hint={`${width}×${height} · ${fps}fps`}>
      <div className="space-y-1.5">
        <label className="text-[11px] text-zinc-500">分辨率</label>
        <Segmented
          options={RES_PRESETS.map((p) => ({ value: p.value, label: p.label }))}
          value={`${width}x${height}`}
          onChange={(v) => {
            const preset = RES_PRESETS.find((p) => p.value === v);
            if (preset) patchParams({ width: preset.w, height: preset.h });
          }}
        />
        <div className="flex gap-2">
          <NumberField label="宽" value={width} min={16} onChange={(v) => setParam('width', Math.max(16, Math.round(v)))} />
          <NumberField label="高" value={height} min={16} onChange={(v) => setParam('height', Math.max(16, Math.round(v)))} />
        </div>
      </div>

      <div className="space-y-1.5">
        <label className="text-[11px] text-zinc-500">帧率</label>
        <div className="flex gap-1.5">
          <div className="flex-1">
            <Segmented
              options={FPS_PRESETS.map((f) => ({ value: f, label: `${f}` }))}
              value={fps}
              onChange={(v) => setParam('fps', v)}
            />
          </div>
          <NumberField className="w-[64px] shrink-0" value={fps} min={1} max={240} onChange={(v) => setParam('fps', Math.max(1, Math.round(v)))} />
        </div>
      </div>

      <div className="space-y-1.5">
        <label className="text-[11px] text-zinc-500">编码器（均带 Alpha 通道）</label>
        <div className="space-y-1.5">
          {RENDER_ENCODERS.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => {
                patchParams({
                  encoder: option.id,
                  outputPath: replaceOutputExtension(outputPath || './output.mov', option.extension),
                });
              }}
              className={`w-full cursor-pointer rounded-lg border px-2.5 py-2 text-left transition-all duration-150 ${
                encoder === option.id
                  ? 'border-sky-500/50 bg-sky-500/[0.08]'
                  : 'border-white/[0.07] bg-white/[0.02] hover:border-white/[0.15]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[11px] font-medium ${encoder === option.id ? 'text-sky-200' : 'text-zinc-300'}`}>
                  {option.label}
                </span>
                <span className="shrink-0 text-[10px] text-zinc-600">.{option.extension}</span>
              </div>
              <p className="mt-0.5 text-[10px] leading-4 text-zinc-500">{option.description}</p>
            </button>
          ))}
        </div>
      </div>

      <TextField
        label="输出文件"
        value={outputPath}
        onChange={(v) => setParam('outputPath', v)}
        placeholder={replaceOutputExtension('./output.mov', selectedEncoder.extension)}
        mono
        onBrowse={browse}
      />
    </Section>
  );
}

/* ────────────────────────── 并行渲染 ────────────────────────── */

function ParallelSection() {
  const parallel = useAppStore((s) => s.params.parallel);
  const concurrency = useAppStore((s) => s.params.concurrency);
  const overlapMs = useAppStore((s) => s.params.overlapMs);
  const system = useAppStore((s) => s.system);
  const setParam = useAppStore((s) => s.setParam);
  const setConcurrency = useAppStore((s) => s.setConcurrency);

  return (
    <Section title="并行渲染" hint={parallel ? `${concurrency} 进程` : '关闭'}>
      <div className="flex items-center justify-between">
        <div>
          <div className="text-xs text-zinc-300">启用多进程并行</div>
          <div className="mt-0.5 text-[10px] leading-4 text-zinc-600">按帧区间切分为多段同时渲染，完成后统一编码</div>
        </div>
        <Toggle checked={parallel} onChange={(v) => setParam('parallel', v)} label="并行渲染" />
      </div>

      {parallel && (
        <div className="space-y-2.5 border-l border-white/[0.07] pl-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-[11px] text-zinc-500">并发进程数</label>
              {system && (
                <span className="text-[10px] text-zinc-600">
                  物理核心 {system.physicalCores} · 逻辑核心 {system.logicalCores}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <NumberField
                className="w-[72px]"
                value={concurrency}
                min={1}
                max={system?.logicalCores ?? 32}
                onChange={(v) => setConcurrency(Math.max(1, Math.round(v)))}
              />
              {system && concurrency !== system.physicalCores && (
                <button
                  type="button"
                  onClick={() => setConcurrency(system.physicalCores)}
                  className="cursor-pointer text-[10px] text-sky-400 hover:text-sky-300"
                >
                  重置为 {system.physicalCores}
                </button>
              )}
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-[11px] text-zinc-500">预热 Overlap</label>
            <NumberField
              className="w-[112px]"
              value={overlapMs}
              min={0}
              max={20000}
              step={500}
              suffix="ms"
              onChange={(v) => setParam('overlapMs', Math.max(0, Math.round(v)))}
            />
            <p className="text-[10px] leading-4 text-zinc-600">每段起点前额外推进的时长，用于消除分段边界的动画跳变</p>
          </div>
        </div>
      )}
    </Section>
  );
}
