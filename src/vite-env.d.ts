/// <reference types="vite/client" />

/**
 * HUD 样式以 `?inline` 方式导入为字符串，由 HUD.ts 注入 <style>，
 * 避免 Vite 在 dev 模式自动插入全局样式导致 GameConfig 之外的样式竞态。
 */
declare module '*.css?inline' {
  const css: string;
  export default css;
}
