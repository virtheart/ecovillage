export const SceneKey = {
  Boot: 'BootScene',
  Preload: 'PreloadScene',
  Main: 'MainScene',
  UI: 'UIScene'
} as const;
export type SceneKey = (typeof SceneKey)[keyof typeof SceneKey];
