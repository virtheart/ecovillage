import Phaser from 'phaser';
import type { ToolType } from '../types';

export interface MoveIntent {
  x: number;
  y: number;
  running: boolean;
}

/** 场景侧把 HUD 摇杆状态包成只读源交给输入控制器 */
export interface AxisSource {
  axis(): { x: number; y: number };
  isRunning(): boolean;
  /** 一次性消费：返回 true 表示玩家按下了主动作键 */
  actionPressed(): boolean;
}

/**
 * 统一输入：PC 键盘/鼠标 与 移动端（HUD 虚拟摇杆 + 点地寻路）都归一到同一套意图。
 * HUD 侧通过注入的 bridge 提供摇杆向量；若 HUD 未提供（例如 HUD 尚未接线），
 * 点地寻路与键盘仍然可用，保证移动端不会完全失联。
 */
export class InputController {
  private keys!: Phaser.Types.Input.Keyboard.CursorKeys;
  private wasd!: Record<string, Phaser.Input.Keyboard.Key>;
  private actionKey!: Phaser.Input.Keyboard.Key;
  private bridge: AxisSource | null = null;
  private pendingAction = false;
  private toolShortcuts: ToolType[] = [];
  private onToolSelect: ((tool: ToolType) => void) | null = null;
  private onCycleTool: ((dir: 1 | -1) => void) | null = null;
  private onToggleBuild: (() => void) | null = null;
  private onCancelBuild: (() => void) | null = null;
  private onOpenPanel: ((name: string) => void) | null = null;
  private onEat: (() => void) | null = null;
  /** 点地寻路目标（世界坐标），null 表示无 */
  private moveTarget: Phaser.Math.Vector2 | null = null;

  constructor(private scene: Phaser.Scene) {}

  attach(bridge: AxisSource): void {
    this.bridge = bridge;
  }

  setToolShortcuts(tools: ToolType[]): void {
    this.toolShortcuts = tools;
  }

  on(handler: {
    tool?: (t: ToolType) => void;
    cycle?: (dir: 1 | -1) => void;
    toggleBuild?: () => void;
    cancelBuild?: () => void;
    panel?: (name: string) => void;
    /** F 键：从背包里拿一个能吃的吃掉（§10 生存需求必须玩家能主动处理） */
    eat?: () => void;
  }): void {
    this.onToolSelect = handler.tool ?? null;
    this.onCycleTool = handler.cycle ?? null;
    this.onToggleBuild = handler.toggleBuild ?? null;
    this.onCancelBuild = handler.cancelBuild ?? null;
    this.onOpenPanel = handler.panel ?? null;
    this.onEat = handler.eat ?? null;
  }

  create(): void {
    const kb = this.scene.input.keyboard;
    if (!kb) return;
    this.keys = kb.createCursorKeys();
    this.wasd = kb.addKeys('W,A,S,D') as Record<string, Phaser.Input.Keyboard.Key>;
    this.actionKey = kb.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE);
    kb.addCapture('SPACE,UP,DOWN,LEFT,RIGHT');

    kb.on('keydown-R', () => this.onCycleTool?.(1));
    kb.on('keydown-Q', () => this.onCycleTool?.(-1));
    kb.on('keydown-B', () => this.onToggleBuild?.());
    kb.on('keydown-ESC', () => this.onCancelBuild?.());
    kb.on('keydown-I', () => this.onOpenPanel?.('inventory'));
    kb.on('keydown-T', () => this.onOpenPanel?.('tech'));
    kb.on('keydown-E', () => this.onOpenPanel?.('eco'));
    kb.on('keydown-V', () => this.onOpenPanel?.('village'));
    kb.on('keydown-O', () => this.onOpenPanel?.('orders'));
    kb.on('keydown-F', () => this.onEat?.());
    for (let i = 0; i < Math.min(9, this.toolShortcuts.length); i++) {
      const index = i;
      kb.on(`keydown-${index + 1}`, () => {
        const tool = this.toolShortcuts[index];
        if (tool) this.onToolSelect?.(tool);
      });
    }

    // 点地寻路：这里只管走路。对地块"干活"由 HUD 的 tapAtScreen → core.tapAt 负责，
    // 两处都响一次点击会把同一块地连做两遍。
    this.scene.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (pointer.wasTouch && this.pointerOverHud(pointer)) return;
      const world = this.scene.cameras.main.getWorldPoint(
        pointer.x,
        pointer.y,
        new Phaser.Math.Vector2()
      );
      this.moveTarget = world;
    });
  }

  /** HUD 是 DOM 覆盖层，Phaser 收不到被其遮挡的触摸；此处只排除边缘外的误触 */
  private pointerOverHud(pointer: Phaser.Input.Pointer): boolean {
    const el = document.elementFromPoint(pointer.x, pointer.y) as HTMLElement | null;
    if (!el) return false;
    return el.closest('#hud-root') !== null && el.closest('#game-container') === null;
  }

  /** 每帧合成移动意图：摇杆优先（触屏时玩家期望即时响应），其次点地目标，最后键盘 */
  moveIntent(playerX: number, playerY: number, deadzone = 0.18): MoveIntent {
    let x = 0;
    let y = 0;
    let running = false;

    const axis = this.bridge?.axis?.() ?? { x: 0, y: 0 };
    const magnitude = Math.hypot(axis.x, axis.y);
    if (magnitude >= deadzone) {
      x = axis.x;
      y = axis.y;
      running = this.bridge?.isRunning?.() === true || magnitude > 0.86;
      this.moveTarget = null;
      return this.normalize(x, y, running);
    }

    const kbd = this.keys as Partial<Phaser.Types.Input.Keyboard.CursorKeys> | undefined;
    const up = this.pressed(kbd?.up) || this.pressed(this.wasd?.W);
    const down = this.pressed(kbd?.down) || this.pressed(this.wasd?.S);
    const left = this.pressed(kbd?.left) || this.pressed(this.wasd?.A);
    const right = this.pressed(kbd?.right) || this.pressed(this.wasd?.D);
    if (up || down || left || right) {
      x = (right ? 1 : 0) - (left ? 1 : 0);
      y = (down ? 1 : 0) - (up ? 1 : 0);
      this.moveTarget = null;
      return this.normalize(x, y, false);
    }

    if (this.moveTarget) {
      const dx = this.moveTarget.x - playerX;
      const dy = this.moveTarget.y - playerY;
      const dist = Math.hypot(dx, dy);
      if (dist < 8) {
        this.moveTarget = null;
      } else {
        return this.normalize(dx / dist, dy / dist, dist > 260);
      }
    }

    return { x: 0, y: 0, running: false };
  }

  private pressed(key?: Phaser.Input.Keyboard.Key): boolean {
    return key?.isDown === true;
  }

  private normalize(x: number, y: number, running: boolean): MoveIntent {
    const len = Math.hypot(x, y) || 1;
    return { x: x / len, y: y / len, running };
  }

  /** 主动作：空格 / HUD 动作键；一次性消费 */
  takeAction(): boolean {
    const viaBridge = this.bridge?.actionPressed?.() === true;
    const viaKey = this.actionKey ? Phaser.Input.Keyboard.JustDown(this.actionKey) : false;
    return viaBridge || this.pendingAction || viaKey;
  }

  queueAction(): void {
    this.pendingAction = true;
  }

  clearMoveTarget(): void {
    this.moveTarget = null;
  }

  /** 供核心请求"先走到这里"（一次点击完成走近并执行动作） */
  walkTo(worldX: number, worldY: number): void {
    this.moveTarget = new Phaser.Math.Vector2(worldX, worldY);
  }

  hasMoveTarget(): boolean {
    return this.moveTarget !== null;
  }

  destroy(): void {
    this.scene.input.keyboard?.removeAllKeys();
  }
}
