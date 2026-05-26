// Minimal stub —— PixiJS 内部已弃用 url 工具，推荐使用原生 URL API
// 我们只提供被 @pixi/utils/lib/url.mjs 引用的三个函数
export function parse(urlStr) {
  try {
    const u = new URL(urlStr);
    return {
      protocol: u.protocol,
      host: u.host,
      hostname: u.hostname,
      port: u.port,
      pathname: u.pathname,
      search: u.search,
      hash: u.hash,
      href: u.href,
    };
  } catch {
    return {};
  }
}
export function format() {
  return "";
}
export function resolve(from, to) {
  try {
    return new URL(to, from).href;
  } catch {
    return to;
  }
}