import type { GameEvent } from '../types';

type Handler = (payload?: unknown) => void;

/**
 * 全局事件总线（§50）。系统之间通过事件解耦，禁止互相直接 import 调用。
 *
 * 这里手写而不用 Phaser.Events.EventEmitter：模拟层其余部分（systems/state/entities/
 * data/world）对本就零 Phaser 依赖，唯独这一行会把整个核心拖回浏览器 ——
 * Phaser 模块顶层就读 window，服务端 Node 里连一天模拟都跑不动。多人要复用同一份
 * 模拟，这一层必须先摘掉引擎依赖。
 */
export class EventBus {
  private readonly listeners = new Map<string, Set<Handler>>();

  on(event: string, handler: Handler): void {
    const set = this.listeners.get(event) ?? new Set<Handler>();
    set.add(handler);
    this.listeners.set(event, set);
  }

  once(event: string, handler: Handler): void {
    const wrap: Handler = (payload) => {
      this.off(event, wrap);
      handler(payload);
    };
    this.on(event, wrap);
  }

  off(event: string, handler: Handler): void {
    this.listeners.get(event)?.delete(handler);
  }

  emit(event: string, payload?: unknown): void {
    const set = this.listeners.get(event);
    if (!set) return;
    // 快照一份再遍历：handler 里常会 off/once 自身，边遍历边改集合会漏通知或重复通知
    for (const handler of [...set]) handler(payload);
  }

  removeAllListeners(event?: string): void {
    if (event === undefined) this.listeners.clear();
    else this.listeners.delete(event);
  }
}

export const bus = new EventBus();

export function emit(event: GameEvent, payload?: unknown): void {
  bus.emit(event, payload);
}

export function on(event: GameEvent, handler: Handler): void {
  bus.on(event, handler);
}

export function once(event: GameEvent, handler: Handler): void {
  bus.once(event, handler);
}

export function off(event: GameEvent, handler: Handler): void {
  bus.off(event, handler);
}
