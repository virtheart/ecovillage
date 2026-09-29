import Phaser from 'phaser';
import type { GameEvent } from '../types';

type Handler = (payload?: unknown) => void;

/**
 * 全局事件总线（§50）。系统之间通过事件解耦，禁止互相直接 import 调用。
 * 复用 Phaser 的 EventEmitter 实现，不引入额外依赖。
 */
const emitter = new Phaser.Events.EventEmitter();

export const bus = emitter;

export function emit(event: GameEvent, payload?: unknown): void {
  emitter.emit(event, payload);
}

export function on(event: GameEvent, handler: Handler): void {
  emitter.on(event, handler as (...args: unknown[]) => void);
}

export function once(event: GameEvent, handler: Handler): void {
  emitter.once(event, handler as (...args: unknown[]) => void);
}

export function off(event: GameEvent, handler: Handler): void {
  emitter.off(event, handler as (...args: unknown[]) => void);
}
