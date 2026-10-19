import encoderDefinitions from '../../render-encoders.json';
import type { RenderEncoderId } from './types';

export interface RenderEncoderOption {
  id: RenderEncoderId;
  label: string;
  description: string;
  containerLabel: string;
  extension: string;
  outputName: string;
  ffmpegVideoCodec: string;
  ffmpegArgs: string[];
}

export const RENDER_ENCODERS = encoderDefinitions as RenderEncoderOption[];

export const DEFAULT_RENDER_ENCODER_ID: RenderEncoderId = 'qtrle_alpha';

export function getRenderEncoderById(id?: string | null): RenderEncoderOption {
  return RENDER_ENCODERS.find((encoder) => encoder.id === id)
    ?? RENDER_ENCODERS.find((encoder) => encoder.id === DEFAULT_RENDER_ENCODER_ID)!;
}

export function replaceOutputExtension(outputPath: string, extension: string) {
  if (!outputPath) return `./output.${extension}`;
  if (!/\.[^./\\]+$/.test(outputPath)) return `${outputPath}.${extension}`;
  return outputPath.replace(/\.[^./\\]+$/, `.${extension}`);
}
