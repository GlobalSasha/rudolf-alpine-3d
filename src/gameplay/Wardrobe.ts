import type { HatId, TrailId } from '../core/Contracts';
import type { ProfileStore } from './ProfileStore';

export interface WardrobeItem<Id extends string> {
  id: Id;
  name: string;
  description: string;
  /** Gingerbread cookies */
  price: number;
  icon: string;
  /** Preview swatches, hex */
  colors: string[];
}

export interface WardrobeOutcome {
  ok: boolean;
  bought: boolean;
  reason?: 'not_enough_cookies' | 'invalid';
}

export const HATS: ReadonlyArray<WardrobeItem<HatId>> = [
  {
    id: 'classic', name: 'Классический колпак', price: 0, icon: '🎅', colors: ['#d62828', '#ffffff'],
    description: 'Красный колпак с белым помпоном',
  },
  {
    id: 'santa_gold', name: 'Золотой Санта', price: 60, icon: '✨', colors: ['#ffc300', '#fff3bf'],
    description: 'Праздничный колпак с золотым шитьём',
  },
  {
    id: 'ushanka', name: 'Альпийская ушанка', price: 90, icon: '🧣', colors: ['#7a4a2b', '#f1e3d0'],
    description: 'Тёплый мех для самых морозных вершин',
  },
  {
    id: 'crown', name: 'Корона вершины', price: 120, icon: '👑', colors: ['#ffd43b', '#e63946', '#38bdf8'],
    description: 'Для тех, кто смотрит на Альпы сверху',
  },
  {
    id: 'aviator', name: 'Шлем авиатора', price: 150, icon: '🥽', colors: ['#5c3a21', '#c9a227', '#9bd7f0'],
    description: 'Кожаный шлем с лётными очками',
  },
  {
    id: 'star_wizard', name: 'Звёздный колпак', price: 200, icon: '🌟', colors: ['#27348b', '#ffe066', '#8ecae6'],
    description: 'Ночное небо и звёзды на полях',
  },
];

export const TRAILS: ReadonlyArray<WardrobeItem<TrailId>> = [
  {
    id: 'snow_classic', name: 'Снежный пушок', price: 0, icon: '❄', colors: ['#ffffff', '#d7f0ff'],
    description: 'Лёгкая снежная пыль за спиной',
  },
  {
    id: 'aurora', name: 'Северное сияние', price: 50, icon: '🌌', colors: ['#34d399', '#38bdf8', '#a78bfa'],
    description: 'Переливы полярного неба',
  },
  {
    id: 'gold_stars', name: 'Золотые звёзды', price: 80, icon: '⭐', colors: ['#ffbb27', '#fff3bf'],
    description: 'Искры, как от рождественской звезды',
  },
  {
    id: 'candy_cane', name: 'Леденцовая лента', price: 110, icon: '🍭', colors: ['#e63946', '#ffffff'],
    description: 'Красно-белые полосы, как на леденце',
  },
  {
    id: 'frost_crystal', name: 'Морозный кристалл', price: 140, icon: '💎', colors: ['#a5f3fc', '#38bdf8', '#ffffff'],
    description: 'Звонкие льдинки на каждом вираже',
  },
  {
    id: 'rainbow_comet', name: 'Радужная комета', price: 190, icon: '🌈',
    colors: ['#ff3b5c', '#ffd43b', '#34d399', '#38bdf8', '#a78bfa'],
    description: 'Хвост кометы во все цвета радуги',
  },
];

/** Equips a hat, paying for it first when it is new. */
export function buyOrEquipHat(store: ProfileStore, hatId: HatId): WardrobeOutcome {
  return buyOrEquip(store, HATS.find(h => h.id === hatId), 'unlockedHats', 'equippedHat');
}

export function buyOrEquipTrail(store: ProfileStore, trailId: TrailId): WardrobeOutcome {
  return buyOrEquip(store, TRAILS.find(t => t.id === trailId), 'unlockedTrails', 'equippedTrail');
}

function buyOrEquip<List extends 'unlockedHats' | 'unlockedTrails', Slot extends 'equippedHat' | 'equippedTrail'>(
  store: ProfileStore, item: WardrobeItem<HatId | TrailId> | undefined, list: List, slot: Slot,
): WardrobeOutcome {
  if (!item) return { ok: false, bought: false, reason: 'invalid' };
  const { cookies, [list]: unlocked } = store.getActiveProfile();
  const owned = (unlocked as string[]).includes(item.id);
  if (!owned && cookies < item.price) return { ok: false, bought: false, reason: 'not_enough_cookies' };
  // One write for the price, the item and the change of clothes.
  store.updateProfile(p => {
    if (!owned) {
      p.cookies -= item.price;
      (p[list] as string[]).push(item.id);
    }
    (p as Record<Slot, string>)[slot] = item.id;
  });
  return { ok: true, bought: !owned };
}
