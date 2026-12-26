import type { GearType, RunModifierId, TrackId } from '../core/Contracts';
import { TRACK_LIST } from '../data/tracks';

export interface RunModifierInfo {
  id: RunModifierId;
  name: string;
  icon: string;
  description: string;
}

export interface DailyRunSpec {
  /** Local date, YYYY-MM-DD */
  dateKey: string;
  trackId: TrackId;
  gear: GearType;
  modifiers: [RunModifierId, RunModifierId];
  stickerId: string;
  stickerEmoji: string;
}

export interface AdventDaySlot {
  dateKey: string;
  /** «26 дек» */
  dayLabel: string;
  stickerEmoji: string;
  collected: boolean;
  isToday: boolean;
}

/** Each one touches its own part of the ride, so any two go together. */
export const MODIFIER_CATALOG: readonly RunModifierInfo[] = [
  { id: 'big_air', name: 'Большой полёт', icon: '🪂', description: 'Прыжки выше, а полёт дольше' },
  { id: 'magnet_bag', name: 'Мешок-магнит', icon: '🧲', description: 'Подарки сами летят к Рудольфу весь спуск' },
  { id: 'shield_scarf', name: 'Шарф-щит', icon: '🧣', description: 'Снежный щит со старта и новый через 25 секунд' },
  { id: 'double_points', name: 'Двойные очки', icon: '✌', description: 'Подарки и трюки приносят вдвое больше очков' },
  { id: 'turbo_charge', name: 'Турбозаряд', icon: '⚡', description: 'Ускоритель копится быстрее и горит дольше' },
  { id: 'feather_turn', name: 'Лёгкий кант', icon: '🪶', description: 'Повороты острее, а дуги дают больше скорости' },
];

const GEARS: readonly GearType[] = ['ski', 'snowboard', 'sled', 'saucer'];

const STICKERS: ReadonlyArray<readonly [id: string, emoji: string]> = [
  ['tree', '🎄'], ['gift', '🎁'], ['bell', '🔔'], ['star', '⭐'], ['snowman', '⛄'], ['snowflake', '❄️'],
  ['deer', '🦌'], ['santa', '🎅'], ['cookie', '🍪'], ['candy', '🍬'], ['tangerine', '🍊'], ['cocoa', '☕'],
  ['mittens', '🧤'], ['scarf', '🧣'], ['skis', '🎿'], ['sled', '🛷'], ['candle', '🕯️'], ['penguin', '🐧'],
  ['fireworks', '🎆'], ['mountain', '🏔️'], ['cake', '🍰'], ['angel', '👼'], ['bear', '🧸'], ['moon', '🌙'],
];

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

/** Mulberry32 seeded with an FNV-1a hash of the text. */
function randomOf(text: string): () => number {
  let s = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) s = Math.imul(s ^ text.charCodeAt(i), 0x01000193);
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let n = Math.imul(s ^ (s >>> 15), 1 | s);
    n ^= n + Math.imul(n ^ (n >>> 7), 61 | n);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

export function getTodayKey(date = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** The same run for everyone on a given date. */
export function getDailyRunSpec(dateKey = getTodayKey()): DailyRunSpec {
  const random = randomOf(dateKey);
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  const trackId = pick(TRACK_LIST).id;
  const gear = pick(GEARS);
  const first = pick(MODIFIER_CATALOG).id;
  const second = pick(MODIFIER_CATALOG.filter(m => m.id !== first)).id;
  const [stickerId, stickerEmoji] = pick(STICKERS);
  return { dateKey, trackId, gear, modifiers: [first, second], stickerId, stickerEmoji };
}

/** The last 24 days up to today. A missed day is just an empty slot, nothing is lost with it. */
export function getAdventCalendarDays(stickers: string[], now = new Date()): AdventDaySlot[] {
  return Array.from({ length: 24 }, (_, i) => {
    // Calendar arithmetic at noon, so that a clock change never skips or repeats a day.
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 23 + i, 12);
    const dateKey = getTodayKey(day);
    return {
      dateKey, dayLabel: `${day.getDate()} ${MONTHS[day.getMonth()]}`,
      stickerEmoji: getDailyRunSpec(dateKey).stickerEmoji,
      collected: stickers.includes(dateKey), isToday: i === 23,
    };
  });
}
