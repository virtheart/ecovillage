import type { HUDStateSnapshot } from './contract';
import { DAYS_PER_SEASON } from '../game/constants';
import {
  SEASON_LABEL,
  TIME_OF_DAY_LABEL,
  WEATHER_LABEL,
  clockLabel,
  durationShortLabel,
  h,
  icon,
  num,
  one,
  setAttr,
  setMeter,
  setText,
  toneForRatio
} from './render';

/**
 * 顶栏：左上时间簇（§40 时间/日期/天气/季节）+ 右上资源簇
 * （金币 / 能源 产耗 / 水 蓄净 / 生态分与等级 / 人口 / 幸福度）。
 * 移动端为紧凑小胶囊，≥901px 才显示中文标签。
 */

interface Slot {
  readonly wrap: HTMLElement;
  readonly glyph: HTMLElement;
  readonly value: HTMLElement;
  readonly sub: HTMLElement;
  readonly label: HTMLElement;
  glyphKey: string;
}

export interface TopbarApi {
  update(state: HUDStateSnapshot): void;
  destroy(): void;
}

/**
 * 契约注释把 can / renewableShare 写成 0..1，core 里部分字段按 0..100 给。
 * 顶栏两种都吃，免得单位差把"水壶 100%"显示成"水壶 1%"（servicePanels 的 asRatio 同一手法）。
 */
function asRatio01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const v = value > 1 ? value / 100 : value;
  return Math.min(1, Math.max(0, v));
}

export function createTopbar(timeCluster: HTMLElement, statsCluster: HTMLElement): TopbarApi {
  // ---------------------------------------------------------------- 时间簇
  const clockGlyph = h('span', { class: 'ico' });
  const clockText = h('span', { class: 'time-clock', text: '--:--' });
  const dateText = h('span', { class: 'time-date' });
  const todText = h('span', { class: 'time-tod' });
  const main = h('div', { class: 'time-main' }, clockGlyph, clockText, dateText, todText);

  const weatherGlyph = h('span', { class: 'ico' });
  const weatherText = h('span', { class: 'weather-name' });
  const tempText = h('span', { class: 'weather-temp' });
  const remainText = h('span', { class: 'weather-left' });
  const weather = h(
    'div',
    { class: 'time-weather' },
    weatherGlyph,
    weatherText,
    h('i', { class: 'sep' }),
    tempText,
    h('i', { class: 'sep' }),
    remainText
  );

  const seasonName = h('span', { class: 'lbl' });
  const seasonMeter = h('div', { class: 'meter', 'data-tone': 'good' }, h('i'));
  const seasonDay = h('span', { class: 'lbl' });
  const seasonLine = h('div', { class: 'season-line' }, seasonName, seasonMeter, seasonDay);

  const timeCard = h('div', { class: 'time-card' }, main, weather, seasonLine);

  const vitalStamina = h('div', { class: 'meter' }, h('i'));
  const vitalHealth = h('div', { class: 'meter' }, h('i'));
  const vitalHunger = h('div', { class: 'meter' }, h('i'));
  const vitalThirst = h('div', { class: 'meter' }, h('i'));
  const mkVital = (name: string, label: string, meter: HTMLElement): HTMLElement => {
    const glyph = h('span', { class: 'ico' }, icon(name, 16));
    const text = h('span', { class: 'lbl', text: label });
    return h('div', { class: 'vital', title: label }, glyph, meter, text);
  };
  const vitals = h(
    'div',
    { class: 'vitals' },
    mkVital('stamina', '体力', vitalStamina),
    mkVital('health', '健康', vitalHealth),
    mkVital('hunger', '饥饿', vitalHunger),
    mkVital('water', '口渴', vitalThirst)
  );

  // 健康条的标签要在渲染里改写成"健康 62"，所以先把那个 span 抓住
  const healthLabel = vitalHealth.parentElement?.querySelector('.lbl') ?? vitalHealth;

  timeCluster.appendChild(h('div', { class: 'hud-time-inner' }, timeCard, vitals));

  // ---------------------------------------------------------------- 资源簇
  const mkSlot = (key: string, label: string, glyphName: string): Slot => {
    const glyph = h('span', { class: 'ico' }, icon(glyphName, 16));
    const value = h('span', { class: 'val', text: '0' });
    const sub = h('span', { class: 'sub' });
    const name = h('span', { class: 'k', text: label });
    const wrap = h('div', { class: 'stat', 'data-stat': key, title: label }, glyph, value, sub, name);
    statsCluster.appendChild(wrap);
    sub.hidden = true;
    return { wrap, glyph, value, sub, label: name, glyphKey: glyphName };
  };

  const gold = mkSlot('gold', '金币', 'coin');
  const energy = mkSlot('energy', '能源', 'energy');
  const water = mkSlot('water', '水资源', 'water');
  const eco = mkSlot('eco', '生态', 'leaf');
  const people = mkSlot('people', '人口', 'people');
  const happy = mkSlot('happy', '幸福', 'smile');
  energy.sub.hidden = false;
  water.sub.hidden = false;
  // §27：顶栏只留一个综合分，但必须说出"是哪一维在拖"——stat--drag 让它在窄屏也不被折叠掉
  happy.sub.hidden = false;
  happy.wrap.classList.add('stat--drag');

  // 生态等级用字母胶囊替代图标
  const grade = h('span', { class: 'grade', text: 'D' });
  eco.glyph.replaceChildren(grade);
  eco.glyphKey = 'grade';

  let lastTimeKey = '';
  let lastWeatherKey = '';

  const update = (state: HUDStateSnapshot): void => {
    const clock = state.clock;
    // clock.day 是年内第几天（1..48），季节进度要用"季内第几天"，否则会出现"冬季 46/12"
    const dayInSeason = ((clock.day - 1) % DAYS_PER_SEASON) + 1;

    setText(clockText, clockLabel(clock.hour, clock.minute));
    setText(dateText, `第 ${clock.year} 年 · ${SEASON_LABEL[clock.season]} · ${dayInSeason} 日`);

    const timeKey = `${clock.timeOfDay}`;
    if (timeKey !== lastTimeKey) {
      lastTimeKey = timeKey;
      clockGlyph.replaceChildren(icon(timeKey, 18));
      setText(todText, TIME_OF_DAY_LABEL[clock.timeOfDay]);
    }

    if (clock.weather !== lastWeatherKey) {
      lastWeatherKey = clock.weather;
      weatherGlyph.replaceChildren(icon(clock.weather, 16));
      setText(weatherText, WEATHER_LABEL[clock.weather]);
    }
    setText(tempText, `${one(clock.temperature)}℃`);
    setText(remainText, `剩 ${durationShortLabel(clock.weatherRemaining)}`);
    setText(seasonName, SEASON_LABEL[clock.season]);
    setMeter(seasonMeter, dayInSeason / DAYS_PER_SEASON);
    setText(seasonDay, `${dayInSeason}/${DAYS_PER_SEASON}`);

    // 玩家体征：体力越高越好；饥饿/口渴是"缺口"，越高越糟
    const staminaRatio = state.maxStamina > 0 ? state.stamina / state.maxStamina : 1;
    const hungerGap = asRatio01(state.hunger);
    const thirstGap = asRatio01(state.thirst);
    setMeter(vitalStamina, staminaRatio, toneForRatio(staminaRatio));
    setAttr(vitalStamina, 'title', `体力 ${Math.round(state.stamina)}/${Math.round(state.maxStamina)}`);
    // 健康是"还剩多少命"，越高越好；饿/渴是"缺口"，越高越糟 —— 两者色调正好相反
    const healthRatio = asRatio01(state.health);
    setMeter(vitalHealth, healthRatio, toneForRatio(healthRatio));
    // 手机上没有悬停，title 等于没说：直接把数字写进看得见的标签
    setText(healthLabel, healthRatio < 0.25 ? `健康 ${Math.round(state.health)}⚠` : `健康 ${Math.round(state.health)}`);
    setAttr(
      vitalHealth,
      'title',
      healthRatio < 0.25 ? `健康 ${Math.round(state.health)}/100，再不吃东西就要晕倒了` : `健康 ${Math.round(state.health)}/100`
    );
    setMeter(vitalHunger, hungerGap, toneForRatio(1 - hungerGap));
    setMeter(vitalThirst, thirstGap, toneForRatio(1 - thirstGap));

    // 资源
    setText(gold.value, num(state.gold));

    // §22 电：产/耗 · 储能"当前/上限"；断电名单比账面缺口更该报警（有建筑真的停产了）
    const balance = state.energy.produced - state.energy.consumed;
    const blackout = state.energy.brownout.length;
    setText(energy.value, `${num(state.energy.produced)}/${num(state.energy.consumed)}`);
    energy.sub.hidden = false;
    setText(
      energy.sub,
      blackout > 0
        ? `停电 ${blackout} 座`
        : state.energy.capacity > 0
          ? `存 ${num(state.energy.stored)}/${num(state.energy.capacity)}`
          : state.energy.stored > 0
            ? `存 ${num(state.energy.stored)}`
            : '无储能'
    );
    setAttr(
      energy.wrap,
      'title',
      `发电 ${one(state.energy.produced)}/时 · 用电 ${one(state.energy.consumed)}/时 · 可再生 ${Math.round(
        asRatio01(state.energy.renewableShare) * 100
      )}% · 明细见村庄面板（§22）`
    );
    setAttr(energy.wrap, 'data-state', balance < -0.05 || blackout > 0 ? 'deficit' : 'ok');

    // §19 水：蓄水库 / 净水；日耗把即将断供的蓄水提前标红
    setText(water.value, `${num(state.water.reservoir)}/${num(state.water.clean)}`);
    water.sub.hidden = false;
    setText(water.sub, `壶 ${Math.round(asRatio01(state.water.can) * 100)}%`);
    setAttr(
      water.wrap,
      'title',
      state.water.demand > 0
        ? `蓄水 ${one(state.water.reservoir)} · 每天计划用掉 ${one(state.water.demand)} · 污水 ${one(state.water.waste)}（日净化 ${one(state.water.treatCapacity)}）`
        : `蓄水 ${one(state.water.reservoir)} · 净水 ${one(state.water.clean)} · 目前没有建筑每天抽水`
    );
    setAttr(
      water.wrap,
      'data-state',
      state.water.can < 0.15 || (state.water.demand > 0 && state.water.reservoir < state.water.demand) ? 'deficit' : 'ok'
    );

    setText(eco.value, num(state.eco.score));
    if (eco.glyphKey === 'grade') {
      setText(grade, state.eco.grade);
      setAttr(grade, 'data-grade', state.eco.grade);
    }

    setText(people.value, num(state.population));

    // §27 幸福度：综合分 + "哪一维最拖后腿"（十维明细在村庄面板）
    const weak = state.happiness.weakest;
    setText(happy.value, num(state.happiness.overall));
    happy.sub.hidden = weak === null;
    if (weak) {
      setText(happy.sub, `最弱 ${weak.label}`);
      setAttr(
        happy.wrap,
        'title',
        `综合幸福度 ${Math.round(state.happiness.overall)}/100 · 最拖后腿：${weak.label} ${Math.round(weak.value)}/100 · 十维明细见村庄面板`
      );
    } else {
      setAttr(happy.wrap, 'title', `综合幸福度 ${Math.round(state.happiness.overall)}/100`);
    }
    setAttr(happy.wrap, 'data-state', state.happiness.overall < 40 ? 'deficit' : 'ok');
  };

  const destroy = (): void => {
    timeCluster.replaceChildren();
    statsCluster.replaceChildren();
  };

  return { update, destroy };
}
