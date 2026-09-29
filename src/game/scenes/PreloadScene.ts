import Phaser from 'phaser';
import { SceneKey } from './SceneKeys';
import { reportProgress } from '../managers/AssetManager';

/** scripts/generate-assets.ts 产出的清单条目（§45），只需 key 与 path */
interface GeneratedEntry {
  key?: string;
  path?: string;
}

const MANIFEST_URL = '/assets/assets.manifest.json';

/**
 * Preload：MVP 全部纹理由 BootScene 程序化生成，本场景没有必需的外部二进制素材。
 * 它只承担"可选覆盖层"：若素材生成脚本产出过清单，就用同名 texture key 载入真实 PNG
 * 覆盖程序化贴图 —— 接入 AI 美术时业务代码不用改（§45/§46）。
 * 清单不存在时必须安静跳过：这里用 fetch 探测而不是 this.load.json，
 * 因为开发服务器上缺失路径会回退成 index.html，交给 Phaser 解析会抛未捕获的 SyntaxError。
 */
export class PreloadScene extends Phaser.Scene {
  constructor() {
    super(SceneKey.Preload);
  }

  create(): void {
    void this.tryLoadGeneratedAssets();
  }

  private async tryLoadGeneratedAssets(): Promise<void> {
    let entries: GeneratedEntry[] = [];
    try {
      const res = await fetch(MANIFEST_URL, { cache: 'no-store' });
      const type = res.headers.get('content-type') ?? '';
      if (res.ok && type.includes('json')) {
        const data = (await res.json()) as { entries?: GeneratedEntry[] };
        entries = Array.isArray(data.entries) ? data.entries : [];
      }
    } catch {
      entries = [];
    }

    const usable = entries.filter(
      (entry) => typeof entry.key === 'string' && typeof entry.path === 'string'
    );
    if (usable.length === 0) {
      reportProgress(0.98, '使用程序化美术');
      this.scene.start(SceneKey.Main);
      return;
    }

    for (const entry of usable) {
      const key = entry.key as string;
      const path = entry.path as string;
      // 已有程序化贴图时，覆盖 = 移除后重注册，保证同一 key 只有一份来源
      if (this.textures.exists(key)) this.textures.remove(key);
      this.load.image(key, path);
    }
    reportProgress(0.9, `载入生成素材 ${usable.length} 项`);
    this.load.once('complete', () => this.scene.start(SceneKey.Main));
    this.load.start();
  }
}
