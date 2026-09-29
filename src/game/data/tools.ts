/**
 * 工具与技能名称（AGENTS.md §38 玩家工具 / §10 技能体系）。
 *
 * TOOLS 以 ToolType 为 key（含 Hands，徒手采集）。
 * 注意：ToolDefinition 没有 itemId 字段，工具物品 id 采用 snake_case 约定
 * （axe / hoe / pickaxe / watering_can / fishing_rod / sickle / shovel / chainsaw /
 *   electric_drill / auto_tool），由 ToolSystem 侧做 ToolType → itemId 映射（见最终报告）。
 * staminaCost 与 constants.PLAYER_MAX_STAMINA(100) 配合，决定一天可做多少次重体力活。
 */

import type { SkillType, ToolDefinition, ToolType } from '../types';

export const TOOLS: Record<ToolType, ToolDefinition> = {
  axe: { id: 'axe', name: '斧头', icon: 'tool_axe', staminaCost: 4, skill: 'woodcutting' },
  hoe: { id: 'hoe', name: '锄头', icon: 'tool_hoe', staminaCost: 3, skill: 'farming' },
  pickaxe: { id: 'pickaxe', name: '镐', icon: 'tool_pickaxe', staminaCost: 5, skill: 'mining' },
  wateringCan: { id: 'wateringCan', name: '水壶', icon: 'tool_wateringcan', staminaCost: 2, skill: 'farming' },
  fishingRod: { id: 'fishingRod', name: '鱼竿', icon: 'tool_fishingrod', staminaCost: 2, skill: 'fishing' },
  sickle: { id: 'sickle', name: '镰刀', icon: 'tool_sickle', staminaCost: 2, skill: 'gathering' },
  shovel: { id: 'shovel', name: '铲子', icon: 'tool_shovel', staminaCost: 3, skill: 'building' },
  hands: { id: 'hands', name: '徒手', icon: 'tool_hands', staminaCost: 1, skill: 'gathering' }
};

export const SKILL_NAMES: Record<SkillType, string> = {
  farming: '农业',
  gathering: '采集',
  woodcutting: '伐木',
  mining: '挖矿',
  fishing: '钓鱼',
  husbandry: '畜牧',
  building: '建筑',
  crafting: '制作',
  machinery: '机械',
  ecology: '生态',
  technology: '科技'
};
