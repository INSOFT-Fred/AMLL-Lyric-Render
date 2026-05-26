// ismobilejs/esm/index.js 内部做的是 export * from './isMobile'（无 .js 后缀）
// 浏览器无法解析无扩展名的 ES module import，所以直接引用正确路径
export { default } from "/node_modules/ismobilejs/esm/isMobile.js";
export * from "/node_modules/ismobilejs/esm/isMobile.js";