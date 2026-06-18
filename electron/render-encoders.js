const encoderDefinitions = require('../render-encoders.json');

const DEFAULT_RENDER_ENCODER_ID = 'prores_4444';

function getRenderEncoderById(id) {
  return encoderDefinitions.find((encoder) => encoder.id === id) ?? encoderDefinitions[0];
}

function replaceOutputExtension(outputPath, extension) {
  if (!outputPath) return `output.${extension}`;
  if (!/\.[^./\\]+$/.test(outputPath)) return `${outputPath}.${extension}`;
  return outputPath.replace(/\.[^./\\]+$/, `.${extension}`);
}

module.exports = {
  DEFAULT_RENDER_ENCODER_ID,
  RENDER_ENCODERS: encoderDefinitions,
  getRenderEncoderById,
  replaceOutputExtension,
};
