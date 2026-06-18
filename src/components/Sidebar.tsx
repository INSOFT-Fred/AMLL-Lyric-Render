import { useRenderParamsStore } from '../store/renderParamsStore';
import { useServerStatus } from '../hooks/useServerStatus';
import { useRenderProgress } from '../hooks/useRenderProgress';
import { TTMLSelector } from './TTMLSelector';
import { FontSettings } from './FontSettings';
import { StrokeSettings } from './StrokeSettings';
import { ShadowSettings } from './ShadowSettings';
import { VisibleLinesControl } from './VisibleLinesControl';
import { OutputSettings } from './OutputSettings';
import { RenderControls } from './RenderControls';
import { RenderLog } from './RenderLog';

export function Sidebar() {
  useServerStatus();
  useRenderProgress();

  const ttmlPath = useRenderParamsStore((s) => s.ttmlPath);
  const setTtmlPath = useRenderParamsStore((s) => s.setTtmlPath);
  const visibleLines = useRenderParamsStore((s) => s.visibleLines);
  const setVisibleLines = useRenderParamsStore((s) => s.setVisibleLines);

  const [ofFamily, ofSize, ofWeight] = useRenderParamsStore((s) => [s.origFontFamily, s.origFontSize, s.origFontWeight]);
  const [tfFamily, tfSize, tfWeight] = useRenderParamsStore((s) => [s.transFontFamily, s.transFontSize, s.transFontWeight]);
  const setOrigFamily = useRenderParamsStore((s) => s.setOrigFontFamily);
  const setOrigSize = useRenderParamsStore((s) => s.setOrigFontSize);
  const setOrigWeight = useRenderParamsStore((s) => s.setOrigFontWeight);
  const setTransFamily = useRenderParamsStore((s) => s.setTransFontFamily);
  const setTransSize = useRenderParamsStore((s) => s.setTransFontSize);
  const setTransWeight = useRenderParamsStore((s) => s.setTransFontWeight);

  const stroke = useRenderParamsStore((s) => s.stroke);
  const setStrokeEnabled = useRenderParamsStore((s) => s.setStrokeEnabled);
  const setStrokeColor = useRenderParamsStore((s) => s.setStrokeColor);
  const setStrokeWidth = useRenderParamsStore((s) => s.setStrokeWidth);
  const shadow = useRenderParamsStore((s) => s.shadow);
  const setShadowEnabled = useRenderParamsStore((s) => s.setShadowEnabled);
  const setShadowOffsetX = useRenderParamsStore((s) => s.setShadowOffsetX);
  const setShadowOffsetY = useRenderParamsStore((s) => s.setShadowOffsetY);
  const setShadowBlur = useRenderParamsStore((s) => s.setShadowBlur);
  const setShadowOpacity = useRenderParamsStore((s) => s.setShadowOpacity);

  const width = useRenderParamsStore((s) => s.width);
  const height = useRenderParamsStore((s) => s.height);
  const fps = useRenderParamsStore((s) => s.fps);
  const encoder = useRenderParamsStore((s) => s.encoder);
  const outputPath = useRenderParamsStore((s) => s.outputPath);
  const setWidth = useRenderParamsStore((s) => s.setWidth);
  const setHeight = useRenderParamsStore((s) => s.setHeight);
  const setFps = useRenderParamsStore((s) => s.setFps);
  const setEncoder = useRenderParamsStore((s) => s.setEncoder);
  const setOutputPath = useRenderParamsStore((s) => s.setOutputPath);

  return (
    <div className="w-[320px] shrink-0 border-r border-zinc-800 bg-[#0d0d0f] flex flex-col overflow-hidden">
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
        {/* Source */}
        <section className="space-y-1.5">
          <h3 className="section-title">Source</h3>
          <TTMLSelector value={ttmlPath} onChange={setTtmlPath} />
        </section>

        {/* Preview */}
        <section className="space-y-3">
          <h3 className="section-title">Preview</h3>
          <VisibleLinesControl value={visibleLines} onChange={setVisibleLines} />
        </section>

        {/* Fonts */}
        <section className="space-y-3">
          <h3 className="section-title">Fonts</h3>
          <FontSettings
            label="Original Lyrics"
            fontFamily={ofFamily} fontSize={ofSize} fontWeight={ofWeight}
            onFamilyChange={setOrigFamily} onSizeChange={setOrigSize} onWeightChange={setOrigWeight}
          />
          <div className="border-t border-zinc-800/50 pt-3">
            <FontSettings
              label="Translation Lyrics"
              fontFamily={tfFamily} fontSize={tfSize} fontWeight={tfWeight}
              onFamilyChange={setTransFamily} onSizeChange={setTransSize} onWeightChange={setTransWeight}
            />
          </div>
        </section>

        {/* Effects */}
        <section className="space-y-3">
          <h3 className="section-title">Effects</h3>
          <StrokeSettings
            value={stroke}
            onEnabledChange={setStrokeEnabled}
            onColorChange={setStrokeColor}
            onWidthChange={setStrokeWidth}
          />
          <div className="border-t border-zinc-800/50 pt-3">
            <ShadowSettings
              value={shadow}
              onEnabledChange={setShadowEnabled}
              onOffsetXChange={setShadowOffsetX}
              onOffsetYChange={setShadowOffsetY}
              onBlurChange={setShadowBlur}
              onOpacityChange={setShadowOpacity}
            />
          </div>
        </section>

        {/* Output */}
        <section className="space-y-3">
          <h3 className="section-title">Output</h3>
          <OutputSettings
            width={width} height={height} fps={fps} encoder={encoder} outputPath={outputPath}
            onWidthChange={setWidth} onHeightChange={setHeight}
            onFpsChange={setFps} onEncoderChange={setEncoder} onOutputPathChange={setOutputPath}
          />
        </section>
      </div>

      {/* Render & Log */}
      <div className="shrink-0 px-4 py-3 border-t border-zinc-800 space-y-3">
        <RenderControls />
        <RenderLog />
      </div>
    </div>
  );
}
