import type { RenderParams } from './types';

/**
 * 构造预览页 URL。
 *
 * 与 render-core.js 的 buildPageUrl 保持一一对应（外加 preview=1 启用播放控制器），
 * 预览与最终渲染共用同一个页面、同一套参数，从而保证所见即所得。
 * vw/vh 仅用于在分辨率变化时触发预览重载，页面本身不消费。
 */
export function buildPreviewUrl(p: RenderParams): string {
  const q = new URLSearchParams();
  q.set('preview', '1');
  q.set('visibleLines', String(p.visibleLines));
  q.set('ttmlPath', p.ttmlPath);
  if (Number.isFinite(p.alignPosition)) q.set('alignPosition', String(p.alignPosition));
  if (p.origFontFamily) q.set('origFontFamily', p.origFontFamily);
  if (p.transFontFamily) q.set('transFontFamily', p.transFontFamily);
  if (p.origFontSize) q.set('origFontSize', p.origFontSize);
  if (p.transFontSize) q.set('transFontSize', p.transFontSize);
  if (p.origFontWeight) q.set('origFontWeight', p.origFontWeight);
  if (p.transFontWeight) q.set('transFontWeight', p.transFontWeight);
  if (p.origLineHeight) q.set('origLineHeight', p.origLineHeight);
  if (p.transLineHeight) q.set('transLineHeight', p.transLineHeight);
  if (p.stroke.enabled) {
    q.set('strokeEnabled', '1');
    q.set('strokeColor', p.stroke.color);
    q.set('strokeWidth', String(p.stroke.width));
  }
  if (p.shadow.enabled) {
    q.set('shadowEnabled', '1');
    q.set('shadowOffsetX', String(p.shadow.offsetX));
    q.set('shadowOffsetY', String(p.shadow.offsetY));
    q.set('shadowBlur', String(p.shadow.blur));
    q.set('shadowOpacity', String(p.shadow.opacity));
  }
  if (Number.isFinite(p.unsungOpacity)) q.set('unsungOpacity', String(p.unsungOpacity));
  if (Number.isFinite(p.transOpacity)) q.set('transOpacity', String(p.transOpacity));
  if (Number.isFinite(p.offsetX) && p.offsetX !== 0) q.set('offsetX', String(p.offsetX));
  if (Number.isFinite(p.offsetY) && p.offsetY !== 0) q.set('offsetY', String(p.offsetY));
  q.set('vw', String(p.width));
  q.set('vh', String(p.height));
  const url = new URL(p.serverHost);
  url.port = String(p.serverPort);
  url.pathname = '/';
  url.search = q.toString();
  url.hash = '';
  return url.toString();
}

export function formatTimeMs(ms: number): string {
  if (!Number.isFinite(ms)) return '--:--';
  const clamped = Math.max(0, ms);
  const totalSeconds = Math.floor(clamped / 1000);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatDurationSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '--';
  const s = Math.round(sec);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m${String(s % 60).padStart(2, '0')}s`;
}
