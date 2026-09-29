/**
 * 资源节点表（AGENTS.md §17 林业 / §36 探索 / §18 生物多样性 / §33 碳吸收）。
 *
 * 硬约束：节点 id 必须命中 art/TextureKeys.RESOURCE_TEXTURE（11 种）。
 * 生态反馈设计（§61）：
 *   - 树木 regenerates=true 且砍伐后留下树苗产物（sapling），玩家不补种则森林覆盖与
 *     biodiversity 下降 → 野生动物减少 → 土壤与农业效率连锁下降；
 *   - 岩石/矿石 regenerates=false，是有限资源，逼迫玩家转向回收与替代材料；
 *   - carbonAbsorb 每天累计进入 EcoMetrics.carbon；biodiversity 是花丛/湿地的主要贡献者。
 * 工具进阶（电锯/钻）由 Forestry/Mining 系统按工具等级放大 damagePerHit。
 */

import type { ResourceNodeDefinition } from '../types';

export const RESOURCE_NODES: Record<string, ResourceNodeDefinition> = {
  // ---------------------------------------------------------------- 乔木
  tree_oak: {
    id: 'tree_oak', name: '橡树', tool: 'axe', damagePerHit: 1, hits: 6,
    yields: [{ itemId: 'wood', count: 5 }, { itemId: 'stick', count: 2 }, { itemId: 'sapling', count: 1 }],
    regenerates: true, biodiversity: 0.35, carbonAbsorb: 0.05, frames: 2
  },
  tree_pine: {
    id: 'tree_pine', name: '松树', tool: 'axe', damagePerHit: 1, hits: 5,
    yields: [{ itemId: 'wood', count: 4 }, { itemId: 'stick', count: 2 }, { itemId: 'firewood', count: 1 }],
    regenerates: true, biodiversity: 0.3, carbonAbsorb: 0.045, frames: 2
  },
  tree_willow: {
    id: 'tree_willow', name: '柳树', tool: 'axe', damagePerHit: 1, hits: 4,
    yields: [{ itemId: 'wood', count: 3 }, { itemId: 'fiber', count: 2 }, { itemId: 'stick', count: 1 }],
    regenerates: true, biodiversity: 0.25, carbonAbsorb: 0.04, frames: 2
  },
  tree_apple: {
    id: 'tree_apple', name: '苹果树', tool: 'axe', damagePerHit: 1, hits: 5,
    yields: [{ itemId: 'apple', count: 3 }, { itemId: 'wood', count: 1 }, { itemId: 'sapling', count: 1 }],
    regenerates: true, biodiversity: 0.3, carbonAbsorb: 0.035, frames: 2
  },
  tree_pear: {
    id: 'tree_pear', name: '梨树', tool: 'axe', damagePerHit: 1, hits: 5,
    yields: [{ itemId: 'pear', count: 3 }, { itemId: 'wood', count: 1 }, { itemId: 'sapling', count: 1 }],
    regenerates: true, biodiversity: 0.28, carbonAbsorb: 0.035, frames: 2
  },

  // ---------------------------------------------------------------- 灌木与草本
  bush_berry: {
    id: 'bush_berry', name: '浆果丛', tool: 'hands', damagePerHit: 1, hits: 3,
    yields: [{ itemId: 'berry', count: 3 }, { itemId: 'fiber', count: 1 }],
    regenerates: true, biodiversity: 0.22, carbonAbsorb: 0.01, frames: 2
  },
  grass_tuft: {
    id: 'grass_tuft', name: '草丛', tool: 'sickle', damagePerHit: 1, hits: 2,
    yields: [{ itemId: 'grass', count: 3 }, { itemId: 'fiber', count: 1 }],
    regenerates: true, biodiversity: 0.12, frames: 2
  },
  reed: {
    id: 'reed', name: '芦苇', tool: 'sickle', damagePerHit: 1, hits: 2,
    yields: [{ itemId: 'thatch', count: 2 }, { itemId: 'reed_dried', count: 2 }, { itemId: 'fiber', count: 1 }],
    regenerates: true, biodiversity: 0.18, frames: 2
  },
  flower_wild: {
    id: 'flower_wild', name: '野花', tool: 'hands', damagePerHit: 1, hits: 1,
    yields: [{ itemId: 'flower', count: 1 }, { itemId: 'herb', count: 1 }],
    regenerates: true, biodiversity: 0.3, frames: 2
  },

  // ---------------------------------------------------------------- 矿与石
  rock: {
    id: 'rock', name: '岩脉', tool: 'pickaxe', damagePerHit: 1, hits: 7,
    yields: [{ itemId: 'stone', count: 3 }, { itemId: 'iron_ore', count: 1 }, { itemId: 'coal', count: 1 }],
    regenerates: false, biodiversity: 0.05, frames: 1
  },
  stone: {
    id: 'stone', name: '石堆', tool: 'pickaxe', damagePerHit: 1, hits: 4,
    yields: [{ itemId: 'stone', count: 4 }],
    regenerates: false, biodiversity: 0.05, frames: 1
  }
};
