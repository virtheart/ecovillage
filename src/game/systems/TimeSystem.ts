// AGENTS.md §7 时间系统：秒→分→时→天→季→年 + SimTick/DayStarted/SeasonChanged 事件
import {
  DAILY_TICK_HOUR,
  DAYS_PER_SEASON,
  GAME_MINUTES_PER_SIM_TICK,
  MINUTES_PER_DAY,
  SEASONS_PER_YEAR,
  SIM_TICK_MS
} from '../constants';
import { GameEvent, type ClockState, Season, type TimeOfDay, WeatherType } from '../types';
import { emit } from '../events/EventBus';

const SEASON_ORDER: readonly Season[] = [Season.Spring, Season.Summer, Season.Autumn, Season.Winter];

function timeOfDayFor(hour: number): TimeOfDay {
  if (hour >= 22 || hour < 5) return 'night' as const;
  if (hour < 7) return 'dawn' as const;
  if (hour < 11) return 'morning' as const;
  if (hour < 14) return 'noon' as const;
  if (hour < 18) return 'afternoon' as const;
  return 'evening' as const;
}

const TIME_OF_DAY_START_HOUR: Record<TimeOfDay, number> = {
  dawn: 5,
  morning: 7,
  noon: 12,
  afternoon: 14,
  evening: 18,
  night: 22
};

export class TimeSystem {
  readonly state: ClockState;
  private accumulatorMs = 0;
  private paused = false;
  /** day = dayOffset + gameDayIndex + 1，gameDayIndex 在跨过 DAILY_TICK_HOUR 时 +1 */
  private dayOffset: number;
  private lastGameDayIndex = 0;
  private lastAbsHour = 0;
  private dailyCallbacks: ((day: number, season: Season, year: number) => void)[] = [];
  private hourCallbacks: ((hour: number) => void)[] = [];
  private seasonCallbacks: ((season: Season, year: number) => void)[] = [];

  constructor(startDay = 1) {
    this.dayOffset = Math.max(0, startDay - 1);
    const totalMinutes = DAILY_TICK_HOUR * 60;
    this.state = {
      totalMinutes,
      day: this.dayOffset + 1,
      seasonIndex: 0,
      year: 1,
      hour: DAILY_TICK_HOUR,
      minute: 0,
      timeOfDay: timeOfDayFor(DAILY_TICK_HOUR),
      season: Season.Spring,
      weather: WeatherType.Sunny,
      weatherRemaining: 0,
      temperature: 14
    };
    this.lastGameDayIndex = this.gameDayIndex(totalMinutes);
    this.lastAbsHour = Math.floor(totalMinutes / 60);
  }

  private gameDayIndex(totalMinutes: number): number {
    return Math.floor((totalMinutes - DAILY_TICK_HOUR * 60) / MINUTES_PER_DAY);
  }

  update(deltaMs: number): void {
    if (this.paused) return;
    this.accumulatorMs += deltaMs;
    while (this.accumulatorMs >= SIM_TICK_MS) {
      this.accumulatorMs -= SIM_TICK_MS;
      this.addMinutes(GAME_MINUTES_PER_SIM_TICK);
    }
  }

  advance(days: number): void {
    const minutes = Math.max(0, Math.round(days * MINUTES_PER_DAY));
    const ticksPerMinuteLoop = GAME_MINUTES_PER_SIM_TICK;
    let remaining = minutes;
    while (remaining >= ticksPerMinuteLoop) {
      this.addMinutes(ticksPerMinuteLoop);
      remaining -= ticksPerMinuteLoop;
    }
    if (remaining > 0) this.addMinutes(remaining);
  }

  private addMinutes(minutes: number): void {
    this.state.totalMinutes += minutes;
    const total = this.state.totalMinutes;
    const minuteOfDay = total % MINUTES_PER_DAY;
    this.state.hour = Math.floor(minuteOfDay / 60);
    this.state.minute = minuteOfDay % 60;
    this.state.timeOfDay = timeOfDayFor(this.state.hour);

    // 跨越的整点：h 为“进入的小时”的绝对序号，hourOfDay 即事件时刻
    const newAbsHour = Math.floor(total / 60);
    for (let h = this.lastAbsHour + 1; h <= newAbsHour; h++) {
      const hourOfDay = ((h % 24) + 24) % 24;
      for (const cb of this.hourCallbacks) cb(hourOfDay);
      if (hourOfDay === DAILY_TICK_HOUR) this.onNewDay();
    }
    this.lastAbsHour = newAbsHour;

    emit(GameEvent.SimTick, {
      totalMinutes: total,
      day: this.state.day,
      hour: this.state.hour,
      season: this.state.season
    } satisfies TickPayload);
  }

  private onNewDay(): void {
    const index = this.gameDayIndex(this.state.totalMinutes);
    if (index <= this.lastGameDayIndex) return;
    this.lastGameDayIndex = index;
    this.state.day = this.dayOffset + index + 1;
    const seasonIndex = (Math.floor(index / DAYS_PER_SEASON) % SEASONS_PER_YEAR + SEASONS_PER_YEAR) % SEASONS_PER_YEAR;
    this.state.year = 1 + Math.floor(index / (DAYS_PER_SEASON * SEASONS_PER_YEAR));
    const seasonChanged = seasonIndex !== this.state.seasonIndex;
    this.state.seasonIndex = seasonIndex;
    const season = SEASON_ORDER[seasonIndex] ?? Season.Spring;
    this.state.season = season;

    emit(GameEvent.DayStarted, { day: this.state.day, season, year: this.state.year });
    for (const cb of this.dailyCallbacks) cb(this.state.day, season, this.state.year);
    if (seasonChanged) {
      emit(GameEvent.SeasonChanged, { season, year: this.state.year });
      for (const cb of this.seasonCallbacks) cb(season, this.state.year);
    }
  }

  pause(value: boolean): void {
    this.paused = value;
  }

  isPaused(): boolean {
    return this.paused;
  }

  minuteOfDay(): number {
    return this.state.totalMinutes % MINUTES_PER_DAY;
  }

  isNight(): boolean {
    return this.state.timeOfDay === 'night';
  }

  isDay(): boolean {
    return !this.isNight();
  }

  setTimeOfDay(t: TimeOfDay): void {
    const targetHour = TIME_OF_DAY_START_HOUR[t];
    const dayStart = Math.floor(this.state.totalMinutes / MINUTES_PER_DAY) * MINUTES_PER_DAY;
    this.state.totalMinutes = dayStart + targetHour * 60;
    // 直接跳段视为整点边界：把 hour 游标对齐，避免补发一串历史整点事件
    this.lastAbsHour = Math.floor(this.state.totalMinutes / 60);
    const minuteOfDay = this.state.totalMinutes % MINUTES_PER_DAY;
    this.state.hour = Math.floor(minuteOfDay / 60);
    this.state.minute = minuteOfDay % 60;
    this.state.timeOfDay = t;
  }

  onDaily(cb: (day: number, season: Season, year: number) => void): void {
    this.dailyCallbacks.push(cb);
  }

  onHour(cb: (hour: number) => void): void {
    this.hourCallbacks.push(cb);
  }

  onSeason(cb: (season: Season, year: number) => void): void {
    this.seasonCallbacks.push(cb);
  }

  serialize(): ClockState {
    return { ...this.state };
  }

  restore(s: ClockState): void {
    this.state.totalMinutes = s.totalMinutes;
    this.dayOffset = s.day - 1 - this.gameDayIndex(s.totalMinutes);
    this.state.day = s.day;
    this.state.seasonIndex = s.seasonIndex;
    this.state.year = s.year;
    this.state.hour = s.hour;
    this.state.minute = s.minute;
    this.state.timeOfDay = s.timeOfDay;
    this.state.season = s.season;
    this.state.weather = s.weather;
    this.state.weatherRemaining = s.weatherRemaining;
    this.state.temperature = s.temperature;
    this.lastGameDayIndex = this.gameDayIndex(s.totalMinutes);
    this.lastAbsHour = Math.floor(s.totalMinutes / 60);
    this.accumulatorMs = 0;
  }
}

interface TickPayload {
  totalMinutes: number;
  day: number;
  hour: number;
  season: Season;
}
