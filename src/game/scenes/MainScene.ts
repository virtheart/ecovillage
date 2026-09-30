import Phaser from 'phaser';
import { SceneKey } from './SceneKeys';
import { TILE_SIZE, WORLD_PIXEL_H, WORLD_PIXEL_W } from '../constants';
import { emit, bus } from '../events/EventBus';
import { GameEvent, WeatherType, type ToolType } from '../types';
import type { CoreView, GameCoreAPI, WorkOutcome } from '../GameCoreAPI';
import { createRemoteCore } from '../net/remoteCore';
import { TileRenderer } from '../engine/TileRenderer';
import { EntityView } from '../engine/EntityView';
import { PlayerView } from '../engine/PlayerView';
import { ResponsiveCamera } from '../engine/ResponsiveCamera';
import { WeatherFX } from '../engine/WeatherFX';
import { LightingOverlay } from '../engine/LightingOverlay';
import { BuildGhost } from '../engine/BuildGhost';
import { InputController } from '../engine/InputController';
import { AudioManager } from '../managers/AudioManager';
import { hideSplash, reportProgress } from '../managers/AssetManager';
import type { ControlSink, HUDHost } from '../../ui/contract';
import type { HUD } from '../../ui/contract';

const HUD_RENDER_INTERVAL_MS = 120;

export class MainScene extends Phaser.Scene {
  private core!: GameCoreAPI;
  private tiles!: TileRenderer;
  private entities!: EntityView;
  private playerView!: PlayerView;
  private responsive!: ResponsiveCamera;
  private weatherFx!: WeatherFX;
  private lighting!: LightingOverlay;
  private ghost!: BuildGhost;
  private inputCtl!: InputController;
  private audio!: AudioManager;
  private hud: HUD | null = null;
  private ready = false;
  private hudAccum = 0;
  private joystickVector = { x: 0, y: 0 };
  private joystickRun = false;
  private actionQueued = false;
  private lastWeather = '';
  private thunderTimer = 0;

  constructor() {
    super(SceneKey.Main);
  }

  create(): void {
    reportProgress(0.99, '生成世界…');
    this.audio = new AudioManager();
    // 服务端权威：本场景不再持有本地模拟，只持有"服务端状态的一份投影 + 意图出口"。
    // 登录门由 RemoteCore 自己挂（它需要边收 worldFull 边推进度），场景层不管鉴权。
    this.core = createRemoteCore();
    // 核心只说"去哪"，怎么走属于场景（相机/输入都在这里）
    this.core.onRequestMove = (worldX, worldY) => this.inputCtl?.walkTo(worldX, worldY);

    void this.core.boot().then((mode) => {
      this.buildViews();
      this.bindHud();
      this.bindInput();
      this.scene.launch(SceneKey.UI);
      hideSplash();
      this.ready = true;
      this.cameras.main.fadeIn(420, 12, 20, 16);
      if (mode === 'loaded') {
        emit(GameEvent.Toast, { message: '已读取存档', kind: 'good' });
      } else {
        emit(GameEvent.Toast, { message: '欢迎来到荒地，先砍些木头吧', kind: 'info' });
      }
    });

    this.scale.on('resize', (gameSize: { width: number; height: number }) => {
      this.responsive?.apply(gameSize.width, gameSize.height);
      this.hud?.setOrientation(gameSize.width >= gameSize.height);
    });

    this.events.once('shutdown', () => this.teardown());
  }

  private buildViews(): void {
    const view = this.core.view;
    this.tiles = new TileRenderer(this, view.world);
    this.entities = new EntityView(this, view.state, this.core.defs);
    this.playerView = new PlayerView(this);
    this.responsive = new ResponsiveCamera(this.cameras.main, this.playerView.sprite);
    this.weatherFx = new WeatherFX(this);
    this.lighting = new LightingOverlay(this);
    this.ghost = new BuildGhost(this, (id, tx, ty) => this.core.canPlaceBuilding(id, tx, ty));
    this.responsive.apply(this.scale.width, this.scale.height);
    this.cameras.main.setBounds(0, 0, WORLD_PIXEL_W, WORLD_PIXEL_H);
    this.physics.world.setBounds(0, 0, WORLD_PIXEL_W, WORLD_PIXEL_H);
  }

  /** HUD 只通过 HUDHost 影响游戏；这里把 22 个操作口全部接到核心 */
  private bindHud(): void {
    const host: HUDHost = {
      selectTool: (tool: ToolType) => {
        this.core.selectTool(tool);
        this.audio.playSfx('click');
      },
      cycleTool: (dir) => this.core.cycleTool(dir),
      setBuildMode: (id) => {
        const outcome = this.core.setBuildMode(id);
        this.report(outcome);
      },
      confirmBuildAtCursor: () => {
        const t = this.core.view.target;
        this.report(this.core.tryBuildAt(t.tx, t.ty));
      },
      cancelBuild: () => {
        this.core.setBuildMode(null);
      },
      sellItem: (itemId, count) => this.report(this.core.sell(itemId, count)),
      sellAll: () => this.report(this.core.sellAll()),
      craft: (recipeId) => this.report(this.core.craft(recipeId)),
      acceptOrder: (orderId) => this.report(this.core.acceptOrder(orderId)),
      deliverOrder: (orderId) => this.report(this.core.deliverOrder(orderId)),
      research: (techId) => this.report(this.core.research(techId)),
      buyAnimal: (animalId, homeId) => this.report(this.core.buyAnimal(animalId, homeId)),
      sellAnimal: (animalId) => this.report(this.core.sellAnimal(animalId)),
      cleanCoop: (buildingId) => this.report(this.core.cleanCoop(buildingId)),
      feedCoop: (buildingId, itemId, count) => this.report(this.core.feedCoop(buildingId, itemId, count)),
      upgradeBuilding: (buildingId) => this.report(this.core.upgradeBuilding(buildingId)),
      removeBuilding: (buildingId) => this.report(this.core.removeBuilding(buildingId)),
      buyItem: (itemId, count) => this.report(this.core.buyItem(itemId, count)),
      consumeFood: (itemId) => this.report(this.core.eat(itemId)),
      fishAt: (tx, ty) => this.report(this.core.fishAt(tx, ty)),
      collectOutput: (buildingId) => this.report(this.core.collectOutput(buildingId)),
      storeItem: (buildingId, itemId, count) => this.report(this.core.storeItem(buildingId, itemId, count)),
      save: () => void this.core.save().then((r) => this.report(r)),
      load: () => void this.core.load().then((r) => this.report(r)),
      newGame: () => this.report(this.core.newGame()),
      setPaused: (value) => this.core.setPaused(value),
      toggleFullscreen: () => {
        if (this.scale.isFullscreen) this.scale.stopFullscreen();
        else this.scale.startFullscreen();
      },
      listBuildOptions: () => this.core.buildOptions(),
      listCraftOptions: () => this.core.craftOptions(),
      listTechOptions: () => this.core.techOptions(),
      listAnimalOptions: () => this.core.animalOptions(),
      listShopOptions: () => this.core.shopOptions(),
      nearbyBuildingInfo: () => this.core.nearbyBuildingInfo(),
      listLivestockBuildings: () => this.core.listLivestockBuildings(),
      listVillagers: () => this.core.villagers(),
      fastForward: (days) => this.report(this.core.fastForward(days))
    };

    const sink: ControlSink = {
      setMove: (x, y) => {
        this.joystickVector.x = x;
        this.joystickVector.y = y;
      },
      setRun: (run) => {
        this.joystickRun = run;
      },
      pressAction: () => {
        this.actionQueued = true;
      },
      // HUD 给的是屏幕坐标；世界坐标换算归场景侧负责（相机只有这里有）
      tapAtScreen: (clientX, clientY) => {
        const rect = this.scale.canvas.getBoundingClientRect();
        const world = this.cameras.main.getWorldPoint(
          clientX - rect.left,
          clientY - rect.top,
          new Phaser.Math.Vector2()
        );
        this.report(this.core.tapAt(Math.floor(world.x / TILE_SIZE), Math.floor(world.y / TILE_SIZE)));
      },
      reset: () => {
        this.joystickVector.x = 0;
        this.joystickVector.y = 0;
        this.joystickRun = false;
      }
    };

    this.hud = (window.__ecovillage?.hud ?? null) as HUD | null;
    if (!this.hud) {
      console.error('[MainScene] HUD 未挂载');
      return;
    }
    this.hud.mount(host, sink);
    this.hud.setOrientation(this.scale.width >= this.scale.height);
  }

  private report(outcome: WorkOutcome | null | void): void {
    if (!outcome || typeof outcome !== 'object') return;
    if (outcome.sfx) this.audio.playSfx(outcome.sfx);
    if (outcome.toast) emit(GameEvent.Toast, outcome.toast);
    if (outcome.popup) emit(GameEvent.WorldPopup, outcome.popup);
    if (outcome.animate) this.playerView.nudge();
  }

  private bindInput(): void {
    this.inputCtl = new InputController(this);
    this.inputCtl.attach({
      axis: () => this.joystickVector,
      isRunning: () => this.joystickRun,
      actionPressed: () => {
        if (!this.actionQueued) return false;
        this.actionQueued = false;
        return true;
      }
    });
    this.inputCtl.create();
    this.inputCtl.setToolShortcuts(this.core.view.state.player.tools);
    this.inputCtl.on({
      tool: (tool) => this.core.selectTool(tool),
      cycle: (dir) => this.core.cycleTool(dir),
      toggleBuild: () => this.core.setBuildMode(null),
      cancelBuild: () => this.core.setBuildMode(null),
      panel: (name) => this.hud?.openPanel(name),
      eat: () => this.report(this.core.eat())
    });

    // 音频必须等用户手势解锁（移动端策略）
    this.input.once('pointerdown', () => {
      this.audio.unlock();
      this.audio.setAmbient(this.core.view.season, this.core.view.isNight);
    });

    // 系统层一直在往总线喊 Toast，但此前全项目没有订阅者：技能升级、新订单、
    // 村民离村、缺水警告、晕倒提示全都发不出去。修在场景侧，因为只有这里同时握着 hud 与 bus。
    bus.on(GameEvent.Toast, (raw) => {
      const payload = raw as { message?: string; kind?: 'info' | 'good' | 'warn' | 'bad' };
      if (payload?.message) this.hud?.toast(payload.message, payload.kind ?? 'info');
    });
    bus.on(GameEvent.SeasonChanged, () => this.audio.playSfx('season'));
    bus.on(GameEvent.DayStarted, () => {
      this.audio.playSfx('day');
      this.audio.setAmbient(this.core.view.season, this.core.view.isNight);
    });
  }

  override update(_time: number, deltaMs: number): void {
    if (!this.core || !this.ready) return;
    this.core.tick(deltaMs);
    // 点击远处地块→走近后自动补做的那一次动作，反馈仍然从这里出
    this.report(this.core.takeAutoOutcome());
    const view = this.core.view;

    const intent = this.inputCtl.moveIntent(view.state.player.px, view.state.player.py);
    if (intent.x !== 0 || intent.y !== 0) {
      this.core.movePlayer(intent.x, intent.y, intent.running, deltaMs);
    }
    if (this.inputCtl.takeAction()) {
      this.report(this.core.primaryAction());
    }

    this.playerView.update(view.state.player, intent.x !== 0 || intent.y !== 0, deltaMs);
    // 服务端下发的 tile 差量要落到重绘队列，否则地形变了画面不动
    for (const t of this.core.consumeDirtyTiles?.() ?? []) this.tiles.markDirty(t.tx, t.ty);
    this.tiles.update(this.cameras.main);
    this.entities.update(_time);

    this.syncWeather(view, deltaMs);
    this.lighting.setGrade(view.timeOfDay, view.weatherIntensity * 0.3);
    this.lighting.update(deltaMs);
    this.syncBuildMode(view);

    this.hudAccum += deltaMs;
    if (this.hudAccum >= HUD_RENDER_INTERVAL_MS) {
      this.hudAccum = 0;
      this.hud?.render(this.core.snapshot());
      this.emitHighlight(view);
    }
    this.audio.maybeBirdChirp(view.state.eco.metrics.biodiversity);
  }

  private syncWeather(view: CoreView, deltaMs: number): void {
    if (this.lastWeather !== view.weather) {
      this.lastWeather = view.weather;
      this.weatherFx.setWeather(view.weather, view.weatherIntensity);
    }
    this.weatherFx.update(deltaMs);
    this.audio.setRain(view.weatherIntensity);
    if (view.weather === WeatherType.Thunderstorm) {
      this.thunderTimer += 1;
      if (this.thunderTimer > 90 && Math.random() < 0.02) {
        this.thunderTimer = 0;
        this.weatherFx.flash();
        this.audio.playSfx('mine');
      }
    } else {
      this.thunderTimer = 0;
    }
  }

  private syncBuildMode(view: CoreView): void {
    if (!view.buildMode) {
      if (this.ghost.visible) this.ghost.end();
      return;
    }
    const def = this.core.defs.buildings[view.buildMode];
    if (!def) return;
    if (!this.ghost.visible) this.ghost.begin(def);
    this.ghost.moveToTile(view.target.tx, view.target.ty);
  }

  private emitHighlight(view: CoreView): void {
    if (view.buildMode) return;
    const has = Boolean(view.target.occupancy) || view.target.inRange;
    emit(GameEvent.UiHighlight, has ? { tx: view.target.tx, ty: view.target.ty, color: 0xf5e6b8 } : null);
  }

  private teardown(): void {
    this.tiles?.destroy();
    this.entities?.destroy();
    this.playerView?.destroy();
    this.weatherFx?.destroy();
    this.lighting?.destroy();
    this.ghost?.destroy();
    this.inputCtl?.destroy();
    this.audio?.destroy();
    this.hud?.destroy();
    bus.removeAllListeners(GameEvent.SeasonChanged);
    bus.removeAllListeners(GameEvent.Toast);
    bus.removeAllListeners(GameEvent.DayStarted);
  }
}
