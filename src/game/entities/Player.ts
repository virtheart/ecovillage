import type { GameState, WorldFacade } from '../state/GameState';
import { skillLevel } from '../state/GameState';
import { SkillType, ToolType, GameEvent } from '../types';
import { gameEmit } from '../state/GameState';
import {
  PLAYER_MAX_STAMINA,
  PLAYER_SPEED,
  PLAYER_SPEED_FAST,
  PLAYER_STAMINA_REGEN_PER_MIN,
  TILE_SIZE,
  WORLD_PIXEL_H,
  WORLD_PIXEL_W
} from '../constants';
import { clamp, clamp01 } from '../../utils/math';

// 待提升到 constants.ts
const MOVE_STAMINA_PER_SEC = 0.18;
/** 技能等级 → 解锁工具（§10 门槛） */
export const TOOL_SKILL_UNLOCK: Partial<Record<ToolType, { skill: SkillType; level: number }>> = {
  [ToolType.FishingRod]: { skill: SkillType.Fishing, level: 2 }
};

export function gainSkill(state: GameState, skill: SkillType, xp: number): void {
  const before = skillLevel(state.player.skills[skill] ?? 0);
  state.player.skills[skill] = (state.player.skills[skill] ?? 0) + Math.max(0, xp);
  const after = skillLevel(state.player.skills[skill] ?? 0);
  if (after > before) {
    gameEmit(GameEvent.PlayerUsedStamina, { skill, level: after });
    for (const [tool, gate] of Object.entries(TOOL_SKILL_UNLOCK)) {
      if (!gate) continue;
      if (gate.skill === skill && gate.level <= after && !state.player.tools.includes(tool as ToolType)) {
        state.player.tools.push(tool as ToolType);
      }
    }
  }
}

/** 消耗体力，不足返回 false（工具动作前置检查） */
export function useStamina(state: GameState, amount: number): boolean {
  if (state.player.stamina < amount) return false;
  state.player.stamina = Math.max(0, state.player.stamina - amount);
  gameEmit(GameEvent.PlayerUsedStamina, { stamina: state.player.stamina });
  return true;
}

/** 体力恢复；饥饿/缺水时效率减半（§10 玩家需求影响行动） */
export function regenStamina(state: GameState, gameMinutes: number): void {
  const penalty = state.player.hunger > 0.7 || state.player.thirst > 0.7 ? 0.5 : 1;
  state.player.stamina = Math.min(
    effectiveMaxStamina(state),
    state.player.stamina + PLAYER_STAMINA_REGEN_PER_MIN * gameMinutes * penalty
  );
}

/** 饥饿/饮水压低体力上限 */
export function effectiveMaxStamina(state: GameState): number {
  const need = Math.max(state.player.hunger, state.player.thirst);
  return PLAYER_MAX_STAMINA * (1 - 0.4 * clamp01((need - 0.7) / 0.3));
}

function passable(world: WorldFacade, tx: number, ty: number): boolean {
  if (!world.inBounds(tx, ty)) return false;
  // World.isWalkable 已定义"阻挡地形 + 建筑占格"，资源节点与作物可穿行（3/4 视角靠 y 排序遮挡）。
  // 这里若再叠一层 resource 阻挡，会与它矛盾，玩家会被一棵草丛卡死。
  return world.isWalkable(tx, ty);
}

/** lead 每帧传入归一化输入向量；含道路加成与滑墙分轴碰撞 */
export function movePlayer(
  state: GameState,
  world: WorldFacade,
  dx: number,
  dy: number,
  dtSeconds: number,
  running: boolean,
  roadMultiplier = 1
): boolean {
  const len = Math.hypot(dx, dy);
  if (len < 0.01) return false;
  const staminaFactor = 0.6 + 0.4 * (state.player.stamina / PLAYER_MAX_STAMINA);
  const base = running && state.player.stamina > 5 ? PLAYER_SPEED_FAST : PLAYER_SPEED;
  const speed = base * staminaFactor * roadMultiplier * (state.player.hunger > 0.9 ? 0.7 : 1);
  const nx = (dx / len) * speed * dtSeconds;
  const ny = (dy / len) * speed * dtSeconds;

  let moved = false;
  const curTy = Math.floor(state.player.py / TILE_SIZE);

  const tryX = clamp(state.player.px + nx, 0, WORLD_PIXEL_W - 1);
  const nextTxX = Math.floor(tryX / TILE_SIZE);
  if (passable(world, nextTxX, curTy)) {
    state.player.px = tryX;
    moved = moved || Math.abs(nx) > 0.01;
  }
  const tryY = clamp(state.player.py + ny, 0, WORLD_PIXEL_H - 1);
  const curTxNow = Math.floor(state.player.px / TILE_SIZE);
  const nextTyY = Math.floor(tryY / TILE_SIZE);
  if (passable(world, curTxNow, nextTyY)) {
    state.player.py = tryY;
    moved = moved || Math.abs(ny) > 0.01;
  }

  if (moved) {
    if (Math.abs(nx) > Math.abs(ny)) {
      state.player.facing = nx > 0 ? 'right' : 'left';
    } else {
      state.player.facing = ny > 0 ? 'down' : 'up';
    }
    state.player.stamina = Math.max(0, state.player.stamina - MOVE_STAMINA_PER_SEC * dtSeconds);
    gameEmit(GameEvent.PlayerMoved, { px: state.player.px, py: state.player.py });
  }
  return moved;
}
