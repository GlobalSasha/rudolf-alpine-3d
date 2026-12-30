import { trackCover } from './TrackCoverArt';
import { uiIcon } from './Icons';
import './tokens.css';
import './styles.css';
import type {
  CampaignLiveTarget,
  CampaignProgressState,
  DuelLiveSnapshot,
  GameMode,
  GearType,
  HatId,
  InteractablePrompt,
  PlayerProfile,
  QuestProgress,
  RiderState,
  RunMode,
  RunModifierId,
  RunResult,
  SnowType,
  TrackDefinition,
  TrackDifficulty,
  TrackId,
  TrackStar,
  TrailId,
  WeatherKind,
} from '../core/Contracts';
import type { LeaderboardEntry, ScoreSnapshot, TrackBestRecord } from '../gameplay/ScoreSystem';
import {
  DEFAULT_SETTINGS,
  dismissHint,
  isHintDismissed,
  type GameSettings,
  type HintContext,
  type SavedSession,
} from '../gameplay/GameSave';
import type { AdventDaySlot, DailyRunSpec, MODIFIER_CATALOG } from '../gameplay/DailyRun';
import type { FamilyGhostOption } from '../gameplay/GhostSystem';
import type { RankInfo } from '../gameplay/QuestSystem';
import type { HATS, TRAILS } from '../gameplay/Wardrobe';
import { countTrophies, getMedal, getMedalThresholds, type Medal } from '../gameplay/Medals';
import {
  CAMPAIGN_CHAPTERS,
  CAMPAIGN_STAGES,
  createEmptyCampaignProgress,
  getCampaignStageByTrack,
  getCampaignSummary,
  getFrontierStageIndex,
  getStageStars,
  isStageUnlocked,
} from '../gameplay/Campaign';
import { CHALET_TRACKS } from '../audio/AudioEngine';
import type { InputManager } from '../core/Input';
import { canGoFullscreen, isIOSBrowserNotStandalone, isTouchDevice, toggleFullscreen } from '../core/Device';
import { isHapticsEnabled, setHapticsEnabled, triggerHaptic } from '../core/Haptics';
import { paintSpeedLines } from './SpeedLines';
import { TouchControls } from './TouchControls';
import { MenuBackdrop } from './MenuBackdrop';
import { TrackMiniMap, renderRunReplaySvg } from './TrackMiniMap';
import { GearPreview3D } from './GearPreview3D';
import { TRACK_LIST } from '../data/tracks';

const CLUB_TITLES = { daily: 'Заезд дня', quests: 'Задания', wardrobe: 'Гардероб', family: 'Семья' };
type ClubTab = keyof typeof CLUB_TITLES;
const CLUB_TABS = Object.keys(CLUB_TITLES) as ClubTab[];

// Profile names and avatars can also come from an imported save.
function escapeUI(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function starRow(stars: readonly boolean[] = []): string {
  return [0, 1, 2].map(i => stars[i] ? '★' : '☆').join(' ');
}

export interface UICallbacks {
  onEnterChalet: () => void;
  onNewGame?: () => void;
  onContinueGame?: () => void;
  onOpenMainMenu?: () => void;
  onSetSoundEnabled?: (enabled: boolean) => void;
  onClearLeaderboard?: () => void;
  onSelectWeather: (weather: WeatherKind) => void;
  onToggleMute: () => void;
  onStartRun: (trackId: TrackId, gear: GearType, runMode?: RunMode) => void;
  onCloseGearSelect: () => void;
  onOpenGearSelect?: () => void;
  onNextTrack: () => void;
  onSkipFinish: () => void;
  onRetryRun: () => void;
  onReturnToChalet: () => void;
  onPauseRun?: () => void;
  onResumeRun?: () => void;
  /** `persist` is false while a slider is still being dragged. */
  onSettingsChange?: (patch: Partial<GameSettings>, persist: boolean) => void;
  onSetKidsAssist?: (enabled: boolean) => void;
  onUiTick?: () => void;
  onUiClick?: () => void;
  onStarChime?: (starIndex: number) => void;
  /** The club is about to open: the game answers with fresh `setProfileState` and `setClubData`. */
  onOpenClub?: () => void;
  onStartDailyRun?: () => void;
  onSelectProfile?: (profileId: string) => void;
  onCreateProfile?: (name: string, avatar?: string) => void;
  onRenameProfile?: (profileId: string, name: string) => void;
  onDeleteProfile?: (profileId: string) => void;
  onBuyOrEquipHat?: (hatId: HatId) => void;
  onBuyOrEquipTrail?: (trailId: TrailId) => void;
  onSelectGhostProfile?: (profileId: string | 'auto') => void;
  /** Another track or gear is picked in the wizard: the game answers with `setFamilyGhostOptions`. */
  onRequestGhostOptions?: (trackId: TrackId, gear: GearType) => void;
}

export interface ProfileUIState {
  active: PlayerProfile;
  profiles: PlayerProfile[];
  maxProfiles: number;
  rank: RankInfo;
  /** 0..48 */
  totalStars: number;
}

export interface ClubUIData {
  hats: typeof HATS;
  trails: typeof TRAILS;
  quests: QuestProgress[];
  daily: DailyRunSpec;
  /** Today's sticker is already won */
  dailyDone: boolean;
  modifiers: typeof MODIFIER_CATALOG;
  calendar: AdventDaySlot[];
}

export interface PowerUpHudState {
  /** Seconds left, 0 when off */
  magnetSeconds: number;
  /** The bag keeps the magnet on for the whole run, so there is nothing to count down */
  magnetEndless: boolean;
  shield: boolean;
}

export type RunStarHud = Pick<TrackStar, 'index' | 'collectedThisRun' | 'alreadyOwned'>;

/** Everything the game has handed over for the club, the ride HUD and the ghost picker. */
export interface Wave2UIState {
  profile: ProfileUIState | null;
  club: ClubUIData | null;
  powerUps: PowerUpHudState;
  runStars: RunStarHud[];
  modifiers: RunModifierId[];
  familyGhosts: FamilyGhostOption[];
  selectedGhostId: string | 'auto';
}

export interface UIBestRecordProvider {
  getBestRecord(trackId: TrackId, gear: GearType): TrackBestRecord | null;
  getBestScore(trackId: TrackId): number;
  getLeaderboard?(trackFilter?: TrackId | 'all', limit?: number): LeaderboardEntry[];
  clearLeaderboard?(): void;
}

interface TrackCardSummary {
  id: TrackId;
  name: string;
  subtitle: string;
  inspiration?: string;
  difficulty: TrackDifficulty;
  length: number;
  verticalDrop: number;
  defaultWeather: WeatherKind;
}

const DEFAULT_TRACKS: TrackCardSummary[] = TRACK_LIST;

const WEATHER_LABELS: Record<WeatherKind, string> = {
  sun: 'Солнце',
  snow: 'Снег',
  blizzard: 'Метель',
};

const SNOW_LABELS: Record<SnowType, string> = {
  packed: 'Укатанный снег',
  powder: 'Пухляк',
  ice: 'Лёд',
};

const GEAR_ORDER: GearType[] = ['ski', 'snowboard', 'sled', 'saucer'];

const GEAR_META: Record<
  GearType,
  {
    icon: string;
    title: string;
    short: string;
    badgeClass: string;
    tricks: string[];
    tagline: string;
    desc: string;
    carve: number;
    drift: number;
    brake: number;
    speed: number;
    starsSpeed: number;
    starsTurn: number;
    starsTricks: number;
  }
> = {
  ski: {
    icon: '⛷',
    title: 'Лыжи Alpine ACE',
    short: 'Лыжи',
    badgeClass: 'alpine-badge-green',
    tricks: ['Бэкфлип', 'Мисти-флип', 'Инди-грэб'],
    tagline: 'Быстрые и точные!',
    desc: 'Острый вход в дугу, уверенное торможение и стабильная скорость на жёстком склоне.',
    carve: 92,
    drift: 48,
    brake: 86,
    speed: 90,
    starsSpeed: 5,
    starsTurn: 5,
    starsTricks: 4,
  },
  snowboard: {
    icon: '🏂',
    title: 'Сноуборд Alpine',
    short: 'Сноуборд',
    badgeClass: 'alpine-badge-blue',
    tricks: ['Метод', 'Мисти 540°', 'Тейл-грэб'],
    tagline: 'Свободный фристайл и трюки!',
    desc: 'Широкие дуги, глубокий дрифт в пухляке и зрелищные флипы с мега-трамплинов.',
    carve: 78,
    drift: 92,
    brake: 76,
    speed: 84,
    starsSpeed: 4,
    starsTurn: 4,
    starsTricks: 5,
  },
  sled: {
    icon: '🛷',
    title: 'Альпийские санки',
    short: 'Санки',
    badgeClass: 'alpine-badge-green',
    tricks: ['Мёртвая петля', 'Супермен'],
    tagline: 'Молниеносный разгон на полозьях!',
    desc: 'Деревянные санки на стальных полозьях: стремительный разгон и азартный занос хвоста.',
    carve: 62,
    drift: 82,
    brake: 68,
    speed: 94,
    starsSpeed: 5,
    starsTurn: 3,
    starsTricks: 4,
  },
  saucer: {
    icon: '🥏',
    title: 'Новогодняя ледянка',
    short: 'Ледянка',
    badgeClass: 'alpine-badge-red',
    tricks: ['Вертолёт-штопор', 'Руки вверх!'],
    tagline: 'Весёлый вихрь и заносы!',
    desc: 'Сверхскользкий круглый диск: весёлое раскручивание в виражах и лёгкое скольжение по пухляку!',
    carve: 48,
    drift: 98,
    brake: 52,
    speed: 88,
    starsSpeed: 4,
    starsTurn: 3,
    starsTricks: 5,
  },
};

function toyStarSvg(filled: boolean, size = 24): string {
  const fill = filled ? '#fbbf24' : '#d8e9fa';
  const stroke = filled ? '#b45309' : '#9cc2e6';
  return `<svg class="toy-star ${filled ? 'is-on' : 'is-off'}" width="${size}" height="${size}" viewBox="0 0 40 40" fill="none" aria-hidden="true">
    <path d="M20 3.5L25 13.8L36.3 15.4L28.1 23.4L30 34.7L20 29.4L10 34.7L11.9 23.4L3.7 15.4L15 13.8Z" fill="${fill}" stroke="${stroke}" stroke-width="2.6" stroke-linejoin="round"/>
    ${filled ? '<path d="M20 8L22.6 14.2L17.4 15.5Z" fill="rgba(255,255,255,0.58)"/>' : ''}
  </svg>`;
}

function renderStars(count: number, total: number): string {
  return Array.from({ length: total }, (_, i) => toyStarSvg(i < count)).join('');
}

/** Russian plural: 1 трамплин, 2 трамплина, 5 трамплинов. */
function plural(n: number, one: string, few: string, many: string): string {
  const tens = n % 100;
  const units = n % 10;
  if (units === 1 && tens !== 11) return one;
  if (units >= 2 && units <= 4 && (tens < 12 || tens > 14)) return few;
  return many;
}

type WizardStep = 'mode' | 'gear' | 'tracks';

const WIZARD_STEPS: ReadonlyArray<{ id: WizardStep; label: string }> = [
  { id: 'mode', label: 'Режим' },
  { id: 'gear', label: 'Снаряжение' },
  { id: 'tracks', label: 'Трассы' },
];

/** Medallion on the same gold-rimmed snowy pedestal the 3D gear stands on. */
function modeEmblemSvg(id: string, behind: string, face: string): string {
  return `<svg class="gs-mode-art" viewBox="56 0 208 220" aria-hidden="true">
    <defs>
      <linearGradient id="${id}-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffeaa0"/><stop offset="0.55" stop-color="#f7b02c"/><stop offset="1" stop-color="#c67a0c"/></linearGradient>
      <linearGradient id="${id}-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1757b4"/><stop offset="1" stop-color="#a5e0ff"/></linearGradient>
      <clipPath id="${id}-face"><circle cx="160" cy="96" r="66"/></clipPath>
    </defs>
    <ellipse cx="160" cy="201" rx="92" ry="12" fill="#061635" opacity="0.45"/>
    <path d="M78 181v8c0 9 37 16 82 16s82-7 82-16v-8z" fill="url(#${id}-gold)"/>
    <ellipse cx="160" cy="181" rx="82" ry="15" fill="#fff0b8"/>
    <ellipse cx="160" cy="179" rx="75" ry="12" fill="#ffffff"/>
    <ellipse cx="160" cy="178" rx="48" ry="6" fill="#bfdcf6"/>
    ${behind}
    <circle cx="160" cy="96" r="78" fill="url(#${id}-gold)" stroke="#7a4304" stroke-width="2.5"/>
    <circle cx="160" cy="96" r="69" fill="#7a4304"/>
    <g clip-path="url(#${id}-face)">${face}</g>
    <path d="M112 52a66 66 0 0 1 60-21" fill="none" stroke="#ffffff" stroke-opacity="0.5" stroke-width="5" stroke-linecap="round"/>
  </svg>`;
}

const MODE_ORDER: RunMode[] = ['solo', 'duel', 'campaign'];

const MODE_META: Record<
  RunMode,
  { icon: string; title: string; short: string; text: string; chips: string[]; art: string }
> = {
  solo: {
    icon: '🎿',
    title: 'Одиночное катание',
    short: 'Соло',
    text: `Собирай подарки, крути трюки и&nbsp;бей рекорды на&nbsp;${TRACK_LIST.length}&nbsp;трассах`,
    chips: ['🎁 Подарки и&nbsp;трюки', `🏆 ${TRACK_LIST.length * 3}&nbsp;звёзд`, `${TRACK_LIST.length}&nbsp;трасс`],
    art: modeEmblemSvg(
      'gs-solo',
      `<g stroke="#7d1026" stroke-width="2"><rect x="86" y="149" width="32" height="30" rx="4" fill="#e5384f"/><rect x="82" y="142" width="40" height="11" rx="4" fill="#ff5a6e"/></g>
      <path d="M98 142h8v37h-8z" fill="#ffd24d"/>
      <path d="M102 142c-15-15-22 0 0 0 22 0 15-15 0 0z" fill="#ffd24d" stroke="#a5650a" stroke-width="1.5"/>
      <g stroke="#1d5b22" stroke-width="2"><rect x="207" y="153" width="28" height="26" rx="4" fill="#4fae3c"/><rect x="203" y="146" width="36" height="11" rx="4" fill="#74cf5c"/></g>
      <path d="M217 146h8v33h-8z" fill="#ffffff"/>
      <path d="M221 146c-14-14-20 0 0 0 20 0 14-14 0 0z" fill="#ffffff" stroke="#8fb3a0" stroke-width="1.5"/>`,
      `<rect x="90" y="26" width="140" height="140" fill="url(#gs-solo-sky)"/>
      <circle cx="198" cy="60" r="12" fill="#fff2c2"/>
      <path d="M86 144l32-54 24 26 26-42 26 42 14-16 30 44v30H86z" fill="#78abe8"/>
      <path d="M90 168l62-106 68 106z" fill="#f4faff"/>
      <path d="M152 62l68 106h-56l-18-38 14-22z" fill="#a6cbf3"/>
      <path d="M152 78c-16 16 26 20 12 38s-36 20-14 50" fill="none" stroke="#ffffff" stroke-width="13" stroke-linecap="round"/>
      <path d="M152 78c-16 16 26 20 12 38s-36 20-14 50" fill="none" stroke="#ff4254" stroke-width="7" stroke-linecap="round"/>
      <path d="M114 148l11-27 11 27zM184 150l12-30 12 30z" fill="#17604f"/>`,
    ),
  },
  duel: {
    icon: '⚔',
    title: 'Дуэль с Груммом',
    short: 'Дуэль',
    text: 'Гонка до&nbsp;финиша с&nbsp;Груммом! Его снаряд выпадает случайно',
    chips: ['⚔ Гонка 1&nbsp;на&nbsp;1', '🎲 Случайный снаряд', '📊 Таблица итогов'],
    art: modeEmblemSvg(
      'gs-duel',
      `<g fill="none" stroke-linecap="round">
        <path d="M78 178L244 12" stroke="#7d1026" stroke-width="18"/><path d="M78 178L244 12" stroke="#ff4d63" stroke-width="13"/>
        <path d="M78 178L244 12" stroke="#ffffff" stroke-opacity="0.65" stroke-width="3"/>
        <path d="M242 178L76 12" stroke="#2c5d14" stroke-width="18"/><path d="M242 178L76 12" stroke="#7fd13b" stroke-width="13"/>
        <path d="M242 178L76 12" stroke="#ffffff" stroke-opacity="0.65" stroke-width="3"/>
      </g>`,
      `<path d="M90 26h86l-26 140H90z" fill="#e0314b"/>
      <path d="M176 26h54v140h-80z" fill="#4fa52a"/>
      <path d="M176 22l-16 66 13 6-23 76" fill="none" stroke="#ffffff" stroke-width="7" stroke-linejoin="round"/>
      <g fill="#ffffff" stroke="#12264d" stroke-width="7" stroke-linejoin="round" paint-order="stroke" text-anchor="middle"><text x="125" y="117">V</text><text x="199" y="117">S</text></g>`,
    ),
  },
  campaign: {
    icon: '🏆',
    title: 'Кампания · Кубок Альп',
    short: 'Кампания',
    text: '5 глав и 18 этапов: уложись во время и очки, чтобы открыть следующую трассу',
    chips: ['⏱ Время + очки', '🔓 5 глав · 18 этапов', '👑 Награды глав'],
    art: modeEmblemSvg(
      'gs-camp',
      `<g fill="none" stroke-linecap="round">
        <path d="M160 10L160 28M104 26L114 40M216 26L206 40M72 68L88 74M248 68L232 74" stroke="#ffe07d" stroke-width="6"/>
      </g>
      <path d="M76 172l26-26 10 22-24 14z" fill="#e5384f" stroke="#7d1026" stroke-width="2"/>
      <path d="M244 172l-26-26-10 22 24 14z" fill="#e5384f" stroke="#7d1026" stroke-width="2"/>`,
      `<rect x="90" y="26" width="140" height="140" fill="url(#gs-camp-sky)"/>
      <circle cx="160" cy="64" r="34" fill="#fde047" fill-opacity="0.32"/>
      <path d="M90 166l36-58 26 28 28-46 48 76z" fill="#1e3a8a" fill-opacity="0.38"/>
      <path d="M134 58h52l-6 42a20 20 0 0 1-40 0z" fill="#fbbf24" stroke="#92400e" stroke-width="3.5"/>
      <path d="M142 64h14l-3 30a12 12 0 0 1-8 0z" fill="#fef08a" fill-opacity="0.65"/>
      <path d="M134 66h-13c0 18 7 26 16 26M186 66h13c0 18-7 26-16 26" fill="none" stroke="#f59e0b" stroke-width="6" stroke-linecap="round"/>
      <rect x="150" y="116" width="20" height="18" rx="3" fill="#d97706" stroke="#78350f" stroke-width="2.5"/>
      <rect x="136" y="132" width="48" height="11" rx="5" fill="#92400e" stroke="#451a03" stroke-width="2"/>
      <path d="M160 68l4.2 8.4 9.2 1.2-6.7 6.5 1.6 9.1-8.3-4.3-8.3 4.3 1.6-9.1-6.7-6.5 9.2-1.2z" fill="#fffbeb" stroke="#b45309" stroke-width="1.2"/>`,
    ),
  },
};

const GEAR_ART_SVG: Record<GearType, string> = {
  ski: `<svg viewBox="0 0 88 88" width="68" height="68" fill="none" aria-hidden="true">
    <g transform="rotate(-32 44 44)">
      <rect x="27" y="10" width="12" height="68" rx="6" fill="#38bdf8" stroke="#0369a1" stroke-width="2.5"/>
      <rect x="49" y="10" width="12" height="68" rx="6" fill="#fbbf24" stroke="#b45309" stroke-width="2.5"/>
      <rect x="25" y="38" width="16" height="14" rx="3" fill="#1e3a5f"/>
      <rect x="47" y="38" width="16" height="14" rx="3" fill="#1e3a5f"/>
    </g>
  </svg>`,
  snowboard: `<svg viewBox="0 0 88 88" width="68" height="68" fill="none" aria-hidden="true">
    <g transform="rotate(-32 44 44)">
      <rect x="30" y="8" width="28" height="72" rx="14" fill="#ff6b6b" stroke="#9f1239" stroke-width="2.6"/>
      <rect x="34" y="24" width="20" height="40" rx="8" fill="#ffe066"/>
      <rect x="33" y="27" width="22" height="10" rx="4" fill="#1d4ed8"/>
      <rect x="33" y="51" width="22" height="10" rx="4" fill="#1d4ed8"/>
    </g>
  </svg>`,
  sled: `<svg viewBox="0 0 88 88" width="68" height="68" fill="none" aria-hidden="true">
    <path d="M16 58 H66 C74 58 76 50 71 45" stroke="#64748b" stroke-width="5" stroke-linecap="round"/>
    <path d="M22 65 H72 C79 65 80 57 76 53" stroke="#94a3b8" stroke-width="4" stroke-linecap="round"/>
    <rect x="18" y="36" width="46" height="13" rx="5" fill="#d97706" stroke="#78350f" stroke-width="2.6"/>
    <path d="M26 49 V58 M54 49 V58" stroke="#78350f" stroke-width="4" stroke-linecap="round"/>
  </svg>`,
  saucer: `<svg viewBox="0 0 88 88" width="68" height="68" fill="none" aria-hidden="true">
    <ellipse cx="44" cy="48" rx="32" ry="18" fill="#ef4444" stroke="#991b1b" stroke-width="3"/>
    <ellipse cx="44" cy="44" rx="22" ry="11" fill="#fde047" stroke="#ffffff" stroke-width="2.5"/>
    <circle cx="44" cy="44" r="6" fill="#ef4444"/>
  </svg>`,
};

const MEDAL_META: Record<Exclude<Medal, 'none'>, { icon: string; label: string }> = {
  bronze: { icon: '🥉', label: 'Бронза' },
  silver: { icon: '🥈', label: 'Серебро' },
  gold: { icon: '🥇', label: 'Золото' },
};

const QUALITY_LABELS: Record<GameSettings['quality'], string> = {
  auto: 'Авто',
  ultra: 'Ультра',
  high: 'Высокое',
  medium: 'Среднее',
  low: 'Низкое',
};

const CHALET_TRACK_LABELS = Object.fromEntries(
  Object.entries(CHALET_TRACKS).map(([id, t]) => [id, t.title]),
) as Record<GameSettings['chaletTrack'], string>;
/** Shared by the Main Menu and Pause; both copies are bound and synced together. */
const kidsToggle = `
  <button type="button" class="kids-toggle" data-kids-assist aria-pressed="false">
    <span>Режим „Малыш“<small>Автоподруливание, авто-ускорение и без падений</small></span>
    <i aria-hidden="true"></i>
  </button>`;

function renderSettingsPanel(): string {
  const segment = (attr: string, labels: Record<string, string>) =>
    Object.entries(labels)
      .map(
        ([value, label]) =>
          `<button type="button" class="ny-seg-btn" ${attr}="${value}" aria-pressed="false">${label}</button>`,
      )
      .join('');
  const slider = (key: string, label: string) => `
    <label class="alpine-setting-row">
      <span class="alpine-setting-label">${label}</span>
      <input class="alpine-range" type="range" min="0" max="100" step="5" data-volume="${key}" />
      <output class="alpine-setting-value" data-volume-value="${key}"></output>
    </label>`;
  return `
    <div class="alpine-settings">
      ${kidsToggle}
      <div class="alpine-setting-group">
        <span class="alpine-setting-label">Графика</span>
        <div class="ny-sound-segment" role="group" aria-label="Качество графики">${segment('data-quality', QUALITY_LABELS)}</div>
      </div>
      ${slider('musicVolume', 'Музыка')}
      ${slider('sfxVolume', 'Эффекты')}
      <button type="button" class="kids-toggle" data-haptics aria-pressed="true">
        <span>Виброотклик</span>
        <i aria-hidden="true"></i>
      </button>
      <div class="alpine-setting-group">
        <span class="alpine-setting-label">Мелодия шале</span>
        <div class="ny-sound-segment" role="group" aria-label="Мелодия шале">${segment('data-chalet-track', CHALET_TRACK_LABELS)}</div>
      </div>
      <div class="alpine-legal">
        <a href="https://globalsasha.github.io/rudolf-alpine-3d/privacy.html" target="_blank" rel="noopener noreferrer">Политика конфиденциальности</a>
        <span>v1.0.0</span>
      </div>
    </div>`;
}

/** Shown on touch devices only: where the browser can do it, and on iPhones, where it opens a guide. */
const FULLSCREEN_BUTTON = `
  <button type="button" class="alpine-icon-btn alpine-fullscreen-btn alpine-hidden" data-action="toggle-fullscreen" aria-label="На весь экран">
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"/></svg>
  </button>`;

/** Desktop shortcut next to a button label. The styles hide it on touch devices. */
const keyHint = (keys: string) => ` <span class="alpine-key-hint">[${keys}]</span>`;

/** Far jumps and wrap-arounds land at once: a flight past every card in between tells the player nothing. */
const glide = (steps: number): ScrollBehavior =>
  steps > 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

const HAZARD_ICONS = { jump: '▲', turn_left: '↰', turn_right: '↱', ice: '❄' };
const RIDING_HINT_SECONDS = 8;
const COMPACT_HINT_SECONDS = 4.5;

const HINT_COPY: Record<HintContext, { keyboard: string; touch: string }> = {
  chalet: {
    keyboard: 'WASD — ходьба, E — действие. Выход во двор — через дверь.',
    touch: 'Стик — ходьба, кнопка — действие. Выход во двор — через дверь.',
  },
  yard: {
    keyboard: 'Тропинка с фонарями ведёт к лыжам. Пробел — взять снежок, ещё раз — бросить.',
    touch: 'Тропинка с фонарями ведёт к лыжам. Кнопка снежка: 1-й раз — взять, 2-й — бросить.',
  },
  riding: {
    keyboard: 'A/D — поворот, W — разгон, S — тормоз, Shift — ускорение, Пробел — прыжок, Esc — пауза.',
    touch: 'Стик — поворот, вверх — разгон.',
  },
};

const WEATHER_ICONS: Record<WeatherKind, string> = {
  sun: '☀',
  snow: '❄',
  blizzard: '🌨',
};

const GEAR_SHORT_LABELS: Record<GearType, string> = {
  ski: 'Лыжи',
  snowboard: 'Сноуборд',
  sled: 'Санки',
  saucer: 'Ледянка',
};

const GEAR_FULL_LABELS: Record<GearType, string> = {
  ski: 'Горные лыжи',
  snowboard: 'Сноуборд',
  sled: 'Альпийские санки',
  saucer: 'Новогодняя ледянка',
};

const DIFFICULTY_INFO: Record<
  TrackDifficulty,
  { label: string; shortLabel: string; filterLabel: string; badgeClass: string; dotColor: string }
> = {
  Green: { label: 'Зелёная · Лёгкая', shortLabel: 'Зелёная', filterLabel: 'Лёгкие', badgeClass: 'alpine-badge-green', dotColor: '#00c48c' },
  Blue: { label: 'Синяя · Средняя', shortLabel: 'Синяя', filterLabel: 'Средние', badgeClass: 'alpine-badge-blue', dotColor: '#0088ff' },
  Red: { label: 'Красная · Сложная', shortLabel: 'Красная', filterLabel: 'Сложные', badgeClass: 'alpine-badge-red', dotColor: '#ff4757' },
  Black: { label: 'Чёрная · Экстрим', shortLabel: 'Экстрим', filterLabel: 'Экстрим', badgeClass: 'alpine-badge-black', dotColor: '#9333ea' },
};

function formatTime(seconds: number, compact = false): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const time = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return compact ? time : `${time}.${Math.floor((safe * 10) % 10)}`;
}

export class UIManager {
  private readonly root: HTMLElement;
  private readonly callbacks: UICallbacks;
  private recordProvider: UIBestRecordProvider | null = null;
  private tracks: TrackCardSummary[] = DEFAULT_TRACKS;
  private trackDefMap = new Map<TrackId, TrackDefinition>(TRACK_LIST.map((t) => [t.id, t]));
  private lastHudTrackKey = '';

  private selectedGear: GearType = 'ski';
  private selectedTrackId: TrackId = 'sunnegga';
  private currentWeather: WeatherKind = 'snow';
  private currentMode: GameMode = 'CHALET';
  private pausedGearOrigin: GameMode | null = null;
  private started = false;
  private muted = false;
  private paused = false;
  private savedSession: SavedSession | null = null;
  private settings: GameSettings = { ...DEFAULT_SETTINGS };
  private kidsAssist = false;
  private readonly wave2: Wave2UIState = {
    profile: null, club: null, powerUps: { magnetSeconds: 0, magnetEndless: false, shield: false },
    runStars: [], modifiers: [], familyGhosts: [], selectedGhostId: 'auto',
  };
  private touchControls: TouchControls | null = null;
  private activePrompt: InteractablePrompt | null = null;
  private readonly narrowHud = window.matchMedia('(max-width: 700px), (max-height: 500px)');
  private compactHud = false;
  private shownHint: HintContext | null = null;
  private hintEl!: HTMLElement;
  private hintTextEl!: HTMLElement;
  private leaderboardOpen = false;
  private leaderboardFilter: TrackId | 'all' = 'all';
  private clearConfirmPending = false;
  private clearConfirmTimeout: number | null = null;
  private menuExitTimeout: number | null = null;
  private lastComboDisplayed = 1.0;
  private toastTimeout: number | null = null;
  private trickTimeout: number | null = null;
  private speedLinesShown = 0;

  // DOM references
  private welcomeEl!: HTMLElement;
  private menuBgImgEl!: HTMLElement;
  private menuCanvasEl!: HTMLCanvasElement;
  private menuBackdrop: MenuBackdrop | null = null;
  private continueBtnEl!: HTMLButtonElement;
  private continueMetaEl!: HTMLElement;
  private newGameBtnEl!: HTMLButtonElement;
  private soundOnBtnEl!: HTMLButtonElement;
  private soundOffBtnEl!: HTMLButtonElement;
  private leaderboardModalEl!: HTMLElement;
  private leaderboardListEl!: HTMLElement;
  private leaderboardFilterBtns: HTMLButtonElement[] = [];
  private clearLeaderboardBtnEl!: HTMLButtonElement;
  private chaletHudEl!: HTMLElement;
  private locationLabelEl!: HTMLElement;
  private promptEl!: HTMLElement;
  private promptKeyEl!: HTMLElement;
  private promptTextEl!: HTMLElement;

  private rideHudEl!: HTMLElement;
  private scoreValEl!: HTMLElement;
  private giftsValEl!: HTMLElement;
  private comboBadgeEl!: HTMLElement;
  private comboTextEl!: HTMLElement;
  private comboFillEl!: HTMLElement;
  private duelPillEl!: HTMLElement;
  private campaignPillEl!: HTMLElement;
  private finishCampaignEl!: HTMLElement;
  private campaignProgress: CampaignProgressState = createEmptyCampaignProgress();
  private lastHudCampaignText = '';
  private lastHudCampaignClass = '';
  private progressDiffDotEl!: HTMLElement;
  private progressTrackEl!: HTMLElement;
  private progressTimerEl!: HTMLElement;
  private progressRailEl!: HTMLElement;
  private trackMapWrapEl!: HTMLElement;
  private trackMiniMap!: TrackMiniMap;
  private rideWeatherPillEl!: HTMLElement;
  private speedNumEl!: HTMLElement;
  private gearTagEl!: HTMLElement;
  private surfaceTagEl!: HTMLElement;
  private alertBannerEl!: HTMLElement;
  private hazardPillEl!: HTMLElement;
  private boostEl!: HTMLElement;
  private boostFillEl!: HTMLElement;
  private boostDuration = 0;
  private trickPopupEl!: HTMLElement;
  private calloutEl!: HTMLElement;
  private speedLinesEl!: HTMLCanvasElement;

  private countdownEl!: HTMLElement;
  private countdownNumEl!: HTMLElement;

  private iosGuideEl!: HTMLElement;
  private iosGuideOpen = false;

  private gearModalEl!: HTMLElement;
  private wizardEl!: HTMLElement;
  private gearStageEl!: HTMLElement;
  private gearPreview3D: GearPreview3D | null = null;
  private gearStillsRequested = false;
  private gearStep: WizardStep = 'mode';
  private wizardPaneEls: HTMLElement[] = [];
  private stepTabEls: HTMLButtonElement[] = [];
  private modeCardEls: HTMLElement[] = [];
  private gearSliderEl!: HTMLElement;
  private gearDotsEl!: HTMLElement;
  private gearCounterEl!: HTMLElement;
  private gearScrollTimer: number | null = null;
  private ignoreGearScrollUntil = 0;
  private wizardBackBtnEl!: HTMLButtonElement;
  private wizardNextBtnEl!: HTMLButtonElement;
  /** Where the first step leads back to: the yard, the pause or the results. */
  private wizardExitLabel = 'Назад во двор';
  /** What drove the wizard last. After Tab, Enter belongs to the focused control and not to the wizard. */
  private wizardInput: 'pointer' | 'keys' | 'tab' = 'pointer';
  private selectedRunMode: RunMode = 'solo';
  private selectionSummaryEl!: HTMLElement;
  private trophyCountEl!: HTMLElement;
  private finishMedalEl!: HTMLElement;
  private trackDiffFilter: TrackDifficulty | 'all' = 'all';
  private trackFiltersEl!: HTMLElement;
  private trackDiffFilterBtns: HTMLButtonElement[] = [];
  private trackGridEl!: HTMLElement;
  private coverResizeObserver?: ResizeObserver;
  private coverTimer: number | undefined;
  /** Slider size the covers were last drawn for. */
  private coveredSize = '';
  private sliderDotsEl!: HTMLElement;
  private slideCounterEl!: HTMLElement;
  private visibleTrackIds: TrackId[] = [];
  private sliderScrollTimer: number | null = null;
  private ignoreTrackScrollUntil = 0;

  private finishCinematic = false;
  private totalFrame = 0;
  private finishModalEl!: HTMLElement;
  private finishPlaqueEl!: HTMLElement;
  private finishRibbonEl!: HTMLElement;
  private finishRecordBadgeEl!: HTMLElement;
  private finishTitleEl!: HTMLElement;
  private finishSubtitleEl!: HTMLElement;
  private finishStatsEl!: HTMLElement;
  private finishDuelCompareEl!: HTMLElement;
  private finishRetryBtnEl!: HTMLButtonElement;

  private pauseModalEl!: HTMLElement;
  private pauseMetaEl!: HTMLElement;
  private finishStarsEl!: HTMLElement;
  private finishScoreEl!: HTMLElement;
  private finishStarHintEl!: HTMLElement;
  private finishRouteDetailsEl!: HTMLDetailsElement;
  private starChimeTimers: number[] = [];
  private lastHudProgressPct = 0;
  private lastHudKmh = -1;
  private lastHudGear = '';
  private lastHudSnow = '';
  private lastHudScore = -1;
  private lastHudScoreAt = 0;
  private lastHudGifts = '';
  private lastHudPauseMeta = '';
  private lastHudDuelText = '';
  private lastHudDuelClass = '';
  private lastHudHazardText = '';
  private lastHudHazardClass = '';
  private lastHudAlertText = '';
  private lastHudAlertHidden = true;
  private lastHudComboShown = false;
  private lastHudComboText = '';
  private lastHudComboScale = -1;
  private lastHudProgressPctStr = '';
  private lastHudBoostReady: boolean | null = null;
  private lastHudBoostBurning: boolean | null = null;
  private lastHudBoostPct = -1;
  private comboPopRaf: number | null = null;
  private calloutPopRaf: number | null = null;
  private trickPopRaf: number | null = null;
  private toastEl!: HTMLElement;
  private weatherButtons: HTMLButtonElement[] = [];
  private muteButtons: HTMLButtonElement[] = [];

  constructor(container: HTMLElement, callbacks: UICallbacks, recordProvider?: UIBestRecordProvider) {
    this.root = container;
    this.callbacks = callbacks;
    this.recordProvider = recordProvider ?? null;
    this.buildDOM();
    this.syncHudLayout();
    this.narrowHud.addEventListener('change', this.syncHudLayout);
    window.addEventListener('pointerdown', this.handleHintPointer, true);
    this.root.addEventListener('click', this.handleHapticClick, true);
    this.syncVisibility();
  }

  public attachTouchInput(input: InputManager): void {
    this.touchControls = new TouchControls(this.root, input, this.syncHudLayout);
    this.syncTouchControls();
  }

  private syncTouchControls(): void {
    this.touchControls?.setContext(this.currentMode, this.started && !this.paused && !this.clubDialog.open, this.activePrompt);
  }

  public setTracks(tracks: TrackDefinition[]): void {
    if (!tracks.length) return;
    this.trackDefMap.clear();
    for (const t of tracks) this.trackDefMap.set(t.id, t);
    this.tracks = tracks.map((t) => ({
      id: t.id,
      name: t.name,
      subtitle: t.subtitle,
      inspiration: t.inspiration,
      difficulty: t.difficulty,
      length: t.length,
      verticalDrop: t.verticalDrop,
      defaultWeather: t.defaultWeather,
    }));
    this.renderTrackCards();
  }

  public setRecordProvider(provider: UIBestRecordProvider): void {
    this.recordProvider = provider;
    this.renderTrackCards();
    if (this.leaderboardOpen) {
      this.renderLeaderboard();
    }
  }

  public setSavedSession(session: SavedSession | null): void {
    this.savedSession = session;
    this.syncMenuSaveState();
  }

  public setSettings(s: GameSettings): void {
    this.settings = { ...s };
    this.syncSettingsPanels();
  }

  /** Marks every `[data-kids-assist]` toggle. A click on one should go to `callbacks.onSetKidsAssist`. */
  public setKidsAssist(enabled: boolean): void {
    this.kidsAssist = enabled;
    this.boostEl.classList.toggle('auto', enabled);
    this.touchControls?.setBoost(this.boostEl.classList.contains('ready'), this.boostEl.classList.contains('burning'), enabled);
    this.root.querySelectorAll('[data-kids-assist]').forEach((btn) => {
      btn.classList.toggle('active', enabled);
      btn.setAttribute('aria-pressed', String(enabled));
    });
  }

  public isKidsAssist(): boolean {
    return this.kidsAssist;
  }

  private clubDialog!: HTMLDialogElement;
  private clubPanel!: HTMLElement;
  private clubTab: ClubTab = 'daily';
  private magnetBadge!: HTMLElement;
  private shieldBadge!: HTMLElement;
  private shownMagnet = 0;
  private shownShield = false;

  private bindClub(): void {
    this.clubDialog = this.q<HTMLDialogElement>('[data-role="club"]');
    this.clubPanel = this.q('[data-role="club-panel"]');
    this.magnetBadge = this.q('[data-role="magnet"]');
    this.shieldBadge = this.q('[data-role="shield"]');
    this.root.querySelectorAll('[data-action="open-club"]').forEach(button => {
      button.addEventListener('click', () => {
        this.callbacks.onOpenClub?.();
        this.clubDialog.showModal();
        this.selectClubTab('daily');
        this.syncTouchControls();
      });
    });
    this.clubDialog.addEventListener('close', () => this.syncTouchControls());
    this.clubDialog.addEventListener('keydown', ev => {
      ev.stopPropagation(); // Typing in a name must never steer Rudolf or change the weather.
      if (!(ev.target instanceof HTMLElement) || !ev.target.hasAttribute('data-club-tab')) return;
      const index = CLUB_TABS.indexOf(this.clubTab);
      const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: CLUB_TABS.length - 1 }[ev.key];
      if (next === undefined) return;
      ev.preventDefault();
      this.selectClubTab(CLUB_TABS[(next + CLUB_TABS.length) % CLUB_TABS.length]);
    });
    this.clubDialog.addEventListener('click', ev => {
      const btn = (ev.target as HTMLElement).closest('button');
      if (!btn || btn.disabled) return;
      const d = btn.dataset;
      if (d.clubTab) this.selectClubTab(d.clubTab as ClubTab);
      if (d.action === 'close-club') this.clubDialog.close();
      if (d.action === 'start-daily') {
        this.clubDialog.close();
        this.callbacks.onStartDailyRun?.();
      }
      if (d.hat) this.callbacks.onBuyOrEquipHat?.(d.hat as HatId);
      if (d.trail) this.callbacks.onBuyOrEquipTrail?.(d.trail as TrailId);
      if (this.runInProgress()) return;
      if (d.profile) this.callbacks.onSelectProfile?.(d.profile);
      if (d.quickName) {
        const input = this.q<HTMLInputElement>('[data-role="new-name"]');
        input.value = d.quickName;
        input.focus();
      }
      if (d.deleteProfile) {
        const p = this.wave2.profile?.profiles.find(p => p.id === d.deleteProfile);
        if (p && window.confirm(`Удалить профиль «${p.name}» вместе с рекордами и призраками?`)) {
          this.callbacks.onDeleteProfile?.(p.id);
        }
      }
    });
    this.clubDialog.addEventListener('submit', ev => {
      ev.preventDefault();
      const form = ev.target as HTMLFormElement;
      const data = new FormData(form);
      const name = String(data.get('name') ?? '').trim();
      if (!name || this.runInProgress()) return;
      if (form.dataset.rename) this.callbacks.onRenameProfile?.(form.dataset.rename, name);
      else this.callbacks.onCreateProfile?.(name, String(data.get('avatar')));
    });
    this.q<HTMLSelectElement>('[data-role="ghost-select"]').addEventListener('change', ev => {
      this.callbacks.onSelectGhostProfile?.((ev.target as HTMLSelectElement).value);
      // The game can answer for the last ridden track first. Refresh for the wizard selection.
      this.requestGhostOptions();
    });
  }

  private runInProgress(): boolean {
    return this.runLoading || !!this.pausedGearOrigin || ['COUNTDOWN', 'RIDING', 'WIPEOUT', 'RECOVERY'].includes(this.currentMode);
  }

  private selectClubTab(tab: ClubTab): void {
    this.clubTab = tab;
    this.clubDialog.querySelectorAll<HTMLButtonElement>('[data-club-tab]').forEach(button => {
      const active = button.dataset.clubTab === tab;
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
      if (active) button.focus({ preventScroll: true });
    });
    this.clubPanel.setAttribute('aria-labelledby', 'club-' + tab);
    this.clubPanel.scrollTop = 0;
    this.renderClub();
  }

  private renderClub(): void {
    const { profile, club } = this.wave2;
    if (!this.clubDialog.open || !profile || !club) return;
    const { active, rank } = profile;
    const { daily } = club;
    const focus = document.activeElement;
    const focusIndex = focus instanceof HTMLElement && this.clubPanel.contains(focus)
      ? Array.from(this.clubPanel.querySelectorAll<HTMLElement>('button,input')).indexOf(focus)
      : -1;
    const scroll = this.clubPanel.scrollTop;
    let html = '';
    switch (this.clubTab) {
      case 'daily':
        html = `<div class="club-daily">
          <section class="club-card club-today">
            <small>Сегодня · ${GEAR_FULL_LABELS[daily.gear]}</small>
            <h3>${this.trackDefMap.get(daily.trackId)?.name}</h3>
            ${daily.modifiers.map(id => {
              const m = club.modifiers.find(m => m.id === id)!;
              return `<div class="club-mod"><span>${m.icon}</span><div><b>${m.name}</b><p>${m.description}</p></div></div>`;
            }).join('')}
            <p>${daily.stickerEmoji} ${club.dailyDone ? 'Наклейка уже в коллекции' : 'Доберись до финиша за наклейкой'}</p>
            <button class="club-primary" data-action="start-daily" ${this.runInProgress() ? 'disabled' : ''}>Поехали в Заезд дня!</button>
          </section>
          <section class="club-card">
            <h3>Адвент-календарь</h3>
            <div class="club-calendar">${club.calendar.map(day => `
              <div class="${day.collected ? 'won' : ''}" ${day.isToday ? 'aria-current="date"' : ''} title="${day.dayLabel}">
                <span>${day.collected ? day.stickerEmoji : ''}</span>${day.dayLabel}
              </div>`).join('')}</div>
            <p>Пропущенные дни остаются пустыми. Все наклейки сохраняются.</p>
          </section>
        </div>`;
        break;
      case 'quests': {
        const bar = (value: number, max: number, label: string) =>
          `<div class="club-meter"><progress value="${value}" max="${max}" aria-label="${escapeUI(label)}"></progress>${value} / ${max}</div>`;
        html = `<section class="club-card club-rank"><small>Ранг лыжника · ${rank.rank}/10</small>
          <h3>${rank.title}</h3>${bar(rank.inRankProgress, rank.nextRankNeed, 'Ранг лыжника')}</section>
          ${club.quests.map(q => `<section class="club-card">
            <div class="club-row"><b>${escapeUI(q.title)}</b><strong>+${q.rewardCookies} 🍪</strong></div>
            ${bar(q.progress, q.target, q.title)}</section>`).join('')}`;
        break;
      }
      case 'wardrobe': {
        const shelf = (title: string, type: 'hat' | 'trail', items: ClubUIData['hats'] | ClubUIData['trails'],
          unlocked: readonly string[], equipped: string) => `<h3>${title}</h3><div class="club-shelf">${items.map(item => {
          const wearing = item.id === equipped;
          const owned = unlocked.includes(item.id);
          return `<section class="club-card club-item" title="${item.description}">
            <span style="background:linear-gradient(125deg,${item.colors.join(',')})">${item.icon}</span>
            <b>${item.name}</b>
            <button data-${type}="${item.id}" aria-pressed="${wearing}" ${wearing || (!owned && active.cookies < item.price) ? 'disabled' : ''}>
              ${wearing ? 'Надето' : owned ? 'Надеть' : `Купить · ${item.price} 🍪`}</button></section>`;
        }).join('')}</div>`;
        html = `<strong class="club-balance">🍪 ${active.cookies}</strong>` +
          shelf('Шапки', 'hat', club.hats, active.unlockedHats, active.equippedHat) +
          shelf('Шлейфы', 'trail', club.trails, active.unlockedTrails, active.equippedTrail);
        break;
      }
      case 'family': {
        const locked = this.runInProgress();
        const field = 'name="name" maxlength="16" required pattern=".*\\S.*" autocomplete="off"';
        html = `<h3>Семья · ${profile.profiles.length} / ${profile.maxProfiles}</h3>
          ${locked ? '<p>Закончи спуск, чтобы сменить или создать профиль.</p>' : ''}
          <fieldset ${locked ? 'disabled' : ''}>${profile.profiles.map(p => {
            const id = escapeUI(p.id), name = escapeUI(p.name);
            return `<div class="club-card club-member">
              <button data-profile="${id}" aria-pressed="${p.id === active.id}">${escapeUI(p.avatar)} ${name} ${p.id === active.id ? '✓' : ''}</button>
              <form data-rename="${id}"><input ${field} value="${name}" aria-label="Новое имя для ${name}"><button>Сохранить</button></form>
              ${profile.profiles.length > 1 ? `<button data-delete-profile="${id}" aria-label="Удалить профиль ${name}">Удалить</button>` : ''}
            </div>`;
          }).join('')}
          ${profile.profiles.length < profile.maxProfiles ? `<form class="club-card club-new">
            <h3>Новый профиль</h3>
            <div class="club-avatars" role="radiogroup" aria-label="Аватар">${['🦌','🐧','🐻','🦊','🦉','⛄'].map((a,i) =>
              `<label><input type="radio" name="avatar" value="${a}" ${i ? '' : 'checked'}><span>${a}</span></label>`).join('')}</div>
            <div class="club-names">${['Мама','Папа','Саша'].map(name =>
              `<button type="button" data-quick-name="${name}">${name}</button>`).join('')}</div>
            <div class="club-row"><input ${field} data-role="new-name" aria-label="Имя нового профиля" placeholder="Твоё имя">
            <button class="club-primary">Создать</button></div>
          </form>` : ''}</fieldset>`;
      }
    }
    this.clubPanel.innerHTML = html;
    this.clubPanel.scrollTop = scroll;
    if (focusIndex >= 0) {
      const next = this.clubPanel.querySelectorAll<HTMLElement>('button,input')[focusIndex];
      (next && !next.matches(':disabled,[data-delete-profile]') ? next : this.clubPanel).focus({ preventScroll: true });
    }
  }

  private requestGhostOptions(): void {
    this.callbacks.onRequestGhostOptions?.(this.selectedTrackId, this.selectedGear);
  }


  public getWave2State(): Readonly<Wave2UIState> {
    return this.wave2;
  }

  public setProfileState(state: ProfileUIState): void {
    this.wave2.profile = state;
    const { active, rank, totalStars } = state;
    const avatarHtml =
      active.avatar === '🦌' ? uiIcon('rudolf', 'md') : escapeUI(active.avatar);
    const content = `<span class="club-avatar">${avatarHtml}</span>
      <span class="club-identity"><b>${escapeUI(active.name)}</b><small>Ранг ${rank.rank}</small></span>
      <span class="club-wallet"><span>${uiIcon('cookie', 'xs')} ${active.cookies}</span><strong>${uiIcon('star', 'xs')} ${totalStars}/${TRACK_LIST.length * 3}</strong></span>`;
    this.root.querySelectorAll('[data-role="profile"]').forEach(el => { el.innerHTML = content; });
    this.q('[data-role="total-stars"]').textContent = `★ ${totalStars} / ${TRACK_LIST.length * 3}`;
    const menuTopStars = this.root.querySelector<HTMLElement>('[data-role="menu-top-stars"]');
    if (menuTopStars) menuTopStars.textContent = `${totalStars}/${TRACK_LIST.length * 3}`;
    if (this.isGearSelectOpen()) {
      this.renderTrackCards();
      this.requestGhostOptions();
    }
    this.renderClub();
  }

  public setClubData(data: ClubUIData): void {
    this.wave2.club = data;
    this.renderClub();
    if (this.wave2.modifiers.length) this.setActiveModifiersHud(this.wave2.modifiers);
  }

  /** Called on every frame of a ride. */
  public setPowerUpHud(state: PowerUpHudState): void {
    this.wave2.powerUps = state;
    const seconds = state.magnetEndless ? Infinity : Math.max(0, Math.ceil(state.magnetSeconds));
    if (seconds !== this.shownMagnet) {
      if (!!seconds !== !!this.shownMagnet) {
        this.magnetBadge.classList.toggle('alpine-hidden', !seconds);
      }
      this.shownMagnet = seconds;
      this.magnetBadge.textContent = state.magnetEndless ? '🧲 ∞' : `🧲 ${seconds} с`;
    }
    if (state.shield !== this.shownShield) {
      this.shownShield = state.shield;
      this.shieldBadge.classList.toggle('alpine-hidden', !state.shield);
    }
  }

  public setRunStarsHud(stars: RunStarHud[]): void {
    this.wave2.runStars = stars;
    const found = [false, false, false];
    for (const star of stars) found[star.index] = star.collectedThisRun;
    const row = this.q('[data-role="run-stars"]');
    row.textContent = starRow(found);
    row.setAttribute('aria-label', `Звёзды заезда: ${found.filter(Boolean).length} из 3`);
  }

  public setActiveModifiersHud(modifiers: RunModifierId[]): void {
    this.wave2.modifiers = modifiers;
    const row = this.q('[data-role="run-modifiers"]');
    row.classList.toggle('alpine-hidden', !modifiers.length);
    row.innerHTML = modifiers.length ? 'Заезд дня ' + modifiers.map(id => {
      const m = this.wave2.club?.modifiers.find(item => item.id === id);
      return m ? `<span title="${m.name}" aria-label="${m.name}">${m.icon}<b>${m.name}</b></span>` : '';
    }).join('') : '';
  }

  public setFamilyGhostOptions(options: FamilyGhostOption[], selectedId: string | 'auto'): void {
    this.wave2.familyGhosts = options;
    this.wave2.selectedGhostId = selectedId;
    const picker = this.q<HTMLSelectElement>('[data-role="ghost-select"]');
    this.q('[data-role="ghost-picker"]').classList.toggle('alpine-hidden', !options.length);
    picker.replaceChildren(new Option('Авто (Медаль)', 'auto'),
      ...options.map(p => new Option(`${p.avatar} ${p.profileName}`, p.profileId)));
    picker.value = options.some(p => p.profileId === selectedId) ? selectedId : 'auto';
  }

  /** The gear wizard can be open over a paused run, which the game itself still sees as paused. */
  public isGearSelectOpen(): boolean {
    return this.currentMode === 'GEAR_SELECT';
  }

  public handleBackAction(): boolean {
    if (this.clubDialog.open) {
      this.clubDialog.close();
      return true;
    }
    if (this.iosGuideOpen) {
      this.closeIosGuide();
      return true;
    }
    if (this.leaderboardOpen) {
      this.closeLeaderboardModal();
      return true;
    }
    if (this.pausedGearOrigin) {
      this.closeGearSelect();
      return true;
    }
    const settings = this.welcomeEl.querySelector<HTMLDetailsElement>('.ny-settings[open]');
    if (!this.started && settings) {
      settings.open = false;
      return true;
    }
    return false;
  }

  public openMainMenu(): void {
    if (this.menuExitTimeout !== null) {
      window.clearTimeout(this.menuExitTimeout);
      this.menuExitTimeout = null;
    }
    this.started = false;
    this.paused = false;
    this.leaderboardOpen = false;
    this.clearConfirmPending = false;
    this.welcomeEl.classList.remove('ny-exiting');
    this.pauseModalEl.classList.add('alpine-hidden');
    this.leaderboardModalEl.classList.add('alpine-hidden');
    this.syncMenuSaveState();
    this.syncVisibility();
    this.menuBackdrop?.start();
    const primaryBtn = this.savedSession ? this.continueBtnEl : this.newGameBtnEl;
    if (primaryBtn && !primaryBtn.disabled) {
      requestAnimationFrame(() => primaryBtn.focus());
    }
  }

  public hideMainMenu(instant = false): void {
    this.blurSettingsSlider();
    if (this.menuExitTimeout !== null) {
      window.clearTimeout(this.menuExitTimeout);
      this.menuExitTimeout = null;
    }
    this.leaderboardOpen = false;
    this.leaderboardModalEl.classList.add('alpine-hidden');
    if (instant || this.started) {
      this.started = true;
      this.welcomeEl.classList.remove('ny-exiting');
      this.menuBackdrop?.stop();
      this.syncVisibility();
      return;
    }
    this.welcomeEl.classList.add('ny-exiting');
    this.menuExitTimeout = window.setTimeout(() => {
      this.started = true;
      this.welcomeEl.classList.remove('ny-exiting');
      this.menuBackdrop?.stop();
      this.syncVisibility();
      this.menuExitTimeout = null;
    }, 240);
  }

  public setMode(mode: GameMode): void {
    const previousMode = this.currentMode;
    if (mode !== previousMode && (previousMode === 'CHALET' || previousMode === 'YARD')) {
      this.toastEl.classList.remove('visible');
    }
    if (mode !== 'GEAR_SELECT') {
      this.pausedGearOrigin = null;
      this.clearSliderScrollTimers();
    }
    this.currentMode = mode;
    this.renderClub();
    if (mode !== 'RIDING') {
      this.paused = false;
    }
    if (mode === 'GEAR_SELECT') {
      this.wizardExitLabel = this.pausedGearOrigin
        ? 'Назад к паузе'
        : previousMode === 'FINISH' ? 'К результатам' : 'Назад во двор';
      this.wizardInput = 'pointer';
      this.wizardEl.classList.remove('gs-animated');
      this.gearStep = 'mode';
      this.renderTrackCards();
      this.syncGearStepUI();
      this.requestGearStills();
    }
    this.syncVisibility();
  }

  public setChaletLocation(label: string): void {
    this.locationLabelEl.textContent = label;
  }

  public setWeather(weather: WeatherKind): void {
    this.currentWeather = weather;
    this.weatherButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.weather === weather);
    });
    this.rideWeatherPillEl.textContent = WEATHER_LABELS[weather];
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.muteButtons.forEach((btn) => {
      btn.classList.toggle('muted', muted);
      btn.innerHTML = uiIcon(muted ? 'soundOff' : 'soundOn', 'md');
      btn.title = muted ? 'Включить звук (M)' : 'Выключить звук (M)';
    });
    if (this.soundOnBtnEl && this.soundOffBtnEl) {
      this.soundOnBtnEl.classList.toggle('active', !muted);
      this.soundOnBtnEl.setAttribute('aria-pressed', String(!muted));
      this.soundOffBtnEl.classList.toggle('active', muted);
      this.soundOffBtnEl.setAttribute('aria-pressed', String(muted));
    }
  }

  public setPaused(paused: boolean): void {
    if (!paused) this.blurSettingsSlider();
    this.paused = paused;
    this.rideHudEl.dataset.rideMode = paused ? 'PAUSED' : this.currentMode;
    this.pauseModalEl.classList.toggle('alpine-hidden', !paused);
    this.syncTouchControls();
  }

  public setInteractionPrompt(prompt: InteractablePrompt | null): void {
    this.activePrompt = prompt;
    this.syncTouchControls();
    if (!prompt || !this.started || (this.currentMode !== 'CHALET' && this.currentMode !== 'YARD')) {
      this.promptEl.classList.add('alpine-hidden');
      return;
    }
    this.promptKeyEl.textContent = prompt.keyHint;
    this.promptTextEl.textContent = prompt.label;
    this.promptEl.classList.remove('alpine-hidden');
  }

  public setYardSnowballState(state: 'idle' | 'crafting' | 'holding'): void {
    this.touchControls?.setSnowballState(state);
  }

  public setCountdown(label: string | null): void {
    if (!label) {
      this.countdownEl.classList.add('alpine-hidden');
      return;
    }
    this.countdownNumEl.textContent = label;
    this.countdownEl.classList.remove('alpine-hidden');
  }

  public setCampaignProgress(progress: CampaignProgressState): void {
    this.campaignProgress = progress;
    if (this.currentMode === 'GEAR_SELECT' && this.gearStep === 'tracks' && this.selectedRunMode === 'campaign') {
      this.renderTrackCards();
    }
  }

  public updateRidingHUD(
    rider: RiderState,
    score: ScoreSnapshot,
    trackName?: string,
    difficulty?: TrackDifficulty,
    activeTrack?: TrackDefinition,
    duel?: DuelLiveSnapshot | null,
    campaign?: CampaignLiveTarget | null,
  ): void {
    const ready = rider.boostCharge >= .35;
    const burning = rider.boostActive;
    // Duration depends on the charge actually spent. The physics clock pauses in the air.
    this.boostDuration = burning ? Math.max(this.boostDuration, rider.boostTimer) : 0;
    const charge = burning ? rider.boostTimer / (this.boostDuration || 1) : rider.boostCharge;
    const percent = Math.round(Math.max(0, Math.min(1, charge)) * 100);
    if (this.lastHudBoostPct !== percent) {
      this.lastHudBoostPct = percent;
      this.boostFillEl.style.transform = `scaleX(${percent / 100})`;
      this.boostEl.setAttribute('aria-valuenow', String(percent));
    }
    if (this.lastHudBoostReady !== ready) {
      this.lastHudBoostReady = ready;
      this.boostEl.classList.toggle('ready', ready);
    }
    if (this.lastHudBoostBurning !== burning) {
      this.lastHudBoostBurning = burning;
      this.boostEl.classList.toggle('burning', burning);
    }
    this.touchControls?.setBoost(ready, burning, this.kidsAssist);

    const kmh = Math.round(rider.speed * 3.6);
    if (kmh !== this.lastHudKmh) {
      this.lastHudKmh = kmh;
      this.speedNumEl.textContent = String(kmh);
    }
    const gearLabel = GEAR_SHORT_LABELS[rider.gear] ?? 'Лыжи';
    if (gearLabel !== this.lastHudGear) {
      this.lastHudGear = gearLabel;
      this.gearTagEl.textContent = gearLabel;
    }

    if (rider.snowType !== this.lastHudSnow) {
      this.lastHudSnow = rider.snowType;
      this.surfaceTagEl.textContent = SNOW_LABELS[rider.snowType];
      this.surfaceTagEl.className = `alpine-surface-tag ${rider.snowType}`;
    }

    if (score.score !== this.lastHudScore) {
      const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;
      const bigJump =
        this.lastHudScore < 0 ||
        score.score === 0 ||
        Math.abs(score.score - this.lastHudScore) >= 50;
      if (bigJump || nowMs === 0 || nowMs - this.lastHudScoreAt >= 66) {
        this.lastHudScore = score.score;
        this.lastHudScoreAt = nowMs;
        this.scoreValEl.textContent = score.score.toLocaleString('ru-RU');
      }
    }
    const giftsText = this.compactHud
      ? `${score.giftsCollected}/${score.totalGifts}`
      : `${score.giftsCollected} / ${score.totalGifts}`;
    if (giftsText !== this.lastHudGifts) {
      this.lastHudGifts = giftsText;
      this.giftsValEl.textContent = giftsText;
    }

    const resolvedTrack =
      activeTrack ??
      (trackName ? Array.from(this.trackDefMap.values()).find((t) => t.name === trackName) : undefined) ??
      this.trackDefMap.get(this.selectedTrackId);
    const resolvedName = trackName ?? resolvedTrack?.name ?? '';
    const resolvedDiff = difficulty ?? resolvedTrack?.difficulty;
    const trackKey = `${resolvedTrack?.id ?? ''}|${resolvedName}|${resolvedDiff ?? ''}`;

    if (trackKey !== this.lastHudTrackKey) {
      this.lastHudTrackKey = trackKey;
      if (resolvedName) {
        this.progressTrackEl.textContent = resolvedName;
      }
      if (resolvedDiff) {
        const info = DIFFICULTY_INFO[resolvedDiff];
        this.progressDiffDotEl.style.background = info.dotColor;
        this.progressDiffDotEl.style.color = info.dotColor;
        this.progressDiffDotEl.classList.remove('alpine-hidden');
      } else {
        this.progressDiffDotEl.classList.add('alpine-hidden');
      }
      if (resolvedTrack) {
        this.trackMiniMap.setTrack(resolvedTrack);
      }
    }

    const time = formatTime(score.timeSeconds, this.compactHud);
    if (this.progressTimerEl.textContent !== time) this.progressTimerEl.textContent = time;
    this.lastHudProgressPct = Math.max(0, Math.min(100, Math.round(rider.progress * 100)));
    if (this.pauseMetaEl && resolvedName) {
      const pauseMeta = `${resolvedName} · ${this.lastHudProgressPct}%`;
      if (pauseMeta !== this.lastHudPauseMeta) {
        this.lastHudPauseMeta = pauseMeta;
        this.pauseMetaEl.textContent = pauseMeta;
      }
    }
    // Run time stands still while paused or wiped out, so it counts seconds actually ridden.
    if (
      this.shownHint === 'riding' &&
      this.currentMode === 'RIDING' &&
      score.timeSeconds >= (this.compactHud ? COMPACT_HINT_SECONDS : RIDING_HINT_SECONDS)
    ) {
      this.closeHint();
    }
    if (this.compactHud) {
      const pctStr = `${(Math.max(0, Math.min(1, rider.progress)) * 100).toFixed(1)}%`;
      if (pctStr !== this.lastHudProgressPctStr) {
        this.lastHudProgressPctStr = pctStr;
        this.progressRailEl.style.setProperty('--progress', pctStr);
      }
    } else {
      this.trackMiniMap.update(rider, duel?.progress);
    }

    // Live Duel rival indicator pill
    if (duel) {
      const gearShort = GEAR_SHORT_LABELS[duel.gear] ?? 'Лыжи';
      let statusText: string;
      let leadClass: string;
      if (duel.grinchFinished) {
        statusText = `😈 Грумм (${gearShort}) · Финишировал!`;
        leadClass = 'is-behind';
      } else if (duel.gapMeters >= 2) {
        statusText = `⚔ Грумм (${gearShort}) · Ты впереди +${duel.gapMeters} м`;
        leadClass = 'is-ahead';
      } else if (duel.gapMeters <= -2) {
        statusText = `⚔ Грумм (${gearShort}) · Впереди на ${Math.abs(duel.gapMeters)} м!`;
        leadClass = 'is-behind';
      } else {
        statusText = `⚔ Грумм (${gearShort}) · Ноздря в ноздрю!`;
        leadClass = 'is-even';
      }
      if (this.compactHud) {
        const gap = Math.abs(duel.gapMeters);
        const lead = gap < 2 ? 'рядом' : `${duel.gapMeters < 0 ? 'впереди' : 'позади'} ${gap} м`;
        statusText = `Грумм · ${duel.grinchFinished ? 'финиш' : lead}`;
      }
      const nextClass = `alpine-duel-pill ${leadClass}`;
      if (statusText !== this.lastHudDuelText) {
        this.lastHudDuelText = statusText;
        this.duelPillEl.textContent = statusText;
      }
      if (nextClass !== this.lastHudDuelClass) {
        this.lastHudDuelClass = nextClass;
        this.duelPillEl.className = nextClass;
      }
    } else if (this.lastHudDuelClass !== 'alpine-duel-pill alpine-hidden') {
      this.lastHudDuelClass = 'alpine-duel-pill alpine-hidden';
      this.duelPillEl.className = this.lastHudDuelClass;
    }

    // Live Campaign target indicator pill (time delta + score check)
    if (campaign) {
      const rem = campaign.targetTimeSec - score.timeSeconds;
      const remText = rem >= 0 ? `−${rem.toFixed(1)} с` : `+${Math.abs(rem).toFixed(1)} с`;
      const scoreOk = score.score >= campaign.targetScore;
      const timeOk = rem >= 0;
      const text = this.compactHud
        ? `🏆 ${remText} · ${scoreOk ? '✓' : `${Math.round(score.score / 100) / 10}k/${Math.round(campaign.targetScore / 100) / 10}k`}`
        : `🏆 Этап ${campaign.stageIndex + 1}/${campaign.totalStages} · ⏱ ${remText} · ${scoreOk ? '✓ Очки' : `${score.score.toLocaleString('ru-RU')}/${campaign.targetScore.toLocaleString('ru-RU')}`}`;
      const cls = `alpine-campaign-pill ${timeOk && scoreOk ? 'is-ok' : !timeOk ? 'is-late' : 'is-pending'}`;
      if (text !== this.lastHudCampaignText) {
        this.lastHudCampaignText = text;
        this.campaignPillEl.textContent = text;
      }
      if (cls !== this.lastHudCampaignClass) {
        this.lastHudCampaignClass = cls;
        this.campaignPillEl.className = cls;
      }
    } else if (this.lastHudCampaignClass !== 'alpine-campaign-pill alpine-hidden') {
      this.lastHudCampaignClass = 'alpine-campaign-pill alpine-hidden';
      this.campaignPillEl.className = this.lastHudCampaignClass;
    }

    // Combo badge
    const showCombo = score.combo > 1.0 && score.comboTimer > 0;
    if (showCombo !== this.lastHudComboShown) {
      this.lastHudComboShown = showCombo;
      this.comboBadgeEl.classList.toggle('alpine-hidden', !showCombo);
    }
    if (showCombo) {
      const comboText = `×${score.combo.toFixed(2).replace(/\.00$/, '')}`;
      if (comboText !== this.lastHudComboText) {
        this.lastHudComboText = comboText;
        this.comboTextEl.textContent = comboText;
      }
      const scaleVal = Math.round(Math.max(0, Math.min(1, score.comboTimer / score.comboDuration)) * 100) / 100;
      if (scaleVal !== this.lastHudComboScale) {
        this.lastHudComboScale = scaleVal;
        this.comboFillEl.style.transform = `scaleX(${scaleVal})`;
      }

      if (score.combo > this.lastComboDisplayed) {
        this.comboBadgeEl.classList.remove('pop');
        if (this.comboPopRaf !== null) cancelAnimationFrame(this.comboPopRaf);
        this.comboPopRaf = requestAnimationFrame(() => {
          this.comboPopRaf = null;
          this.comboBadgeEl.classList.add('pop');
        });
        window.setTimeout(() => this.comboBadgeEl.classList.remove('pop'), 180);
      }
    }
    this.lastComboDisplayed = score.combo;

    // Upcoming Hazard Radar pill
    if (rider.upcomingHazard && rider.mode !== 'wipeout') {
      const dist = Math.max(5, Math.round(rider.upcomingHazard.distance));
      let label = '';
      let kindClass = 'hazard-jump';
      switch (rider.upcomingHazard.kind) {
        case 'jump':
          label = `⛷ Трамплин · ${dist} м`;
          kindClass = 'hazard-jump';
          break;
        case 'turn_left':
          label = `↰ Резкий поворот налево · ${dist} м`;
          kindClass = 'hazard-turn';
          break;
        case 'turn_right':
          label = `↱ Резкий поворот направо · ${dist} м`;
          kindClass = 'hazard-turn';
          break;
        case 'ice':
          label = `❄ Лёд впереди · ${dist} м`;
          kindClass = 'hazard-ice';
          break;
      }
      const symbol = HAZARD_ICONS[rider.upcomingHazard.kind];
      const text = this.compactHud ? `${symbol} ${dist} м` : label;
      const nextClass = `alpine-hazard-pill ${kindClass}`;
      if (text !== this.lastHudHazardText) {
        this.lastHudHazardText = text;
        this.hazardPillEl.textContent = text;
        this.hazardPillEl.setAttribute('aria-label', label);
      }
      if (nextClass !== this.lastHudHazardClass) {
        this.lastHudHazardClass = nextClass;
        this.hazardPillEl.className = nextClass;
      }
    } else if (this.lastHudHazardClass !== 'alpine-hazard-pill alpine-hidden') {
      this.lastHudHazardClass = 'alpine-hazard-pill alpine-hidden';
      this.hazardPillEl.className = this.lastHudHazardClass;
    }

    // Contextual alerts
    if (rider.mode === 'wipeout') {
      const alertText = 'Падение! Рудольф поднимается…';
      if (alertText !== this.lastHudAlertText) {
        this.lastHudAlertText = alertText;
        this.alertBannerEl.textContent = alertText;
      }
      if (this.lastHudAlertHidden) {
        this.lastHudAlertHidden = false;
        this.alertBannerEl.classList.remove('alpine-hidden');
      }
    } else if (rider.offPiste) {
      const alertText = isTouchDevice()
        ? 'Вне трассы · нажмите ↺'
        : 'Вне трассы — вернитесь на склон или нажмите [R]';
      if (alertText !== this.lastHudAlertText) {
        this.lastHudAlertText = alertText;
        this.alertBannerEl.textContent = alertText;
      }
      if (this.lastHudAlertHidden) {
        this.lastHudAlertHidden = false;
        this.alertBannerEl.classList.remove('alpine-hidden');
      }
    } else if (!this.lastHudAlertHidden) {
      this.lastHudAlertHidden = true;
      this.alertBannerEl.classList.add('alpine-hidden');
    }
  }

  public setFinishCinematic(active: boolean): void {
    this.finishCinematic = active;
    this.syncVisibility();
  }

  public showFinishModal(result: RunResult, isNewRecord: boolean): void {
    const track = this.trackDefMap.get(result.trackId) ?? TRACK_LIST[0];
    const th = getMedalThresholds(track);
    const medal = getMedal(result.score, th);
    const rewards = this.q('[data-role="finish-rewards"]');
    const items = [
      result.cookiesEarned && `+${result.cookiesEarned} 🍪`,
      result.newStars && `+${result.newStars} ★`,
      ...(result.completedQuestTitles ?? []).map(title => `✓ ${title}`),
      result.rankUp && `Ранг ${result.rankUp.rank} · ${result.rankUp.title}`,
      result.dailyStickerDate && `❄ Наклейка Адвента · ${result.dailyStickerDate.split('-').reverse().join('.')}`,
    ].filter((item): item is string => !!item);
    rewards.classList.toggle('alpine-hidden', !items.length);
    rewards.innerHTML = items.map(item => `<span>${escapeUI(item)}</span>`).join('');
    const miss = result.nearMissMedal;
    const banner = this.q('[data-role="near-medal"]');
    banner.classList.toggle('alpine-hidden', !miss);
    if (miss) {
      const name = { bronze: 'Бронзы', silver: 'Серебра', gold: 'Золота' }[miss.medal];
      const points = plural(miss.deficit, 'очка', 'очков', 'очков');
      banner.textContent = `Почти получилось! До ${name} не хватило ${miss.deficit.toLocaleString('ru-RU')} ${points}`;
    }
    const duel = result.duel;
    const campaign = result.campaign;
    const isDuel = Boolean(duel) && !campaign;
    const isCampaign = Boolean(campaign);
    const starCount = isCampaign
      ? campaign!.starsEarned
      : isDuel
        ? duel!.winner === 'rudolf'
          ? 3
          : duel!.winner === 'tie'
            ? 2
            : 1
        : medal === 'gold'
          ? 3
          : medal === 'silver'
            ? 2
            : medal === 'bronze'
              ? 1
              : 0;
    const stamps = {
      gold: 'УРА! ФИНИШ!',
      silver: 'ФИНИШ!',
      bronze: 'ФИНИШ!',
      none: 'ФИНИШ!',
    };
    this.finishPlaqueEl.classList.toggle('is-duel', isDuel);
    this.finishRibbonEl.classList.toggle('is-duel-win', isDuel && duel!.winner === 'rudolf' || (isCampaign && campaign!.passed));
    this.finishRibbonEl.classList.toggle('is-duel-loss', isDuel && duel!.winner === 'grinch' || (isCampaign && !campaign!.passed));
    this.finishTitleEl.textContent = isCampaign
      ? campaign!.passed
        ? `🏆 ЭТАП ${campaign!.stageIndex + 1} ПРОЙДЕН!`
        : `⏱ ЕЩЁ ЧУТЬ-ЧУТЬ!`
      : isDuel
        ? duel!.winner === 'rudolf'
          ? '🏆 ПОБЕДА В ДУЭЛИ!'
          : duel!.winner === 'grinch'
            ? '😈 ГРУММ ПОБЕДИЛ!'
            : '🤝 НИЧЬЯ В ДУЭЛИ!'
        : stamps[medal];
    this.finishSubtitleEl.textContent = isCampaign
      ? `🏆 Глава ${campaign!.chapterIndex + 1}: ${campaign!.chapterTitle} · ${track.name}`
      : isDuel
        ? `⚔ Дуэль · ${track.name}`
        : `${track.name} · ${GEAR_META[result.gear].icon} ${GEAR_FULL_LABELS[result.gear]}`;
    this.finishRecordBadgeEl.classList.toggle('alpine-hidden', !isNewRecord || isDuel);
    this.q('[data-role="finish-route"]').innerHTML = renderRunReplaySvg(track, result.telemetry, result.events);
    if (this.finishRouteDetailsEl) this.finishRouteDetailsEl.open = false;

    // 3 big glossy 3D holiday stars popping in sequentially!
    for (const id of this.starChimeTimers) window.clearTimeout(id);
    this.starChimeTimers.length = 0;
    this.finishStarsEl.innerHTML = [0, 1, 2]
      .map((idx) => {
        const lit = idx < starCount;
        const size = idx === 1 ? 82 : 68;
        const cls = `toy-finish-star ${idx === 1 ? 'is-mid' : ''} ${lit ? 'is-lit' : 'is-empty'}`;
        return `<span class="${cls}" style="--star-delay:${idx * 60}ms">${toyStarSvg(lit, size)}</span>`;
      })
      .join('');
    for (let i = 0; i < starCount; i++) {
      this.starChimeTimers.push(window.setTimeout(() => this.callbacks.onStarChime?.(i), 60 + i * 60));
    }

    const tricksTotal = (result.breakdown?.tricksCount ?? 0) + (result.breakdown?.railsCount ?? 0);

    this.finishCampaignEl.classList.toggle('alpine-hidden', !isCampaign);
    if (isCampaign && campaign) {
      this.finishStatsEl.classList.remove('alpine-hidden');
      this.finishDuelCompareEl.classList.add('alpine-hidden');
      this.finishMedalEl.classList.add('alpine-hidden');
      this.finishStarHintEl.classList.remove('alpine-hidden');
      this.finishStarHintEl.textContent = campaign.newlyUnlockedTrackName
        ? `🔓 Открыт этап: ${campaign.newlyUnlockedTrackName}!`
        : campaign.chapterCompleted && campaign.chapterRewardLabel
          ? `🎁 Награда главы: ${campaign.chapterRewardLabel}`
          : campaign.passed
            ? `Звёзды этапа: ${'★'.repeat(campaign.bestStars)}${'☆'.repeat(3 - campaign.bestStars)}`
            : 'Для открытия следующей трассы выполни оба условия';
      const bossLine = campaign.isBoss
        ? `<div class="camp-check ${campaign.beatGrumm ? 'ok' : 'miss'}">${campaign.beatGrumm ? '✓' : '☆'} Босс-дуэль с Груммом (для 3★): ${campaign.beatGrumm ? 'Победа!' : 'Нужно обогнать'}</div>`
        : '';
      this.finishCampaignEl.innerHTML = `
        <div class="camp-check ${campaign.timePassed ? 'ok' : 'miss'}">${campaign.timePassed ? '✓' : '✗'} Время: <b>${formatTime(result.timeSeconds)}</b> / лимит ${formatTime(campaign.targetTimeSec)}</div>
        <div class="camp-check ${campaign.scorePassed ? 'ok' : 'miss'}">${campaign.scorePassed ? '✓' : '✗'} Очки: <b>${result.score.toLocaleString('ru-RU')}</b> / цель ${campaign.targetScore.toLocaleString('ru-RU')}</div>
        ${bossLine}
      `;
      this.finishStatsEl.innerHTML = `
        <div class="toy-stat-card">
          <span class="toy-stat-ic" aria-hidden="true">🎁</span>
          <b class="toy-stat-val">${result.giftsCollected}/${result.totalGifts}</b>
          <span class="toy-stat-lbl">Подарки</span>
        </div>
        <div class="toy-stat-card">
          <span class="toy-stat-ic" aria-hidden="true">⚡</span>
          <b class="toy-stat-val">${tricksTotal}</b>
          <span class="toy-stat-lbl">Трюки</span>
        </div>
        <div class="toy-stat-card">
          <span class="toy-stat-ic" aria-hidden="true">🍪</span>
          <b class="toy-stat-val">+${campaign.rewardCookies}</b>
          <span class="toy-stat-lbl">Бонус</span>
        </div>`;
      const nextBtn = this.root.querySelector<HTMLButtonElement>('[data-action="next-track"]');
      if (nextBtn) {
        nextBtn.textContent = campaign.passed && campaign.stageIndex + 1 < campaign.totalStages
          ? 'Следующий этап →'
          : 'Этапы кампании';
      }
      this.finishRetryBtnEl.innerHTML = (campaign.passed ? '↻ Улучшить' : '↻ Повторить') + keyHint('R');
    } else if (isDuel && duel) {
      const diffSec = Math.abs(result.timeSeconds - duel.timeSeconds).toFixed(1);
      const timeSummary =
        duel.winner === 'rudolf'
          ? `Ты приехал быстрее Грумма на ${diffSec} с!`
          : duel.winner === 'grinch'
            ? `Грумм опередил тебя на ${diffSec} с — возьми реванш!`
            : 'Финишировали одновременно!';
      this.finishStarHintEl.classList.remove('alpine-hidden');
      this.finishStarHintEl.textContent = timeSummary;
      this.finishMedalEl.classList.add('alpine-hidden');
      this.finishStatsEl.classList.add('alpine-hidden');
      this.finishDuelCompareEl.classList.remove('alpine-hidden');

      const row = (
        icon: string,
        label: string,
        rVal: string,
        gVal: string,
        rBetter: boolean,
        gBetter: boolean,
      ) => `
        <div class="toy-duel-row">
          <span class="toy-duel-cell is-r ${rBetter ? 'is-win' : ''}">${rVal}</span>
          <span class="toy-duel-metric"><span aria-hidden="true">${icon}</span> ${label}</span>
          <span class="toy-duel-cell is-g ${gBetter ? 'is-win' : ''}">${gVal}</span>
        </div>`;

      const rSpeed = Math.round(result.maxSpeedKmh);
      const gSpeed = Math.round(duel.maxSpeedKmh);
      this.finishDuelCompareEl.innerHTML = `
        <div class="toy-duel-head">
          <div class="toy-duel-racer is-r ${duel.winner === 'rudolf' ? 'is-champ' : ''}">
            <span class="toy-duel-who">${duel.winner === 'rudolf' ? '👑 ' : ''}🦌 Рудольф</span>
            <span class="toy-duel-gear">${GEAR_META[result.gear].icon} ${GEAR_META[result.gear].short}</span>
          </div>
          <span class="toy-duel-vs">VS</span>
          <div class="toy-duel-racer is-g ${duel.winner === 'grinch' ? 'is-champ' : ''}">
            <span class="toy-duel-who">${duel.winner === 'grinch' ? '👑 ' : ''}😈 Грумм</span>
            <span class="toy-duel-gear">${GEAR_META[duel.gear].icon} ${GEAR_META[duel.gear].short}</span>
          </div>
        </div>
        <div class="toy-duel-rows">
          ${row('⏱', 'Финиш', formatTime(result.timeSeconds), formatTime(duel.timeSeconds), result.timeSeconds < duel.timeSeconds - 0.04, duel.timeSeconds < result.timeSeconds - 0.04)}
          ${row('🏆', 'Очки', result.score.toLocaleString('ru-RU'), duel.score.toLocaleString('ru-RU'), result.score > duel.score, duel.score > result.score)}
          ${row('🎁', 'Подарки', `${result.giftsCollected}/${result.totalGifts}`, `${duel.giftsCollected}/${duel.totalGifts}`, result.giftsCollected > duel.giftsCollected, duel.giftsCollected > result.giftsCollected)}
          ${row('💨', 'Скорость', `${rSpeed} км/ч`, `${gSpeed} км/ч`, rSpeed > gSpeed, gSpeed > rSpeed)}
          ${row('⚡', 'Трюки', String(tricksTotal), String(duel.tricksCount), tricksTotal > duel.tricksCount, duel.tricksCount > tricksTotal)}
        </div>`;
      this.finishRetryBtnEl.innerHTML = '↻ Реванш!' + keyHint('R');
    } else {
      this.finishStatsEl.classList.remove('alpine-hidden');
      this.finishDuelCompareEl.classList.add('alpine-hidden');
      this.finishRetryBtnEl.innerHTML = '↻ Ещё раз' + keyHint('R');
      // 3 chunky playful kid-friendly stat badges (zero spreadsheet rows!)
      this.finishStatsEl.innerHTML = `
        <div class="toy-stat-card">
          <span class="toy-stat-ic" aria-hidden="true">🎁</span>
          <b class="toy-stat-val">${result.giftsCollected}/${result.totalGifts}</b>
          <span class="toy-stat-lbl">Подарки</span>
        </div>
        <div class="toy-stat-card">
          <span class="toy-stat-ic" aria-hidden="true">⚡</span>
          <b class="toy-stat-val">${tricksTotal}</b>
          <span class="toy-stat-lbl">Трюки</span>
        </div>
        <div class="toy-stat-card">
          <span class="toy-stat-ic" aria-hidden="true">⏱</span>
          <b class="toy-stat-val">${formatTime(result.timeSeconds)}</b>
          <span class="toy-stat-lbl">Время</span>
        </div>`;
    }

    const output = this.finishScoreEl;
    cancelAnimationFrame(this.totalFrame);
    const start = performance.now();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const count = (now: number) => {
      const t = reduced ? 1 : Math.min(1, Math.max(0, now - start) / 760);
      output.textContent = Math.round(result.score * (1 - (1 - t) ** 3)).toLocaleString('ru-RU');
      if (t < 1) this.totalFrame = requestAnimationFrame(count);
    };
    count(start);
    if (!isDuel && !isCampaign) this.renderFinishMedal(result);
    this.setMode('FINISH');
  }

  private renderFinishMedal(result: RunResult): void {
    const def = this.trackDefMap.get(result.trackId);
    this.finishMedalEl.classList.toggle('alpine-hidden', !def);
    if (!def) return;
    const th = getMedalThresholds(def);
    const medal = getMedal(result.score, th);
    const next =
      medal === 'none'
        ? { label: '1-й звезды', score: th.bronze }
        : medal === 'bronze'
          ? { label: '2-й звезды', score: th.silver }
          : medal === 'silver'
            ? { label: '3-й звезды', score: th.gold }
            : null;
    this.finishStarHintEl.classList.toggle('alpine-hidden', Boolean(result.nearMissMedal));
    if (next) {
      const diff = Math.max(1, next.score - result.score).toLocaleString('ru-RU');
      this.finishStarHintEl.textContent = `⭐ Ещё ${diff} до ${next.label}!`;
    } else {
      this.finishStarHintEl.textContent = '🏆 Все 3 звезды собраны!';
    }
    const earned =
      medal === 'none' ? 'Финиш пройден!' : `${MEDAL_META[medal].icon} ${MEDAL_META[medal].label}`;
    this.finishMedalEl.textContent = earned;
  }

  public clearRideCallouts(): void {
    if (this.trickTimeout !== null) window.clearTimeout(this.trickTimeout);
    this.trickTimeout = null;
    this.trickPopupEl.className = 'alpine-trick-popup alpine-hidden';
    this.trickPopupEl.textContent = '';
    this.calloutEl.className = 'alpine-callout';
    this.calloutEl.textContent = '';
    this.boostDuration = 0;
  }

  public showPerfectStomp(streak: number): void {
    this.showTrickPopup(`ИДЕАЛЬНЫЙ СТОМП${streak >= 2 ? ' ×' + streak : ''}!`, true);
  }

  public showTrickPopup(text: string, perfect = false): void {
    this.trickPopupEl.classList.toggle('perfect', perfect);
    // The first successful move replaces the riding tutorial in the same HUD area.
    if (this.shownHint === 'riding') this.closeHint();
    this.trickPopupEl.textContent = text;
    this.trickPopupEl.classList.remove('alpine-hidden', 'fade-out');
    this.trickPopupEl.classList.remove('pop');
    if (this.trickPopRaf !== null) cancelAnimationFrame(this.trickPopRaf);
    this.trickPopRaf = requestAnimationFrame(() => {
      this.trickPopRaf = null;
      this.trickPopupEl.classList.add('pop');
    });

    if (this.trickTimeout !== null) {
      window.clearTimeout(this.trickTimeout);
    }
    this.trickTimeout = window.setTimeout(() => {
      this.trickPopupEl.classList.add('fade-out');
      this.trickTimeout = window.setTimeout(() => {
        this.trickPopupEl.classList.add('alpine-hidden');
        this.trickPopupEl.classList.remove('pop', 'fade-out');
        this.trickTimeout = null;
      }, 280);
    }, 1520);
  }

  /** Small callout that floats up beside Rudolf, on the side of whatever he has just missed. */
  public showCallout(text: string, side: 'left' | 'right'): void {
    if (this.compactHud && this.shownHint === 'riding') this.closeHint();
    this.calloutEl.textContent = text;
    this.calloutEl.className = `alpine-callout ${side}`;
    if (this.calloutPopRaf !== null) cancelAnimationFrame(this.calloutPopRaf);
    this.calloutPopRaf = requestAnimationFrame(() => {
      this.calloutPopRaf = null;
      this.calloutEl.classList.add('pop');
    });
  }

  /** 0..1. Skips changes too small to see, so cruising at a steady speed leaves the DOM alone. */
  public setSpeedLines(strength: number): void {
    const next = strength < 0.02 ? 0 : Math.min(1, strength);
    if (next === this.speedLinesShown || (next > 0 && Math.abs(next - this.speedLinesShown) < 0.02)) return;
    this.speedLinesShown = next;
    this.speedLinesEl.style.opacity = next.toFixed(2);
    this.speedLinesEl.classList.toggle('active', next > 0);
  }

  public showToast(message: string, durationMs = 2400): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('visible');
    if (this.toastTimeout !== null) {
      window.clearTimeout(this.toastTimeout);
    }
    this.toastTimeout = window.setTimeout(() => {
      this.toastEl.classList.remove('visible');
      this.toastTimeout = null;
    }, durationMs);
  }

  public getSelectedSelection(): { trackId: TrackId; gear: GearType } {
    return { trackId: this.selectedTrackId, gear: this.selectedGear };
  }

  public dispose(): void {
    this.clubDialog.close();
    cancelAnimationFrame(this.totalFrame);
    for (const id of this.starChimeTimers) window.clearTimeout(id);
    this.starChimeTimers.length = 0;
    this.coverResizeObserver?.disconnect();
    window.clearTimeout(this.coverTimer);
    this.touchControls?.dispose();
    this.touchControls = null;
    this.narrowHud.removeEventListener('change', this.syncHudLayout);
    window.removeEventListener('pointerdown', this.handleHintPointer, true);
    this.root.removeEventListener('click', this.handleHapticClick, true);
    window.removeEventListener('keydown', this.handleMenuKeydown, true);
    document.removeEventListener('fullscreenchange', this.syncFullscreenButtons);
    this.menuBackdrop?.dispose();
    this.menuBackdrop = null;
    this.gearPreview3D?.dispose();
    this.gearPreview3D = null;
    if (this.toastTimeout !== null) {
      window.clearTimeout(this.toastTimeout);
    }
    if (this.trickTimeout !== null) {
      window.clearTimeout(this.trickTimeout);
    }
    if (this.menuExitTimeout !== null) {
      window.clearTimeout(this.menuExitTimeout);
    }
    if (this.clearConfirmTimeout !== null) {
      window.clearTimeout(this.clearConfirmTimeout);
    }
    this.clearSliderScrollTimers();
    this.root.innerHTML = '';
  }

  private buildDOM(): void {
    this.root.innerHTML = `
      <!-- New Year Whoville / Grinch-Style Animated Launch Menu -->
      <div class="ny-menu-screen" data-role="welcome" role="dialog" aria-label="Главное меню Альпы Рудольфа">
        <div class="ny-menu-bg-wrap" aria-hidden="true">
          <img class="ny-menu-bg" data-role="menu-bg-img" src="./assets/menu-bg.jpg" alt="" decoding="async" />
          <div class="ny-menu-scrim"></div>
        </div>
        <canvas class="ny-menu-canvas" data-role="menu-canvas" aria-hidden="true"></canvas>
        <div class="ny-top-badge" aria-hidden="true">
          <span class="ny-top-badge-item">${uiIcon('mountain', 'sm')}${TRACK_LIST.length} трасс</span>
          <span class="ny-top-badge-sep">·</span>
          <span>4 снаряда</span>
          <span class="ny-top-badge-sep">·</span>
          <span class="ny-top-badge-stars">${uiIcon('star', 'sm')}<span data-role="menu-top-stars">0/${TRACK_LIST.length * 3}</span></span>
        </div>
        ${FULLSCREEN_BUTTON}

        <div class="ny-menu-layout">
          <div class="ny-menu-column">
            <header class="ny-menu-header">
              <div class="ny-eyebrow">
                ${uiIcon('mountain', 'sm')}
                Зимнее приключение
              </div>
              <h1 class="ny-title">Альпы <span>Рудольфа</span></h1>
            </header>

            <nav class="ny-menu-nav" aria-label="Меню запуска">
              <button type="button" class="club-entry" data-menu-item="club" data-action="open-club" aria-haspopup="dialog">
                <span data-role="profile"></span><span class="club-link">Клуб ›</span>
              </button>
              <button type="button" class="ny-menu-btn ny-btn-primary" data-action="continue-game" data-menu-item="0">
                <span class="ny-btn-main">
                  <span class="ny-btn-title">Продолжить</span>
                  <span class="ny-btn-meta" data-role="continue-meta">Пока нет сохранения</span>
                </span>
                <span class="ny-btn-arrow" aria-hidden="true">${uiIcon('playGreen', 'md')}</span>
              </button>

              <button type="button" class="ny-menu-btn ny-btn-glass" data-action="new-game" data-menu-item="1">
                <span class="ny-btn-main">
                  <span class="ny-btn-title">Новая игра</span>
                  <span class="ny-btn-meta">Начать в шале</span>
                </span>
                <span class="ny-btn-arrow" aria-hidden="true">${uiIcon('plus', 'md')}</span>
              </button>

              <button type="button" class="ny-menu-btn ny-btn-glass" data-action="open-leaderboard" data-menu-item="2">
                <span class="ny-btn-main">
                  <span class="ny-btn-title">Рейтинг</span>
                  <span class="ny-btn-meta">Рекорды трасс</span>
                </span>
                <span class="ny-btn-arrow" aria-hidden="true">${uiIcon('starWhite', 'md')}</span>
              </button>

              <div class="ny-sound-row" data-role="menu-sound-row">
                <div class="ny-btn-main">
                  <span class="ny-btn-title">Звук</span>
                  <span class="ny-btn-meta">Музыка и эффекты</span>
                </div>
                <div class="ny-sound-segment" role="group" aria-label="Звук">
                  <button type="button" class="ny-seg-btn active" data-sound="on" aria-pressed="true">Да</button>
                  <button type="button" class="ny-seg-btn" data-sound="off" aria-pressed="false">Нет</button>
                </div>
              </div>

              <details class="ny-settings">
                <summary class="ny-settings-summary" data-action="toggle-settings" data-menu-item="3">Настройки</summary>
                ${renderSettingsPanel()}
              </details>

              <button type="button" class="ny-menu-btn ny-btn-glass alpine-hidden" data-action="quit-app" data-menu-item="4">
                <span class="ny-btn-main">
                  <span class="ny-btn-title">Выйти из игры</span>
                  <span class="ny-btn-meta">Закрыть программу</span>
                </span>
                <span class="ny-btn-arrow ny-btn-arrow-danger" aria-hidden="true">${uiIcon('close', 'sm')}</span>
              </button>
            </nav>

            <footer class="ny-menu-footer">
              <span>↑↓ выбор</span>
              <span>·</span>
              <span>Enter / Пробел — открыть</span>
              <span>·</span>
              <span>F11 — полный экран</span>
            </footer>
          </div>
        </div>
      </div>

      <!-- Festive Leaderboard Modal -->
      <div class="alpine-modal-backdrop ny-leaderboard-backdrop alpine-hidden" data-role="leaderboard-modal">
        <div class="alpine-modal ny-leaderboard-modal" role="dialog" aria-label="Новогодний рейтинг">
          <div class="alpine-modal-header">
            <div>
              <div class="alpine-eyebrow">✦ Зал славы</div>
              <h2 class="alpine-modal-title">Новогодний рейтинг</h2>
            </div>
            <button type="button" class="alpine-icon-btn" data-action="close-leaderboard" aria-label="Закрыть рейтинг" title="Закрыть (Esc)">✕</button>
          </div>

          <div class="ny-filter-row" role="group" aria-label="Фильтр трасс">
            <button type="button" class="ny-filter-pill active" data-lb-filter="all" aria-pressed="true">Все</button>
            ${TRACK_LIST.map((t) => {
              const dot = DIFFICULTY_INFO[t.difficulty].dotColor;
              return `<button type="button" class="ny-filter-pill" data-lb-filter="${t.id}" aria-pressed="false">
              <span class="alpine-diff-dot" style="background:${dot};color:${dot}"></span>${t.name}
            </button>`;
            }).join('\n            ')}
          </div>

          <div class="ny-lb-list" data-role="leaderboard-list"></div>

          <div class="alpine-modal-actions ny-lb-actions">
            <button type="button" class="alpine-btn alpine-btn-secondary ny-btn-danger-ghost" data-action="clear-leaderboard">
              Очистить рейтинг
            </button>
            <button type="button" class="alpine-btn alpine-btn-primary" data-action="close-leaderboard">
              Назад в меню
            </button>
          </div>
        </div>
      </div>

      <dialog class="club-dialog" data-role="club" aria-labelledby="club-title">
        <header><h2 id="club-title">Альпийский клуб</h2>
          <button data-action="close-club" aria-label="Закрыть клуб">✕</button>
        </header>
        <nav role="tablist" aria-label="Разделы клуба">${CLUB_TABS.map(tab =>
          `<button role="tab" id="club-${tab}" data-club-tab="${tab}" aria-controls="club-panel">${CLUB_TITLES[tab]}</button>`
        ).join('')}</nav>
        <div id="club-panel" role="tabpanel" data-role="club-panel" tabindex="0"></div>
      </dialog>

      <!-- Chalet / Yard HUD -->
      <div class="alpine-hidden" data-role="chalet-hud">
        <div class="alpine-hud-top">
          <div class="alpine-location-block">
            <button type="button" class="club-entry" data-action="open-club" aria-haspopup="dialog" title="Альпийский клуб">
              <span data-role="profile"></span>
            </button>
            <div class="alpine-glass-pill">
              <span class="alpine-dot"></span>
              <span class="alpine-location-name" data-role="location-label">Шале Рудольфа</span>
            </div>
            <div class="alpine-controls-hint">
              WASD — ходьба · Мышь — обзор · E — действие · Пробел — взять/бросить снежок · 1/2/3 — погода
            </div>
          </div>

          <div class="alpine-top-right alpine-hud-interactive">
            <div class="alpine-weather-group" role="group" aria-label="Погода">
              <button type="button" class="alpine-weather-btn" data-weather="sun">${uiIcon('sun', 'sm')}<span>Солнце</span></button>
              <button type="button" class="alpine-weather-btn active" data-weather="snow">${uiIcon('snow', 'sm')}<span>Снег</span></button>
              <button type="button" class="alpine-weather-btn" data-weather="blizzard">${uiIcon('blizzard', 'sm')}<span>Метель</span></button>
            </div>
            <button type="button" class="alpine-icon-btn" data-action="next-chalet-track" title="Сменить мелодию" aria-label="Сменить мелодию">${uiIcon('music', 'md')}</button>
            <button type="button" class="alpine-icon-btn" data-action="toggle-mute" title="Выключить звук (M)">${uiIcon('soundOn', 'md')}</button>
            ${FULLSCREEN_BUTTON}
          </div>
        </div>

        <div class="alpine-prompt alpine-hidden" data-role="prompt">
          <span class="alpine-keycap" data-role="prompt-key">E</span>
          <span class="alpine-prompt-label" data-role="prompt-text">Взаимодействовать</span>
        </div>
      </div>

      <!-- Downhill Riding HUD -->
      <div class="alpine-hidden" data-role="ride-hud">
        <canvas class="alpine-speedlines" data-role="speed-lines" aria-hidden="true"></canvas>
        <div class="alpine-hud-top">
          <div class="alpine-ride-stats">
            <div class="alpine-score-card">
              <div class="alpine-metric">
                <span class="alpine-metric-label">${uiIcon('trophy', 'xs')} Счёт</span>
                <span class="alpine-metric-value" data-role="score-val">0</span>
              </div>
              <div class="alpine-metric">
                <span class="alpine-metric-label">${uiIcon('gift', 'xs')} Подарки</span>
                <span class="alpine-metric-value" data-role="gifts-val">0 / 0</span>
              </div>
            </div>
            <div class="club-ride">
              <span data-role="run-stars" aria-label="Звёзды заезда">☆ ☆ ☆</span>
              <span class="alpine-hidden" data-role="magnet"></span>
              <span class="alpine-hidden" data-role="shield" aria-label="Щит">${uiIcon('shield', 'sm')}<span> Щит</span></span>
              <span class="alpine-hidden" data-role="run-modifiers"></span>
            </div>
            <div class="alpine-combo-badge alpine-hidden" data-role="combo-badge">
              <span class="alpine-combo-text" data-role="combo-text">×1.25</span>
              <div class="alpine-combo-bar-track">
                <div class="alpine-combo-bar-fill" data-role="combo-fill"></div>
              </div>
            </div>
            <div class="alpine-duel-pill alpine-hidden" data-role="duel-pill"></div>
            <div class="alpine-campaign-pill alpine-hidden" data-role="campaign-pill"></div>
          </div>

          <div class="alpine-top-right alpine-hud-interactive">
            <div class="alpine-glass-pill alpine-ride-weather">
              <span class="alpine-location-name" data-role="ride-weather">Снег</span>
            </div>
            <button type="button" class="alpine-icon-btn" data-action="toggle-mute" title="Выключить звук (M)">${uiIcon('soundOn', 'md')}</button>
            ${FULLSCREEN_BUTTON}
          </div>
        </div>

        <div class="alpine-progress-wrap">
          <div class="alpine-progress-header">
            <div class="alpine-progress-title-group">
              <span class="alpine-diff-dot" data-role="progress-diff-dot" style="background:#34d399;color:#34d399"></span>
              <span class="alpine-progress-track-name" data-role="progress-track">Sunnegga Glacier</span>
            </div>
            <span class="alpine-progress-rail" aria-hidden="true"></span>
            <span class="alpine-progress-timer" data-role="progress-timer">00:00.0</span>
          </div>
          <div class="alpine-track-map-wrap" data-role="track-map-wrap"></div>
        </div>

        <div class="alpine-hazard-pill alpine-hidden" data-role="hazard-pill"></div>

        <div class="alpine-trick-popup alpine-hidden" data-role="trick-popup"></div>
        <div class="alpine-callout" data-role="callout" role="status"></div>

        <div class="alpine-speedo">
          <div class="alpine-speedo-row">
            <span class="alpine-speedo-num" data-role="speed-num">0</span>
            <span class="alpine-speedo-unit">км/ч</span>
          </div>
          <div class="boost-gauge" data-role="boost" role="meter" aria-label="Северное ускорение" aria-valuemin="0" aria-valuemax="100">
            <b aria-hidden="true">ϟ</b><div class="boost-track"><div class="boost-fill"></div></div>
            <kbd>Shift</kbd><small>АВТО</small>
          </div>
          <div class="alpine-speedo-meta">
            <span data-role="gear-tag">Лыжи</span>
            <span class="alpine-surface-tag packed" data-role="surface-tag">Укатанный снег</span>
          </div>
        </div>

        <div class="alpine-ride-bottom">
          <div class="alpine-alert-banner alpine-hidden" data-role="alert-banner"></div>
          <div class="alpine-ride-hints">
            A/D — карвинг · W — стойка · S — тормоз · Shift — ускорение · Пробел — прыжок · 2× Пробел — сальто · A/D в воздухе — 360° · Пробел в воздухе — грэб · [R] На трассу · [Esc] Пауза
          </div>
        </div>
      </div>

      <!-- First-visit hint -->
      <div class="alpine-hint alpine-hud-interactive alpine-hidden" data-role="hint" role="status">
        <span data-role="hint-text"></span>
        <button type="button" class="alpine-hint-close" data-action="dismiss-hint">Понятно</button>
      </div>

      <!-- Countdown -->
      <div class="alpine-countdown alpine-hidden" data-role="countdown">
        <div class="alpine-countdown-num" data-role="countdown-num">3</div>
      </div>

      <!-- Ski-rack wizard: mode, then gear, then track -->
      <div class="alpine-modal-backdrop alpine-hidden" data-role="gear-modal">
        <div class="alpine-modal gs-modal" data-role="wizard" data-step="mode" role="dialog" aria-modal="true" aria-label="Выбор режима, снаряжения и трассы">
          <div class="gs-header">
            <nav class="gs-stepper" aria-label="Этапы выбора">
              ${WIZARD_STEPS.map(
                (step, i) => `${i > 0 ? '<span class="gs-step-sep" aria-hidden="true">›</span>' : ''}
              <button type="button" class="gs-btn gs-step-pill" data-step-tab="${step.id}">
                <span class="gs-step-num">${i + 1}</span><span class="gs-step-label">${step.label}</span>
              </button>`,
              ).join('')}
            </nav>
            <span class="gs-trophies" data-role="trophy-count">🏆 0 / ${TRACK_LIST.length * 3}</span>
            <button type="button" class="gs-btn gs-round" data-action="close-gear" aria-label="Закрыть выбор" title="Закрыть (Esc)">✕</button>
          </div>

          <section class="gs-pane" data-pane="mode" aria-label="Режим заезда">
            <div class="gs-bar"><h2 class="gs-heading">Выбери режим заезда</h2></div>
            <div class="gs-shell">
              <div class="gs-modes" role="radiogroup" aria-label="Режим заезда">
                ${MODE_ORDER.map((mode) => {
                  const m = MODE_META[mode];
                  return `
                    <div class="gs-card gs-mode" data-mode-card="${mode}" role="radio" aria-checked="false" tabindex="0">
                      <div class="gs-visual">${m.art}<span class="gs-check" aria-hidden="true">✓</span></div>
                      <div class="gs-panel">
                        <h3 class="gs-title">${m.title}</h3>
                        <p class="gs-text">${m.text}</p>
                        <div class="gs-chips">${m.chips.map((chip) => `<span class="gs-chip">${chip}</span>`).join('')}</div>
                      </div>
                    </div>`;
                }).join('')}
              </div>
            </div>
            ${kidsToggle}
          </section>

          <section class="gs-pane alpine-hidden" data-pane="gear" aria-label="Снаряжение">
            <div class="gs-bar">
              <h2 class="gs-heading">Выбери снаряжение для&nbsp;спуска</h2>
              <span class="gs-counter" data-role="gear-counter">1 / ${GEAR_ORDER.length}</span>
            </div>
            <div class="gs-shell">
              <button type="button" class="gs-btn gs-round gs-arrow prev" data-action="gear-prev" aria-label="Предыдущее снаряжение">‹</button>
              <div class="gs-slider gs-gear-slider" data-role="gear-slider">
                ${GEAR_ORDER.map((g) => {
                  const m = GEAR_META[g];
                  const traits: Array<[string, number]> = [
                    ['Скорость', m.starsSpeed],
                    ['Поворот', m.starsTurn],
                    ['Трюки', m.starsTricks],
                  ];
                  return `
                    <div class="gs-card gs-slide" data-gear-slide="${g}" role="button" tabindex="0">
                      <div class="gs-visual gs-gear-visual">
                        <div class="gs-gear-stage-slot" data-gear-stage-slot="${g}">
                          <img class="gs-gear-thumb" data-gear-thumb="${g}" alt="" draggable="false">
                        </div>
                        <span class="gs-stage-hint">↻ Крути 3D</span>
                      </div>
                      <div class="gs-panel">
                        <h3 class="gs-title">${m.title}</h3>
                        <p class="gs-text gs-lead">${m.tagline}</p>
                        <p class="gs-text gs-more">${m.desc}</p>
                        <div class="gs-traits">
                          ${traits
                            .map(
                              ([label, stars]) => `
                          <div class="gs-trait">
                            <span>${label}</span>
                            <span class="gs-stars" role="img" aria-label="${stars} из 5">${renderStars(stars, 5)}</span>
                          </div>`,
                            )
                            .join('')}
                        </div>
                        <div class="gs-chips">${m.tricks.map((trick) => `<span class="gs-chip">${trick}</span>`).join('')}</div>
                      </div>
                    </div>`;
                }).join('')}
              </div>
              <button type="button" class="gs-btn gs-round gs-arrow next" data-action="gear-next" aria-label="Следующее снаряжение">›</button>
            </div>
            <div class="gs-dots" data-role="gear-dots" role="group" aria-label="Навигация по снаряжению">
              ${GEAR_ORDER.map(
                (g, idx) =>
                  `<button type="button" class="gs-dot" data-dot-gear="${g}" aria-label="${GEAR_META[g].title} (${idx + 1}/${GEAR_ORDER.length})"></button>`,
              ).join('')}
            </div>
          </section>

          <section class="gs-pane alpine-hidden" data-pane="tracks" aria-label="Трассы">
            <div class="gs-bar">
              <div class="gs-filters" role="group" aria-label="Сложность трасс">
                <button type="button" class="gs-btn gs-diff-tab active" data-diff-filter="all" aria-pressed="true">Все (${TRACK_LIST.length})</button>
                ${(['Green', 'Blue', 'Red', 'Black'] as const)
                  .map((d) => {
                    const { dotColor, filterLabel } = DIFFICULTY_INFO[d];
                    return `<button type="button" class="gs-btn gs-diff-tab" data-diff-filter="${d}" aria-pressed="false"><span class="alpine-diff-dot" style="background:${dotColor};color:${dotColor}"></span>${filterLabel}</button>`;
                  })
                  .join('')}
              </div>
              <span class="gs-counter" data-role="total-stars">★ 0 / ${TRACK_LIST.length * 3}</span>
              <span class="gs-counter" data-role="slide-counter">1 / ${TRACK_LIST.length}</span>
            </div>
            <div class="gs-shell">
              <button type="button" class="gs-btn gs-round gs-arrow prev" data-action="track-prev" aria-label="Предыдущая трасса">‹</button>
              <div class="gs-slider gs-track-slider" data-role="track-grid"></div>
              <button type="button" class="gs-btn gs-round gs-arrow next" data-action="track-next" aria-label="Следующая трасса">›</button>
            </div>
            <label class="club-ghost alpine-hidden" data-role="ghost-picker">Призрак
              <select data-role="ghost-select" aria-label="Призрак"></select>
            </label>
            <div class="gs-dots" data-role="slider-dots" role="group" aria-label="Навигация по трассам"></div>
          </section>

          <div class="gs-footer">
            <button type="button" class="gs-btn" data-action="wizard-back">Назад во двор</button>
            <div class="gs-summary" data-role="selection-summary" aria-live="polite"></div>
            <button type="button" class="gs-btn gs-next" data-action="wizard-next">Выбрать снаряжение →</button>
          </div>
        </div>
      </div>

      <!-- iPhone: a page in Safari cannot go fullscreen, but an icon on the home screen can -->
      <div class="alpine-modal-backdrop alpine-hidden" data-role="ios-fs-modal">
        <div class="alpine-modal gs-modal gs-guide" role="dialog" aria-modal="true" aria-label="Как открыть игру на весь экран">
          <div class="gs-header">
            <h2 class="gs-heading">Игра на&nbsp;весь экран</h2>
            <button type="button" class="gs-btn gs-round" data-action="close-ios-guide" aria-label="Закрыть">✕</button>
          </div>
          <ol class="gs-guide-steps" role="list">
            <li>
              <span>Нажми «Поделиться» внизу Safari</span>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3M8 6.5 12 3l4 3.5M7 10H5v11h14V10h-2"/></svg>
            </li>
            <li>
              <span>Выбери «На&nbsp;экран „Домой“» → «Добавить»</span>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M12 8v8M8 12h8"/></svg>
            </li>
            <li>
              <span>Запусти иконку «Альпы Рудольфа» — игра откроется на&nbsp;весь экран без&nbsp;панелей браузера</span>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 19 9 7l4.5 7 2.5-4 6 9H2ZM7 10.5l2 1.5 2-1.5"/></svg>
            </li>
          </ol>
          <p class="gs-guide-tip">Играешь прямо в&nbsp;Safari? Поверни телефон горизонтально: панели займут меньше места.</p>
          <div class="gs-footer">
            <button type="button" class="gs-btn gs-next" data-action="close-ios-guide">Понятно</button>
          </div>
        </div>
      </div>

      <!-- Joyful Snow-Capped Pause Modal -->
      <div class="alpine-modal-backdrop alpine-hidden" data-role="pause-modal">
        <div class="alpine-modal alpine-modal-sm toy-pause-card" role="dialog" aria-label="Пауза">
          <div class="toy-ribbon toy-pause-ribbon"><span>ПАУЗА</span></div>
          <button type="button" class="alpine-icon-btn toy-pause-close" data-action="resume-run" aria-label="Продолжить спуск" title="Продолжить спуск (Esc)">${uiIcon('close', 'sm')}</button>
          <div class="toy-pause-meta" data-role="pause-meta">Спуск приостановлен</div>
          <div class="toy-pause-actions">
            <button type="button" class="toy-btn toy-btn-green toy-pause-resume" data-action="resume-run">${uiIcon('play', 'md')} Продолжить</button>
            <div class="toy-pause-grid">
              <button type="button" class="toy-btn toy-btn-blue" data-action="retry-run">${uiIcon('retry', 'md')} Ещё раз</button>
              <button type="button" class="toy-btn toy-btn-blue" data-action="open-gear-select">${uiIcon('ski', 'md')} Трассы</button>
              <button type="button" class="toy-btn toy-btn-gold" data-action="return-chalet">${uiIcon('chalet', 'md')} В шале</button>
              <button type="button" class="toy-btn toy-btn-gold" data-action="open-main-menu">${uiIcon('menu', 'md')} Меню</button>
            </div>
          </div>
          <div class="toy-pause-utility">
            <button type="button" class="toy-toggle-chip" data-quick-toggle="musicVolume" aria-pressed="true">
              <span>${uiIcon('music', 'sm')} Музыка</span><span class="toy-switch"></span>
            </button>
            <button type="button" class="toy-toggle-chip" data-quick-toggle="sfxVolume" aria-pressed="true">
              <span>${uiIcon('soundOn', 'sm')} Звуки</span><span class="toy-switch"></span>
            </button>
            <button type="button" class="toy-toggle-chip" data-haptics aria-pressed="true">
              <span>${uiIcon('haptics', 'sm')} Виброотклик</span><span class="toy-switch"></span>
            </button>
          </div>
          <details class="toy-pause-settings">
            <summary class="toy-pause-settings-btn">${uiIcon('gear', 'sm')} Настройки графики и шале</summary>
            ${renderSettingsPanel()}
          </details>
        </div>
      </div>

      <button class="delivery-skip alpine-hidden" data-role="finish-skip">Пропустить ››</button>
      <div class="alpine-modal-backdrop toy-finish-backdrop alpine-hidden" data-role="finish-modal">
        <div class="toy-finish-track-pill" data-role="finish-subtitle"></div>
        <section class="delivery-card toy-finish-plaque" data-role="finish-plaque" role="dialog" aria-modal="true" aria-label="Итоги спуска">
          <div class="toy-finish-stars" data-role="finish-stars" aria-label="Заработанные звёзды"></div>
          <div class="toy-ribbon toy-finish-ribbon" data-role="finish-ribbon"><b data-role="finish-title">ФИНИШ!</b></div>
          <span class="toy-record-sticker alpine-hidden" data-role="finish-record">★ Новый рекорд!</span>
          <div class="toy-finish-score-block">
            <output class="toy-finish-score" data-role="finish-score">0</output>
            <div class="toy-finish-star-hint" data-role="finish-star-hint"></div>
            <span class="alpine-hidden" data-role="finish-medal"></span>
          </div>
          <div class="camp-finish-checks alpine-hidden" data-role="finish-campaign"></div>
          <div class="toy-finish-stats" data-role="finish-stats"></div>
          <div class="toy-duel-compare alpine-hidden" data-role="finish-duel-compare"></div>
          <div class="club-rewards alpine-hidden" data-role="finish-rewards" aria-label="Награды" tabindex="0"></div>
          <details class="toy-route-peek" data-role="finish-route-details">
            <summary>${uiIcon('map', 'sm')} Показать маршрут спуска</summary>
            <div class="delivery-map">
              <div data-role="finish-route"></div>
              <div class="delivery-key"><span>● Подарки</span><span>★ Трюки</span><span>✕ Падения</span><span>ϟ Пик</span></div>
            </div>
          </details>
          <footer class="toy-finish-actions">
            <div class="near-medal alpine-hidden" data-role="near-medal"></div>
            <button type="button" class="toy-btn toy-btn-green toy-finish-retry" data-action="retry-run">${uiIcon('retry', 'md')} Ещё раз${keyHint('R')}</button>
            <div class="toy-finish-sub-actions">
              <button type="button" class="toy-btn toy-btn-blue toy-finish-next" data-action="next-track">Дальше ${uiIcon('play', 'sm')}</button>
              <button type="button" class="toy-btn toy-btn-round" data-action="return-chalet" aria-label="В шале" title="В шале">${uiIcon('chalet', 'md')}</button>
              <button type="button" class="toy-btn toy-btn-round" data-action="open-gear-select" aria-label="Выбор трассы и снаряжения" title="Снаряжение и трассы">${uiIcon('ski', 'md')}</button>
            </div>
          </footer>
        </section>
      </div>

      <!-- Toast -->
      <div class="alpine-toast" data-role="toast"></div>
    `;

    // Bind refs
    this.welcomeEl = this.q('[data-role="welcome"]');
    this.menuBgImgEl = this.q('[data-role="menu-bg-img"]');
    this.menuCanvasEl = this.q<HTMLCanvasElement>('[data-role="menu-canvas"]');
    this.continueBtnEl = this.q<HTMLButtonElement>('[data-action="continue-game"]');
    this.continueMetaEl = this.q('[data-role="continue-meta"]');
    this.newGameBtnEl = this.q<HTMLButtonElement>('[data-action="new-game"]');
    this.soundOnBtnEl = this.q<HTMLButtonElement>('[data-sound="on"]');
    this.soundOffBtnEl = this.q<HTMLButtonElement>('[data-sound="off"]');
    this.leaderboardModalEl = this.q('[data-role="leaderboard-modal"]');
    this.leaderboardListEl = this.q('[data-role="leaderboard-list"]');
    this.leaderboardFilterBtns = Array.from(
      this.root.querySelectorAll<HTMLButtonElement>('[data-lb-filter]'),
    );
    this.clearLeaderboardBtnEl = this.q<HTMLButtonElement>('[data-action="clear-leaderboard"]');
    this.chaletHudEl = this.q('[data-role="chalet-hud"]');
    this.locationLabelEl = this.q('[data-role="location-label"]');
    this.promptEl = this.q('[data-role="prompt"]');
    this.promptKeyEl = this.q('[data-role="prompt-key"]');
    this.promptTextEl = this.q('[data-role="prompt-text"]');

    this.rideHudEl = this.q('[data-role="ride-hud"]');
    this.scoreValEl = this.q('[data-role="score-val"]');
    this.giftsValEl = this.q('[data-role="gifts-val"]');
    this.comboBadgeEl = this.q('[data-role="combo-badge"]');
    this.comboTextEl = this.q('[data-role="combo-text"]');
    this.comboFillEl = this.q('[data-role="combo-fill"]');
    this.duelPillEl = this.q('[data-role="duel-pill"]');
    this.campaignPillEl = this.q('[data-role="campaign-pill"]');
    this.finishCampaignEl = this.q('[data-role="finish-campaign"]');
    this.progressDiffDotEl = this.q('[data-role="progress-diff-dot"]');
    this.progressTrackEl = this.q('[data-role="progress-track"]');
    this.progressRailEl = this.q('.alpine-progress-rail');
    this.progressTimerEl = this.q('[data-role="progress-timer"]');
    this.trackMapWrapEl = this.q('[data-role="track-map-wrap"]');
    this.trackMiniMap = new TrackMiniMap();
    this.trackMapWrapEl.appendChild(this.trackMiniMap.svg);
    const defaultDef = this.trackDefMap.get(this.selectedTrackId) ?? TRACK_LIST[0];
    if (defaultDef) this.trackMiniMap.setTrack(defaultDef);
    this.rideWeatherPillEl = this.q('[data-role="ride-weather"]');
    this.speedNumEl = this.q('[data-role="speed-num"]');
    this.gearTagEl = this.q('[data-role="gear-tag"]');
    this.surfaceTagEl = this.q('[data-role="surface-tag"]');
    this.alertBannerEl = this.q('[data-role="alert-banner"]');
    this.hazardPillEl = this.q('[data-role="hazard-pill"]');
    this.boostEl = this.q('[data-role="boost"]');
    this.boostFillEl = this.q('.boost-fill');
    this.trickPopupEl = this.q('[data-role="trick-popup"]');
    this.calloutEl = this.q('[data-role="callout"]');
    this.speedLinesEl = this.q<HTMLCanvasElement>('[data-role="speed-lines"]');
    paintSpeedLines(this.speedLinesEl);

    this.hintEl = this.q('[data-role="hint"]');
    this.hintTextEl = this.q('[data-role="hint-text"]');
    this.q('[data-action="dismiss-hint"]').addEventListener('click', () => this.closeHint());

    this.countdownEl = this.q('[data-role="countdown"]');
    this.countdownNumEl = this.q('[data-role="countdown-num"]');

    this.gearModalEl = this.q('[data-role="gear-modal"]');
    this.wizardEl = this.q('[data-role="wizard"]');
    this.wizardPaneEls = Array.from(this.wizardEl.querySelectorAll<HTMLElement>('[data-pane]'));
    this.stepTabEls = Array.from(this.wizardEl.querySelectorAll<HTMLButtonElement>('[data-step-tab]'));
    this.modeCardEls = Array.from(this.wizardEl.querySelectorAll<HTMLElement>('[data-mode-card]'));
    this.gearSliderEl = this.q('[data-role="gear-slider"]');
    this.gearDotsEl = this.q('[data-role="gear-dots"]');
    this.gearCounterEl = this.q('[data-role="gear-counter"]');
    this.wizardBackBtnEl = this.q<HTMLButtonElement>('[data-action="wizard-back"]');
    this.wizardNextBtnEl = this.q<HTMLButtonElement>('[data-action="wizard-next"]');
    this.iosGuideEl = this.q('[data-role="ios-fs-modal"]');
    this.selectionSummaryEl = this.q('[data-role="selection-summary"]');
    this.trophyCountEl = this.q('[data-role="trophy-count"]');
    this.finishMedalEl = this.q('[data-role="finish-medal"]');
    this.trackFiltersEl = this.q('[data-pane="tracks"] .gs-filters');
    this.trackDiffFilterBtns = Array.from(
      this.root.querySelectorAll<HTMLButtonElement>('[data-diff-filter]'),
    );
    this.trackGridEl = this.q('[data-role="track-grid"]');
    this.sliderDotsEl = this.q('[data-role="slider-dots"]');
    this.slideCounterEl = this.q('[data-role="slide-counter"]');

    // One live 3D showcase for all gear cards: it sits on the selected one, the others show stills of the same scene
    this.gearStageEl = document.createElement('div');
    this.mountGearStageIntoSelected();
    try {
      this.gearPreview3D = new GearPreview3D(this.gearStageEl);
      this.gearStageEl.className = 'gs-stage';
    } catch {
      // No second WebGL context on this device: the cards fall back to drawings
      this.gearPreview3D = null;
      for (const g of GEAR_ORDER) {
        const art = GEAR_ART_SVG[g].replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
        this.setGearStill(g, `data:image/svg+xml,${encodeURIComponent(art)}`);
      }
    }

    this.finishModalEl = this.q('[data-role="finish-modal"]');
    this.finishPlaqueEl = this.q('[data-role="finish-plaque"]');
    this.finishRibbonEl = this.q('[data-role="finish-ribbon"]');
    this.finishRecordBadgeEl = this.q('[data-role="finish-record"]');
    this.finishTitleEl = this.q('[data-role="finish-title"]');
    this.finishSubtitleEl = this.q('[data-role="finish-subtitle"]');
    this.finishStatsEl = this.q('[data-role="finish-stats"]');
    this.finishDuelCompareEl = this.q('[data-role="finish-duel-compare"]');
    this.finishRetryBtnEl = this.q<HTMLButtonElement>('.toy-finish-retry');
    this.finishStarsEl = this.q('[data-role="finish-stars"]');
    this.finishScoreEl = this.q('[data-role="finish-score"]');
    this.finishStarHintEl = this.q('[data-role="finish-star-hint"]');
    this.finishRouteDetailsEl = this.q<HTMLDetailsElement>('[data-role="finish-route-details"]');

    this.pauseModalEl = this.q('[data-role="pause-modal"]');
    this.pauseMetaEl = this.q('[data-role="pause-meta"]');
    this.toastEl = this.q('[data-role="toast"]');

    this.weatherButtons = Array.from(this.root.querySelectorAll<HTMLButtonElement>('[data-weather]'));
    this.muteButtons = Array.from(this.root.querySelectorAll<HTMLButtonElement>('[data-action="toggle-mute"]'));

    // Initialize animated 2.5D fairytale backdrop
    try {
      this.menuBackdrop = new MenuBackdrop(this.menuCanvasEl, this.menuBgImgEl);
      this.menuBackdrop.start();
    } catch {
      this.menuBackdrop = null;
    }

    // Event bindings — Launch Menu
    this.continueBtnEl.addEventListener('click', (ev) => {
      if (!this.savedSession) return;
      this.menuBackdrop?.triggerSparkleBurst(ev.clientX, ev.clientY);
      this.hideMainMenu();
      if (this.callbacks.onContinueGame) {
        this.callbacks.onContinueGame();
      } else {
        this.callbacks.onEnterChalet();
      }
    });

    this.newGameBtnEl.addEventListener('click', (ev) => {
      this.menuBackdrop?.triggerSparkleBurst(ev.clientX, ev.clientY);
      this.hideMainMenu();
      if (this.callbacks.onNewGame) {
        this.callbacks.onNewGame();
      } else {
        this.callbacks.onEnterChalet();
      }
    });

    this.q('[data-action="open-leaderboard"]').addEventListener('click', (ev) => {
      this.menuBackdrop?.triggerSparkleBurst((ev as MouseEvent).clientX, (ev as MouseEvent).clientY);
      this.openLeaderboardModal();
    });

    this.root.querySelectorAll('[data-action="close-leaderboard"]').forEach((el) => {
      el.addEventListener('click', () => this.closeLeaderboardModal());
    });

    const quitBtn = this.root.querySelector<HTMLButtonElement>('[data-action="quit-app"]');
    const tauri = (window as unknown as {
      __TAURI_INTERNALS__?: { invoke?: (cmd: string) => Promise<unknown> };
    }).__TAURI_INTERNALS__;
    if (quitBtn && tauri?.invoke) {
      quitBtn.classList.remove('alpine-hidden');
      quitBtn.addEventListener('click', () => {
        void tauri.invoke?.('quit_app');
      });
    }

    this.leaderboardModalEl.addEventListener('click', (ev) => {
      if (ev.target === this.leaderboardModalEl) {
        this.closeLeaderboardModal();
      }
    });

    this.leaderboardFilterBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const filter = (btn.dataset.lbFilter as TrackId | 'all') || 'all';
        this.leaderboardFilter = filter;
        this.leaderboardFilterBtns.forEach((b) => {
          b.classList.toggle('active', b === btn);
          b.setAttribute('aria-pressed', String(b === btn));
        });
        btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        this.renderLeaderboard();
      });
    });

    this.clearLeaderboardBtnEl.addEventListener('click', () => {
      if (!this.clearConfirmPending) {
        this.clearConfirmPending = true;
        this.clearLeaderboardBtnEl.textContent = 'Точно очистить? Нажми ещё раз';
        this.clearLeaderboardBtnEl.classList.add('confirming');
        if (this.clearConfirmTimeout !== null) {
          window.clearTimeout(this.clearConfirmTimeout);
        }
        this.clearConfirmTimeout = window.setTimeout(() => {
          this.resetClearConfirm();
        }, 3200);
        return;
      }
      this.resetClearConfirm();
      this.recordProvider?.clearLeaderboard?.();
      this.callbacks.onClearLeaderboard?.();
      this.renderLeaderboard();
      this.renderTrackCards();
      this.showToast('Рейтинг очищен');
    });

    this.soundOnBtnEl.addEventListener('click', () => {
      this.setMuted(false);
      if (this.callbacks.onSetSoundEnabled) {
        this.callbacks.onSetSoundEnabled(true);
      } else if (this.muted) {
        this.callbacks.onToggleMute();
      }
    });

    this.soundOffBtnEl.addEventListener('click', () => {
      this.setMuted(true);
      if (this.callbacks.onSetSoundEnabled) {
        this.callbacks.onSetSoundEnabled(false);
      } else if (!this.muted) {
        this.callbacks.onToggleMute();
      }
    });

    this.root.querySelectorAll('[data-action="open-main-menu"]').forEach((el) => {
      el.addEventListener('click', () => {
        this.setPaused(false);
        this.openMainMenu();
        this.callbacks.onOpenMainMenu?.();
      });
    });

    window.addEventListener('keydown', this.handleMenuKeydown, true);
    this.syncMenuSaveState();

    this.weatherButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const kind = btn.dataset.weather as WeatherKind;
        this.setWeather(kind);
        this.callbacks.onSelectWeather(kind);
      });
    });

    this.muteButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.callbacks.onToggleMute();
      });
    });

    // Asked once: canGoFullscreen() turns false while the page itself is fullscreen.
    const fullscreen = canGoFullscreen();
    if (fullscreen || isIOSBrowserNotStandalone()) {
      this.root.querySelectorAll('[data-action="toggle-fullscreen"]').forEach((btn) => {
        btn.classList.remove('alpine-hidden');
        btn.addEventListener('click', () => (fullscreen ? toggleFullscreen() : this.openIosGuide()));
      });
      document.addEventListener('fullscreenchange', this.syncFullscreenButtons);
    }
    this.iosGuideEl.querySelectorAll('[data-action="close-ios-guide"]').forEach((el) => {
      el.addEventListener('click', () => this.closeIosGuide());
    });
    this.iosGuideEl.addEventListener('click', (ev) => {
      if (ev.target === this.iosGuideEl) this.closeIosGuide();
    });

    this.wizardEl.addEventListener('pointerdown', () => {
      this.wizardInput = 'pointer';
    });
    this.stepTabEls.forEach((tab) => {
      tab.addEventListener('click', () => this.setGearStep(tab.dataset.stepTab as WizardStep));
    });
    this.wizardBackBtnEl.addEventListener('click', () => this.wizardBack());
    this.wizardNextBtnEl.addEventListener('click', (ev) => {
      // The second half of a double click must not skip a step.
      if (ev.detail < 2) this.wizardNext();
    });
    this.modeCardEls.forEach((card) => {
      card.addEventListener('click', () => {
        const mode = card.dataset.modeCard as RunMode;
        if (mode === this.selectedRunMode) {
          this.setGearStep('gear');
        } else {
          this.setRunMode(mode);
          this.callbacks.onUiTick?.();
        }
      });
    });

    this.q('[data-action="gear-prev"]').addEventListener('click', () => this.stepGearSlide(-1));
    this.q('[data-action="gear-next"]').addEventListener('click', () => this.stepGearSlide(1));
    this.gearSliderEl.querySelectorAll<HTMLElement>('[data-gear-slide]').forEach((slide) => {
      slide.addEventListener('click', (ev) => {
        const g = slide.dataset.gearSlide as GearType;
        // Skips the end of a 3D drag, and a double click that began on a mode card.
        if (g !== this.selectedGear && ev.detail < 2) this.selectGear(g);
      });
    });
    this.gearDotsEl.querySelectorAll<HTMLButtonElement>('[data-dot-gear]').forEach((dot) => {
      dot.addEventListener('click', () => {
        const g = dot.dataset.dotGear as GearType;
        this.selectGear(g);
      });
    });
    this.gearSliderEl.addEventListener('scroll', () => {
      if (this.gearScrollTimer !== null) window.clearTimeout(this.gearScrollTimer);
      this.gearScrollTimer = window.setTimeout(() => {
        this.gearScrollTimer = null;
        this.syncSelectedGearFromScroll();
      }, 95);
    }, { passive: true });

    this.trackDiffFilterBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const diff = (btn.dataset.diffFilter as TrackDifficulty | 'all') || 'all';
        this.trackDiffFilter = diff;
        this.trackDiffFilterBtns.forEach((b) => {
          b.classList.toggle('active', b === btn);
          b.setAttribute('aria-pressed', String(b === btn));
        });
        this.renderTrackCards();
      });
    });

    this.q('[data-action="track-prev"]').addEventListener('click', () => this.stepTrackSlide(-1));
    this.q('[data-action="track-next"]').addEventListener('click', () => this.stepTrackSlide(1));
    this.trackGridEl.addEventListener('scroll', () => {
      if (this.sliderScrollTimer !== null) window.clearTimeout(this.sliderScrollTimer);
      this.sliderScrollTimer = window.setTimeout(() => {
        this.sliderScrollTimer = null;
        this.syncSelectedFromSliderScroll();
      }, 95);
    }, { passive: true });
    // Covers are drawn for the exact stage they fill, so a rotated phone needs new ones.
    this.coverResizeObserver = new ResizeObserver(() => {
      if (this.trackGridSize() === this.coveredSize) return;
      window.clearTimeout(this.coverTimer);
      this.coverTimer = window.setTimeout(() => this.hydrateVisibleTrackCovers(), 160);
    });
    this.coverResizeObserver.observe(this.trackGridEl);

    this.q('[data-action="close-gear"]').addEventListener('click', () => this.closeGearSelect());

    this.q('[data-role="finish-skip"]').addEventListener('click', () => this.callbacks.onSkipFinish());
    this.q('[data-action="next-track"]').addEventListener('click', () => this.callbacks.onNextTrack());
    this.root.querySelectorAll('[data-action="retry-run"]').forEach((el) => {
      el.addEventListener('click', () => {
        this.setPaused(false);
        this.callbacks.onRetryRun();
      });
    });

    this.root.querySelectorAll('[data-action="return-chalet"]').forEach((el) => {
      el.addEventListener('click', () => {
        this.setPaused(false);
        this.callbacks.onReturnToChalet();
      });
    });

    this.root.querySelectorAll('[data-action="open-gear-select"]').forEach((el) => {
      el.addEventListener('click', () => {
        if (this.paused) {
          // Keep the game paused until a new start is confirmed.
          this.pausedGearOrigin = this.currentMode;
          this.setPaused(false);
          this.setMode('GEAR_SELECT');
        } else if (this.callbacks.onOpenGearSelect) {
          this.callbacks.onOpenGearSelect();
        } else {
          this.setMode('GEAR_SELECT');
        }
      });
    });

    this.root.querySelectorAll('[data-action="resume-run"]').forEach((el) => {
      el.addEventListener('click', () => {
        this.setPaused(false);
        this.callbacks.onResumeRun?.();
      });
    });

    this.bindClub();
    this.bindSettingsPanels();
    this.q('[data-action="next-chalet-track"]').addEventListener('click', () => {
      const ids = Object.keys(CHALET_TRACKS) as GameSettings['chaletTrack'][];
      const next = ids[(ids.indexOf(this.settings.chaletTrack) + 1) % ids.length];
      this.changeSettings({ chaletTrack: next }, true);
      this.showToast(`♪ ${CHALET_TRACKS[next].title}`);
    });
    this.renderTrackCards();
    this.setRunMode(this.selectedRunMode);
    this.setWeather(this.currentWeather);
  }

  private readonly syncFullscreenButtons = (): void => {
    const on = document.fullscreenElement !== null;
    this.root.querySelectorAll('[data-action="toggle-fullscreen"]').forEach((btn) => {
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-label', on ? 'Выйти из полноэкранного режима' : 'На весь экран');
    });
  };

  private bindSettingsPanels(): void {
    this.root.querySelectorAll('[data-kids-assist]').forEach(btn => {
      btn.addEventListener('click', () => this.callbacks.onSetKidsAssist?.(!this.isKidsAssist()));
    });
    const all = <T extends HTMLElement>(selector: string) =>
      Array.from(this.root.querySelectorAll<T>(selector));

    all<HTMLButtonElement>('[data-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.changeSettings({ quality: btn.dataset.quality as GameSettings['quality'] }, true);
      });
    });
    all<HTMLButtonElement>('[data-chalet-track]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.changeSettings({ chaletTrack: btn.dataset.chaletTrack as GameSettings['chaletTrack'] }, true);
      });
    });
    all<HTMLInputElement>('[data-volume]').forEach((input) => {
      const key = input.dataset.volume as 'musicVolume' | 'sfxVolume';
      const apply = (persist: boolean) =>
        this.changeSettings({ [key]: Number(input.value) / 100 }, persist);
      input.addEventListener('input', () => apply(false));
      input.addEventListener('change', () => apply(true));
    });
    all<HTMLButtonElement>('[data-quick-toggle]').forEach((btn) => {
      const key = btn.dataset.quickToggle as 'musicVolume' | 'sfxVolume';
      btn.addEventListener('click', () => {
        const next = this.settings[key] > 0 ? 0 : 1;
        this.changeSettings({ [key]: next }, true);
        this.callbacks.onUiClick?.();
      });
    });
    all<HTMLButtonElement>('[data-haptics]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setHapticsEnabled(!isHapticsEnabled());
        if (isHapticsEnabled()) triggerHaptic('tap');
        this.callbacks.onUiClick?.();
        this.syncSettingsPanels();
      });
    });
    this.syncSettingsPanels();
  }

  /**
   * One tap for every UI button. It runs before the button's own handler, so a stronger pattern fired there wins.
   * Riding controls have their own patterns, and the haptics switch answers only when it turns on.
   */
  private readonly handleHapticClick = (event: MouseEvent): void => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest('button, summary');
    if (button && !button.matches('.alpine-touch-btn, [data-haptics]')) triggerHaptic('tap');
  };

  private changeSettings(patch: Partial<GameSettings>, persist: boolean): void {
    this.setSettings({ ...this.settings, ...patch });
    this.callbacks.onSettingsChange?.(patch, persist);
  }

  private syncSettingsPanels(): void {
    const s = this.settings;
    const press = (attr: 'quality' | 'chalet-track', active: string) => {
      this.root.querySelectorAll<HTMLElement>(`[data-${attr}]`).forEach((btn) => {
        const on = btn.getAttribute(`data-${attr}`) === active;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', String(on));
      });
    };
    press('quality', s.quality);
    press('chalet-track', s.chaletTrack);
    for (const key of ['musicVolume', 'sfxVolume'] as const) {
      const percent = Math.round(s[key] * 100);
      this.root.querySelectorAll<HTMLInputElement>(`[data-volume="${key}"]`).forEach((input) => {
        input.value = String(percent);
      });
      this.root.querySelectorAll(`[data-volume-value="${key}"]`).forEach((out) => {
        out.textContent = `${percent}%`;
      });
      this.root.querySelectorAll<HTMLButtonElement>(`[data-quick-toggle="${key}"]`).forEach((btn) => {
        const on = percent > 0;
        btn.classList.toggle('is-on', on);
        btn.setAttribute('aria-pressed', String(on));
      });
    }
    const haptics = isHapticsEnabled();
    this.root.querySelectorAll<HTMLButtonElement>('[data-haptics]').forEach((btn) => {
      // The pause chip and the settings row name their "on" state differently.
      btn.classList.toggle(btn.classList.contains('toy-toggle-chip') ? 'is-on' : 'active', haptics);
      btn.setAttribute('aria-pressed', String(haptics));
    });
  }

  /** A focused slider swallows game keys, so drop focus when its panel closes. */
  private blurSettingsSlider(): void {
    const el = document.activeElement;
    if (el instanceof HTMLInputElement && this.root.contains(el)) el.blur();
  }

  private closeGearSelect(): void {
    if (this.pausedGearOrigin) {
      this.setMode(this.pausedGearOrigin);
      this.setPaused(true);
    } else {
      this.callbacks.onCloseGearSelect();
    }
  }

  private runLoading = false;

  public setRunMode(mode: RunMode): void {
    this.selectedRunMode = mode;
    this.modeCardEls.forEach((card) => {
      const on = card.dataset.modeCard === mode;
      card.classList.toggle('selected', on);
      card.setAttribute('aria-checked', String(on));
    });
    if (mode === 'campaign') {
      const frontier = getFrontierStageIndex(this.campaignProgress);
      const stage = CAMPAIGN_STAGES[frontier];
      if (stage) this.selectedTrackId = stage.trackId;
    }
    this.syncStepper();
    this.syncWizardFooter();
    this.updateSelectionSummary();
  }

  public setRunLoading(loading: boolean): void {
    this.runLoading = loading;
    this.root.querySelectorAll<HTMLButtonElement>('[data-action="open-club"]').forEach(button => {
      button.disabled = loading;
    });
    this.syncWizardFooter();
  }

  private wizardNext(): void {
    if (this.runLoading) return;
    if (this.gearStep === 'mode') this.setGearStep('gear');
    else if (this.gearStep === 'gear') this.setGearStep('tracks');
    else this.callbacks.onStartRun(this.selectedTrackId, this.selectedGear, this.selectedRunMode);
  }

  private wizardBack(): void {
    if (this.gearStep === 'mode') this.closeGearSelect();
    else this.setGearStep(this.gearStep === 'tracks' ? 'gear' : 'mode');
  }

  private handleWizardKey(ev: KeyboardEvent): void {
    // Leave Alt+Enter, Cmd+A and the like to the game and the browser.
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
    if (this.wizardInput === 'pointer') this.wizardInput = 'keys';
    const left = ev.key === 'ArrowLeft' || ev.code === 'KeyA';
    if (ev.key === 'Tab') {
      this.wizardInput = 'tab';
    } else if (ev.key === 'Escape') {
      if (this.pausedGearOrigin) {
        // Consume Escape before the game input handler resumes the run.
        ev.preventDefault();
        ev.stopImmediatePropagation();
        this.closeGearSelect();
      }
    } else if (left || ev.key === 'ArrowRight' || ev.code === 'KeyD') {
      ev.preventDefault();
      if (this.gearStep === 'gear') this.stepGearSlide(left ? -1 : 1);
      else if (this.gearStep === 'tracks') this.stepTrackSlide(left ? -1 : 1);
      else if (!ev.repeat) {
        const curIdx = MODE_ORDER.indexOf(this.selectedRunMode);
        const nextIdx = (curIdx + (left ? -1 : 1) + MODE_ORDER.length) % MODE_ORDER.length;
        this.setRunMode(MODE_ORDER[nextIdx]!);
        this.callbacks.onUiTick?.();
      }
    } else if (ev.key === 'Backspace') {
      ev.preventDefault();
      if (!ev.repeat && this.gearStep !== 'mode') this.wizardBack();
    } else if (ev.key === 'Enter' || ev.code === 'Space') {
      // Repeats are swallowed as well, or a held key would press the focused button through every step.
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (ev.repeat) return;
      const focused = document.activeElement;
      if (
        this.wizardInput === 'tab' &&
        focused instanceof HTMLElement &&
        this.wizardEl.contains(focused) &&
        !focused.classList.contains('selected')
      ) {
        focused.click();
      } else {
        this.wizardNext();
      }
    }
  }

  private openIosGuide(): void {
    this.callbacks.onUiClick?.();
    // The run must not go on behind the instructions.
    this.callbacks.onPauseRun?.();
    this.iosGuideOpen = true;
    this.iosGuideEl.classList.remove('alpine-hidden');
    this.iosGuideEl.querySelector<HTMLButtonElement>('.gs-next')?.focus();
  }

  private closeIosGuide(): void {
    this.iosGuideOpen = false;
    this.iosGuideEl.classList.add('alpine-hidden');
  }

  private readonly handleMenuKeydown = (ev: KeyboardEvent): void => {
    if (this.compactHud && this.shownHint === 'riding' && !this.paused) this.closeHint();
    if (this.clubDialog.open) {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        this.clubDialog.close();
      }
      return;
    }
    if (this.started && ev.target instanceof HTMLElement && ev.target.matches('.club-entry') &&
        (ev.key === 'Enter' || ev.code === 'Space')) {
      ev.stopPropagation();
      return;
    }
    if (ev.target instanceof HTMLSelectElement && ev.key !== 'Escape') {
      ev.stopPropagation();
      return;
    }
    if (this.iosGuideOpen) {
      if (ev.key === 'Escape' || ev.key === 'Enter' || ev.code === 'Space') {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        this.closeIosGuide();
      }
      return;
    }
    if (this.finishCinematic && (ev.code === 'Space' || ev.key === 'Enter')) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (!ev.repeat) this.callbacks.onSkipFinish();
      return;
    }
    if (this.started && this.currentMode === 'GEAR_SELECT') {
      this.handleWizardKey(ev);
      return;
    }
    if (this.started) return;

    if (this.leaderboardOpen) {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        this.closeLeaderboardModal();
      }
      return;
    }

    const focused = document.activeElement;
    if (focused instanceof HTMLInputElement && focused.type === 'range') return;

    const getMenuItems = () =>
      Array.from(this.welcomeEl.querySelectorAll<HTMLElement>('[data-menu-item]:not([disabled])')).filter(
        (el) => !el.classList.contains('alpine-hidden'),
      );

    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.code === 'KeyS' || ev.code === 'KeyW') {
      const items = getMenuItems();
      if (items.length === 0) return;
      ev.preventDefault();
      const idx = items.indexOf(document.activeElement as HTMLElement);
      const step = ev.key === 'ArrowDown' || ev.code === 'KeyS' ? 1 : -1;
      const next = idx === -1 ? 0 : (idx + step + items.length) % items.length;
      items[next].focus();
    } else if ((ev.key === 'Enter' || ev.code === 'Space') && !ev.repeat) {
      const items = getMenuItems();
      if (items.length === 0) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && this.welcomeEl.contains(active) && active.matches('button, summary')) {
        ev.preventDefault();
        active.click();
      } else {
        ev.preventDefault();
        items[0].focus();
        items[0].click();
      }
    }
  };

  private syncMenuSaveState(): void {
    if (!this.continueBtnEl || !this.newGameBtnEl) return;
    const hasSave = this.savedSession !== null;
    this.continueBtnEl.disabled = !hasSave;
    this.continueBtnEl.setAttribute('aria-disabled', String(!hasSave));
    this.continueBtnEl.classList.toggle('alpine-hidden', !hasSave);
    this.continueBtnEl.classList.toggle('ny-btn-primary', hasSave);
    this.continueBtnEl.classList.toggle('ny-btn-glass', !hasSave);
    this.continueBtnEl.classList.toggle('ny-btn-disabled', !hasSave);

    this.newGameBtnEl.classList.toggle('ny-btn-primary', !hasSave);
    this.newGameBtnEl.classList.toggle('ny-btn-glass', hasSave);
    const newTitle = this.newGameBtnEl.querySelector<HTMLElement>('.ny-btn-title');
    if (newTitle) newTitle.textContent = hasSave ? 'Новая игра' : 'Играть';
    const newArrow = this.newGameBtnEl.querySelector<HTMLElement>('.ny-btn-arrow');
    if (newArrow) newArrow.innerHTML = hasSave ? uiIcon('plus', 'md') : uiIcon('playGreen', 'md');

    if (this.savedSession) {
      const loc = this.savedSession.location === 'yard' ? 'Заснеженный двор' : 'Альпийское шале';
      const weather = WEATHER_LABELS[this.savedSession.weather];
      this.continueMetaEl.textContent = `${loc} · ${weather}`;
    } else {
      this.continueMetaEl.textContent = 'Пока нет сохранения';
    }
  }

  private openLeaderboardModal(): void {
    this.leaderboardOpen = true;
    this.resetClearConfirm();
    this.renderLeaderboard();
    this.leaderboardModalEl.classList.remove('alpine-hidden');
  }

  private closeLeaderboardModal(): void {
    this.leaderboardOpen = false;
    this.resetClearConfirm();
    this.leaderboardModalEl.classList.add('alpine-hidden');
  }

  private resetClearConfirm(): void {
    this.clearConfirmPending = false;
    if (this.clearConfirmTimeout !== null) {
      window.clearTimeout(this.clearConfirmTimeout);
      this.clearConfirmTimeout = null;
    }
    if (this.clearLeaderboardBtnEl) {
      this.clearLeaderboardBtnEl.textContent = 'Очистить рейтинг';
      this.clearLeaderboardBtnEl.classList.remove('confirming');
    }
  }

  private renderLeaderboard(): void {
    const entries = this.recordProvider?.getLeaderboard?.(this.leaderboardFilter, 10) ?? [];
    this.clearLeaderboardBtnEl.classList.toggle('alpine-hidden', entries.length === 0 && this.leaderboardFilter === 'all');

    if (entries.length === 0) {
      this.leaderboardListEl.innerHTML = `
        <div class="ny-lb-empty">
          <div class="ny-lb-empty-icon">❄</div>
          <div class="ny-lb-empty-title">Рейтинг пока пуст</div>
          <div class="ny-lb-empty-sub">Соверши первый спуск со склона, и твой лучший результат появится здесь!</div>
        </div>
      `;
      return;
    }

    const medals = ['🥇', '🥈', '🥉'];
    this.leaderboardListEl.innerHTML = entries
      .map((entry, idx) => {
        const track = this.tracks.find((t) => t.id === entry.trackId);
        const diff = track ? DIFFICULTY_INFO[track.difficulty] : DIFFICULTY_INFO.Blue;
        const trackName = track?.name ?? entry.trackId;
        const gearLabel = GEAR_SHORT_LABELS[entry.gear] ?? 'Лыжи';
        const rankHtml =
          idx < 3
            ? `<span class="ny-lb-medal">${medals[idx]}</span>`
            : `<span class="ny-lb-rank">#${idx + 1}</span>`;

        return `
          <div class="ny-lb-row ${idx === 0 ? 'top-1' : ''}">
            <div class="ny-lb-rank-col">${rankHtml}</div>
            <div class="ny-lb-track-col">
              <div class="ny-lb-track-name">
                <span class="alpine-diff-dot" style="background:${diff.dotColor}"></span>
                ${trackName}
              </div>
              <div class="ny-lb-meta">
                <span>${gearLabel}</span>
                <span>·</span>
                <span>🎁 ${entry.giftsCollected}/${entry.totalGifts}</span>
                <span>·</span>
                <span>${Math.round(entry.maxSpeedKmh)} км/ч</span>
                <span>·</span>
                <span>${formatTime(entry.timeSeconds)}</span>
              </div>
            </div>
            <div class="ny-lb-score-col">
              <span class="ny-lb-score">${entry.score.toLocaleString('ru-RU')}</span>
              <span class="ny-lb-score-unit">очков</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  private clearSliderScrollTimers(): void {
    if (this.gearScrollTimer !== null) {
      window.clearTimeout(this.gearScrollTimer);
      this.gearScrollTimer = null;
    }
    if (this.sliderScrollTimer !== null) {
      window.clearTimeout(this.sliderScrollTimer);
      this.sliderScrollTimer = null;
    }
  }

  private setGearStep(step: WizardStep): void {
    if (this.gearStep === step) return;
    this.callbacks.onUiClick?.();
    this.clearSliderScrollTimers();
    this.gearStep = step;
    // Steps taken from the keyboard switch at once.
    this.wizardEl.classList.toggle('gs-animated', this.wizardInput === 'pointer');
    this.syncGearStepUI();
    if (step === 'gear') this.scrollSelectedGearIntoView('auto');
    if (step === 'tracks') {
      this.renderTrackCards();
      this.requestGhostOptions();
    }
    this.gearPreview3D?.setActive(this.started && this.currentMode === 'GEAR_SELECT' && step === 'gear');
  }

  private syncGearStepUI(): void {
    this.wizardEl.dataset.step = this.gearStep;
    for (const pane of this.wizardPaneEls) {
      pane.classList.toggle('alpine-hidden', pane.dataset.pane !== this.gearStep);
    }
    this.syncStepper();
    this.syncWizardFooter();
    this.syncGearSliderChrome();
  }

  /** Steps behind the current one show what was chosen there instead of their name. */
  private syncStepper(): void {
    const current = WIZARD_STEPS.findIndex((s) => s.id === this.gearStep);
    const chosen: Record<WizardStep, string> = {
      mode: MODE_META[this.selectedRunMode].short,
      gear: GEAR_META[this.selectedGear].short,
      tracks: '',
    };
    this.stepTabEls.forEach((tab, i) => {
      const { id, label } = WIZARD_STEPS[i];
      const passed = i < current;
      tab.classList.toggle('active', i === current);
      tab.classList.toggle('done', passed);
      if (i === current) tab.setAttribute('aria-current', 'step');
      else tab.removeAttribute('aria-current');
      tab.setAttribute('aria-label', passed ? `${label}: ${chosen[id]}. Изменить` : label);
      tab.querySelector('.gs-step-num')!.textContent = passed ? '✓' : String(i + 1);
      tab.querySelector('.gs-step-label')!.textContent = passed ? chosen[id] : label;
    });
  }

  private syncWizardFooter(): void {
    const back: Record<WizardStep, string> = {
      mode: this.wizardExitLabel + keyHint('Esc'),
      gear: `← Режим${keyHint('Backspace')}`,
      tracks: `← Снаряжение${keyHint('Backspace')}`,
    };
    const next: Record<WizardStep, string> = {
      mode: 'Выбрать снаряжение →',
      gear: 'Выбрать трассу →',
      tracks: this.selectedRunMode === 'duel'
        ? '⚔ В дуэль!'
        : this.selectedRunMode === 'campaign'
          ? '🏆 Начать этап!'
          : 'На старт!',
    };
    const stageLocked = this.selectedRunMode === 'campaign' && (() => {
      const st = getCampaignStageByTrack(this.selectedTrackId);
      return Boolean(st && !isStageUnlocked(this.campaignProgress, st.index));
    })();
    this.wizardBackBtnEl.innerHTML = back[this.gearStep];
    this.wizardNextBtnEl.disabled = this.runLoading || (this.gearStep === 'tracks' && stageLocked);
    this.wizardNextBtnEl.innerHTML = this.runLoading
      ? 'Загрузка трассы…'
      : stageLocked
        ? '🔒 Этап закрыт'
        : next[this.gearStep] + keyHint('Enter / Пробел');
  }

  /** The first opening takes the stills, once the modal has finished its own entrance. */
  private requestGearStills(): void {
    if (this.gearStillsRequested) return;
    this.gearStillsRequested = true;
    window.setTimeout(() => this.gearPreview3D?.captureThumbnails(this.setGearStill), 260);
  }

  private readonly setGearStill = (gear: GearType, url: string): void => {
    const still = this.gearSliderEl.querySelector<HTMLImageElement>(`[data-gear-thumb="${gear}"]`);
    if (still) still.src = url;
  };

  private selectGear(gear: GearType): void {
    if (this.selectedGear === gear) return;
    const steps = Math.abs(GEAR_ORDER.indexOf(gear) - GEAR_ORDER.indexOf(this.selectedGear));
    this.callbacks.onUiTick?.();
    this.selectedGear = gear;
    this.requestGhostOptions();
    this.gearPreview3D?.setGear(gear);
    this.syncGearSliderChrome();
    this.mountGearStageIntoSelected();
    this.scrollSelectedGearIntoView(glide(steps));
  }

  private stepGearSlide(delta: -1 | 1): void {
    const idx = Math.max(0, GEAR_ORDER.indexOf(this.selectedGear));
    this.selectGear(GEAR_ORDER[(idx + delta + GEAR_ORDER.length) % GEAR_ORDER.length]);
  }

  private scrollSelectedGearIntoView(behavior: ScrollBehavior): void {
    const slide = this.gearSliderEl.querySelector<HTMLElement>(`[data-gear-slide="${this.selectedGear}"]`);
    if (!slide) return;
    this.ignoreGearScrollUntil = performance.now() + (behavior === 'smooth' ? 480 : 120);
    const targetLeft = slide.offsetLeft - (this.gearSliderEl.clientWidth - slide.offsetWidth) / 2;
    this.gearSliderEl.scrollTo({ left: Math.max(0, targetLeft), behavior });
  }

  private syncSelectedGearFromScroll(): void {
    if (this.currentMode !== 'GEAR_SELECT' || this.gearStep !== 'gear') return;
    if (performance.now() < this.ignoreGearScrollUntil || this.gearSliderEl.clientWidth === 0) return;
    const slides = Array.from(this.gearSliderEl.querySelectorAll<HTMLElement>('[data-gear-slide]'));
    if (slides.length === 0) return;
    const viewCenter = this.gearSliderEl.scrollLeft + this.gearSliderEl.clientWidth / 2;
    let closest: GearType | null = null;
    let bestDist = Infinity;
    for (const s of slides) {
      const slideCenter = s.offsetLeft + s.offsetWidth / 2;
      const dist = Math.abs(slideCenter - viewCenter);
      if (dist < bestDist) {
        bestDist = dist;
        closest = s.dataset.gearSlide as GearType;
      }
    }
    if (closest && closest !== this.selectedGear) {
      this.selectedGear = closest;
      this.requestGhostOptions();
      this.gearPreview3D?.setGear(closest);
      this.syncGearSliderChrome();
      this.mountGearStageIntoSelected();
    }
  }

  /** In front of the still, which the styles hide while the live view covers it. */
  private mountGearStageIntoSelected(): void {
    const slot = this.gearSliderEl.querySelector<HTMLElement>(`[data-gear-stage-slot="${this.selectedGear}"]`);
    if (slot && this.gearStageEl.parentElement !== slot) {
      slot.prepend(this.gearStageEl);
    }
  }

  private syncGearSliderChrome(): void {
    const idx = Math.max(0, GEAR_ORDER.indexOf(this.selectedGear));
    this.gearCounterEl.textContent = `${idx + 1} / ${GEAR_ORDER.length}`;
    this.gearSliderEl.querySelectorAll<HTMLElement>('[data-gear-slide]').forEach((el) => {
      el.classList.toggle('selected', el.dataset.gearSlide === this.selectedGear);
    });
    this.gearDotsEl.querySelectorAll<HTMLElement>('[data-dot-gear]').forEach((dot) => {
      dot.classList.toggle('active', dot.dataset.dotGear === this.selectedGear);
    });
    this.updateSelectionSummary();
  }

  /** Everything chosen so far, one part per finished step. */
  private updateSelectionSummary(): void {
    const mode = MODE_META[this.selectedRunMode];
    const gear = GEAR_META[this.selectedGear];
    const track = this.tracks.find((t) => t.id === this.selectedTrackId);
    const parts = [`${mode.icon} ${mode.title}`];
    if (this.gearStep !== 'mode') parts.push(`${gear.icon} ${gear.title}`);
    if (this.gearStep === 'tracks' && track) parts.push(track.name);
    this.selectionSummaryEl.textContent = parts.join(' · ');
  }

  private renderTrackCards(): void {
    const bestScore = (id: TrackId) => this.recordProvider?.getBestScore(id) ?? 0;
    const isCamp = this.selectedRunMode === 'campaign';
    this.trackFiltersEl.classList.toggle('alpine-hidden', isCamp);
    if (isCamp) {
      const sum = getCampaignSummary(this.campaignProgress);
      this.trophyCountEl.textContent = `🏆 ${sum.completedStages}/${sum.totalStages} · ★ ${sum.totalStars}/${sum.maxStars}`;
    } else {
      const maxTrophies = this.tracks.length * 3;
      this.trophyCountEl.textContent = `🏆 ${countTrophies(bestScore)} / ${maxTrophies}`;
    }

    const orderedTracks = isCamp
      ? CAMPAIGN_STAGES
          .map((s) => this.tracks.find((t) => t.id === s.trackId))
          .filter((t): t is TrackCardSummary => Boolean(t))
      : this.tracks;

    const visibleTracks =
      isCamp || this.trackDiffFilter === 'all'
        ? orderedTracks
        : orderedTracks.filter((t) => t.difficulty === this.trackDiffFilter);

    this.visibleTrackIds = visibleTracks.map((t) => t.id);
    if (visibleTracks.length > 0 && !this.visibleTrackIds.includes(this.selectedTrackId)) {
      this.selectedTrackId = visibleTracks[0].id;
      this.requestGhostOptions();
    }

    this.trackGridEl.innerHTML = visibleTracks
      .map((t) => {
        const diff = DIFFICULTY_INFO[t.difficulty];
        const def = this.trackDefMap.get(t.id);
        const rec = this.recordProvider?.getBestRecord(t.id, this.selectedGear) ?? null;
        const campStage = isCamp ? getCampaignStageByTrack(t.id) : undefined;
        const campUnlocked = campStage ? isStageUnlocked(this.campaignProgress, campStage.index) : true;
        const campStars = campStage ? getStageStars(this.campaignProgress, campStage.index) : 0;
        const stars = this.wave2.profile?.active.stars[t.id];
        const starText = campStage
          ? `${'★'.repeat(campStars)}${'☆'.repeat(3 - campStars)}`
          : starRow(stars);
        const gifts = def?.giftCount ?? 0;
        const jumps = def?.jumps.length ?? 0;
        const tunnels = def?.tunnels?.length ?? 0;
        const chips = campStage
          ? [
              `⏱ ≤ ${formatTime(campStage.timeTargets[0])}`,
              `🏆 ≥ ${campStage.scoreTargets[0].toLocaleString('ru-RU')}`,
              campStage.isBoss && '⚔ Босс: Грумм',
              !campUnlocked && '🔒 Пройди прошлый этап',
            ].filter(Boolean)
          : [
              `${WEATHER_ICONS[t.defaultWeather]} ${WEATHER_LABELS[t.defaultWeather]}`,
              gifts > 0 && `🎁 ${gifts}`,
              jumps > 0 && `🛫 ${jumps}&nbsp;${plural(jumps, 'трамплин', 'трамплина', 'трамплинов')}`,
              tunnels > 0 && (tunnels > 1 ? `⛰ ${tunnels}&nbsp;${plural(tunnels, 'тоннель', 'тоннеля', 'тоннелей')}` : '⛰ Тоннель'),
              (def?.loops?.length ?? 0) > 0 && '🔁 Петля',
              rec && `Рекорд ${rec.bestScore.toLocaleString('ru-RU')}`,
            ].filter(Boolean);

        const badge = campStage
          ? `${campStage.chapterIcon} Этап ${campStage.index + 1}/${CAMPAIGN_STAGES.length} · ${campStage.chapterTitle}`
          : diff.label;

        return `
          <div class="gs-card gs-slide${campUnlocked ? '' : ' is-locked'}" data-track-id="${t.id}" data-difficulty="${t.difficulty}" role="button" tabindex="0"
            aria-label="${t.name}. ${badge}. ${campUnlocked ? '' : 'Закрыт.'}">
            <div class="gs-visual"><img class="gs-track-cover" data-cover="${t.id}" alt="" decoding="async" draggable="false">${campUnlocked ? '' : '<span class="camp-lock-overlay" aria-hidden="true">🔒</span>'}</div>
            <div class="gs-panel">
              <div class="gs-track-head">
                <span class="gs-diff-pill"><span class="alpine-diff-dot" style="background:${diff.dotColor};color:${diff.dotColor}"></span>${badge}</span>
                <span class="club-track-stars">${starText}</span>
              </div>
              <h3 class="gs-title">${t.name}</h3>
              <p class="gs-text">${campStage ? CAMPAIGN_CHAPTERS[campStage.chapterIndex]!.subtitle : t.subtitle}</p>
              <div class="gs-facts">
                <div class="gs-fact"><b>📏 ${t.length.toLocaleString('ru-RU')}&nbsp;м</b><small>длина</small></div>
                <div class="gs-fact"><b>⬇ ${t.verticalDrop}&nbsp;м</b><small>перепад</small></div>
              </div>
              <div class="gs-chips">${chips.map((chip) => `<span class="gs-chip">${chip}</span>`).join('')}</div>
            </div>
          </div>`;
      })
      .join('');

    this.sliderDotsEl.innerHTML = visibleTracks
      .map(
        (t, idx) =>
          `<button type="button" class="gs-dot" data-dot-track="${t.id}" aria-label="${t.name} (${idx + 1}/${visibleTracks.length})"></button>`,
      )
      .join('');

    this.trackGridEl.querySelectorAll<HTMLElement>('[data-track-id]').forEach((card) => {
      card.addEventListener('click', () => this.selectTrackInSlider(card.dataset.trackId as TrackId));
    });
    this.sliderDotsEl.querySelectorAll<HTMLElement>('[data-dot-track]').forEach((dot) => {
      dot.addEventListener('click', () => this.selectTrackInSlider(dot.dataset.dotTrack as TrackId));
    });

    this.syncSliderChrome();
    requestAnimationFrame(() => this.scrollSelectedCardIntoView('auto'));
  }

  private selectTrackInSlider(id: TrackId): void {
    if (this.selectedTrackId === id) return;
    const steps = Math.abs(this.visibleTrackIds.indexOf(id) - this.visibleTrackIds.indexOf(this.selectedTrackId));
    this.callbacks.onUiTick?.();
    this.selectedTrackId = id;
    this.requestGhostOptions();
    this.syncSliderChrome();
    this.scrollSelectedCardIntoView(glide(steps));
  }

  private stepTrackSlide(delta: -1 | 1): void {
    const total = this.visibleTrackIds.length;
    if (total === 0) return;
    const idx = Math.max(0, this.visibleTrackIds.indexOf(this.selectedTrackId));
    this.selectTrackInSlider(this.visibleTrackIds[(idx + delta + total) % total]);
  }

  private scrollSelectedCardIntoView(behavior: ScrollBehavior): void {
    const card = this.trackGridEl.querySelector<HTMLElement>(`[data-track-id="${this.selectedTrackId}"]`);
    if (!card) return;
    this.ignoreTrackScrollUntil = performance.now() + (behavior === 'smooth' ? 480 : 120);
    const targetLeft = card.offsetLeft - (this.trackGridEl.clientWidth - card.offsetWidth) / 2;
    this.trackGridEl.scrollTo({ left: Math.max(0, targetLeft), behavior });
  }

  private syncSelectedFromSliderScroll(): void {
    if (this.currentMode !== 'GEAR_SELECT' || this.gearStep !== 'tracks') return;
    if (performance.now() < this.ignoreTrackScrollUntil || this.trackGridEl.clientWidth === 0) return;
    const cards = Array.from(this.trackGridEl.querySelectorAll<HTMLElement>('[data-track-id]'));
    if (cards.length === 0) return;
    const viewCenter = this.trackGridEl.scrollLeft + this.trackGridEl.clientWidth / 2;
    let closestId: TrackId | null = null;
    let bestDist = Infinity;
    for (const c of cards) {
      const cardCenter = c.offsetLeft + c.offsetWidth / 2;
      const dist = Math.abs(cardCenter - viewCenter);
      if (dist < bestDist) {
        bestDist = dist;
        closestId = c.dataset.trackId as TrackId;
      }
    }
    if (closestId && closestId !== this.selectedTrackId) {
      this.selectedTrackId = closestId;
      this.requestGhostOptions();
      this.syncSliderChrome();
    }
  }

  private trackGridSize(): string {
    return `${this.trackGridEl.clientWidth}x${this.trackGridEl.clientHeight}`;
  }

  /** Draws the covers around the selected card, nearest first, in short slices that leave frames for the scroll. */
  private hydrateVisibleTrackCovers(): void {
    window.clearTimeout(this.coverTimer);
    if (this.currentMode !== 'GEAR_SELECT' || this.gearStep !== 'tracks') return;
    this.coveredSize = this.trackGridSize();
    const covers = Array.from(this.trackGridEl.querySelectorAll<HTMLImageElement>('[data-cover]'));
    const at = Math.max(0, this.visibleTrackIds.indexOf(this.selectedTrackId));
    const queue = [at, at + 1, at - 1, at + 2, at - 2].map((i) => covers[i]).filter(Boolean);
    if (queue.length === 0) return;

    const paint = (): void => {
      const started = performance.now();
      while (queue.length > 0 && performance.now() - started < 10) {
        const img = queue.shift()!;
        const track = this.trackDefMap.get(img.dataset.cover as TrackId);
        const { clientWidth: w, clientHeight: h } = img;
        const size = `${w}x${h}`;
        if (!track || w === 0 || h === 0 || img.dataset.size === size) continue;
        img.src = trackCover(track, w, h);
        img.dataset.size = size;
      }
      if (queue.length > 0) this.coverTimer = window.setTimeout(paint, 40);
    };
    // The selected cover cannot wait. Its neighbours can, until the slider has come to rest.
    if (queue[0].hasAttribute('src')) this.coverTimer = window.setTimeout(paint, 260);
    else paint();
  }

  private syncSliderChrome(): void {
    this.hydrateVisibleTrackCovers();
    const idx = Math.max(0, this.visibleTrackIds.indexOf(this.selectedTrackId));
    const total = this.visibleTrackIds.length;
    this.slideCounterEl.textContent = total > 0 ? `${idx + 1} / ${total}` : '0 / 0';
    this.trackGridEl.querySelectorAll<HTMLElement>('[data-track-id]').forEach((el) => {
      el.classList.toggle('selected', el.dataset.trackId === this.selectedTrackId);
    });
    this.sliderDotsEl.querySelectorAll<HTMLElement>('[data-dot-track]').forEach((dot) => {
      dot.classList.toggle('active', dot.dataset.dotTrack === this.selectedTrackId);
    });
    this.updateSelectionSummary();
  }

  private syncVisibility(): void {
    this.welcomeEl.classList.toggle('alpine-hidden', this.started);

    const isChaletOrYard = this.started && (this.currentMode === 'CHALET' || this.currentMode === 'YARD');
    const isRiding =
      this.started &&
      (this.currentMode === 'COUNTDOWN' ||
        this.currentMode === 'RIDING' ||
        this.currentMode === 'WIPEOUT' ||
        this.currentMode === 'RECOVERY');
    const showGearModal = this.started && this.currentMode === 'GEAR_SELECT';

    this.chaletHudEl.classList.toggle('alpine-hidden', !isChaletOrYard);
    this.rideHudEl.classList.toggle('alpine-hidden', !isRiding);
    this.rideHudEl.dataset.rideMode = this.paused ? 'PAUSED' : this.currentMode;
    this.gearModalEl.classList.toggle('alpine-hidden', !showGearModal);
    if (!showGearModal) window.clearTimeout(this.coverTimer);
    this.gearPreview3D?.setActive(showGearModal && this.gearStep === 'gear');
    const finishing = this.started && this.currentMode === 'FINISH';
    this.q('[data-role="finish-skip"]').classList.toggle('alpine-hidden', !finishing || !this.finishCinematic);
    this.finishModalEl.classList.toggle('alpine-hidden', !finishing || this.finishCinematic);

    if (this.currentMode !== 'COUNTDOWN') {
      this.countdownEl.classList.add('alpine-hidden');
    }
    if (!isChaletOrYard) {
      this.promptEl.classList.add('alpine-hidden');
    }
    if (!isRiding) {
      this.hazardPillEl.classList.add('alpine-hidden');
      this.trickPopupEl.classList.add('alpine-hidden');
    }
    this.syncHint(isChaletOrYard, isRiding);
    this.syncTouchControls();
  }

  private readonly syncHudLayout = (): void => {
    this.compactHud = this.narrowHud.matches || document.documentElement.classList.contains('touch-ui');
    this.root.classList.toggle('compact-hud', this.compactHud);
    if (this.shownHint) this.updateHintCopy(this.shownHint);
  };

  private readonly handleHintPointer = (event: PointerEvent): void => {
    if (!this.compactHud || this.shownHint !== 'riding' || this.paused) return;
    if (event.target instanceof Element && event.target.closest('#game-canvas, .alpine-stick')) this.closeHint();
  };

  private updateHintCopy(context: HintContext): void {
    const copy = HINT_COPY[context];
    this.hintTextEl.textContent = isTouchDevice() ? copy.touch
      : this.compactHud && context === 'riding' ? 'A/D — поворот, W — разгон, Пробел — прыжок.' : copy.keyboard;
  }

  private syncHint(isChaletOrYard: boolean, isRiding: boolean): void {
    const context: HintContext | null = isRiding
      ? 'riding'
      : isChaletOrYard
        ? this.currentMode === 'YARD'
          ? 'yard'
          : 'chalet'
        : null;
    // Leaving a context counts as having read its hint.
    if (this.shownHint && this.shownHint !== context) this.closeHint();
    if (!context || isHintDismissed(context)) return;

    this.shownHint = context;
    this.updateHintCopy(context);
    this.hintEl.classList.remove('alpine-hidden');
  }

  private closeHint(): void {
    if (this.shownHint) dismissHint(this.shownHint);
    this.shownHint = null;
    this.hintEl.classList.add('alpine-hidden');
  }

  private q<T extends HTMLElement = HTMLElement>(selector: string): T {
    const el = this.root.querySelector<T>(selector);
    if (!el) {
      throw new Error(`UIManager missing required element: ${selector}`);
    }
    return el;
  }
}
