import encoderDefinitions from '../../render-encoders.json';

export interface RenderEncoderOption {
  id: string;
  label: string;
  description: string;
  containerLabel: string;
  extension: string;
  outputName: string;
  ffmpegVideoCodec: string;
  ffmpegArgs: string[];
}

export const RENDER_ENCODERS = encoderDefinitions as RenderEncoderOption[];

export type RenderEncoderId = (typeof RENDER_ENCODERS)[number]['id'];

export const DEFAULT_RENDER_ENCODER_ID: RenderEncoderId = 'prores_4444';

export function getRenderEncoderById(id?: string | null): RenderEncoderOption {
  return RENDER_ENCODERS.find((encoder) => encoder.id === id) ?? RENDER_ENCODERS[0];
}

export function replaceOutputExtension(outputPath: string, extension: string) {
  if (!outputPath) return `./output.${extension}`;
  if (!/\.[^./\\]+$/.test(outputPath)) return `${outputPath}.${extension}`;
  return outputPath.replace(/\.[^./\\]+$/, `.${extension}`);
}
