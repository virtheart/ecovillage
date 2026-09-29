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
    mkVital('hunger', '饥饿', vitalHunger),
    mkVital('water', '口渴', vitalThirst)
  );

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
    setMeter(vitalStamina, staminaRatio, toneForRatio(staminaRatio));
    setAttr(vitalStamina, 'title', `体力 ${Math.round(state.stamina)}/${Math.round(state.maxStamina)}`);
    setMeter(vitalHunger, state.hunger, toneForRatio(1 - state.hunger));
    setMeter(vitalThirst, state.thirst, toneForRatio(1 - state.thirst));

    // 资源
    setText(gold.value, num(state.gold));

    const balance = state.energy.produced - state.energy.consumed;
    setText(energy.value, `${num(state.energy.produced)}/${num(state.energy.consumed)}`);
    energy.sub.hidden = false;
    setText(energy.sub, state.energy.stored > 0 ? `存 ${num(state.energy.stored)}` : '');
    setAttr(energy.wrap, 'data-state', balance < -0.05 ? 'deficit' : 'ok');

    setText(water.value, `${num(state.water.reservoir)}/${num(state.water.clean)}`);
    water.sub.hidden = false;
    setText(water.sub, `壶 ${Math.round(state.water.can * 100)}%`);
    setAttr(water.wrap, 'data-state', state.water.can < 0.15 ? 'deficit' : 'ok');

    setText(eco.value, num(state.eco.score));
    if (eco.glyphKey === 'grade') {
      setText(grade, state.eco.grade);
      setAttr(grade, 'data-grade', state.eco.grade);
    }

    setText(people.value, num(state.population));
    setText(happy.value, num(state.happiness.overall));
    setAttr(happy.wrap, 'data-state', state.happiness.overall < 40 ? 'deficit' : 'ok');
  };

  const destroy = (): void => {
    timeCluster.replaceChildren();
    statsCluster.replaceChildren();
  };

  return { update, destroy };
}
