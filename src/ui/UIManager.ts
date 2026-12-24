import { trackCover } from './TrackCoverArt';
import './styles.css';
import type {
  GameMode,
  GearType,
  InteractablePrompt,
  RiderState,
  RunResult,
  SnowType,
  TrackDefinition,
  TrackDifficulty,
  TrackId,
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
import { countTrophies, getMedal, getMedalThresholds, type Medal } from '../gameplay/Medals';
import { CHALET_TRACKS } from '../audio/AudioEngine';
import type { InputManager } from '../core/Input';
import { canGoFullscreen, isTouchDevice, toggleFullscreen } from '../core/Device';
import { paintSpeedLines } from './SpeedLines';
import { TouchControls } from './TouchControls';
import { MenuBackdrop } from './MenuBackdrop';
import { LOOP_ICON, TrackMiniMap, renderRunReplaySvg } from './TrackMiniMap';
import { GearPreview3D } from './GearPreview3D';
import { TRACK_LIST } from '../data/tracks';

export interface UICallbacks {
  onEnterChalet: () => void;
  onNewGame?: () => void;
  onContinueGame?: () => void;
  onOpenMainMenu?: () => void;
  onSetSoundEnabled?: (enabled: boolean) => void;
  onClearLeaderboard?: () => void;
  onSelectWeather: (weather: WeatherKind) => void;
  onToggleMute: () => void;
  onStartRun: (trackId: TrackId, gear: GearType) => void;
  onCloseGearSelect: () => void;
  onOpenGearSelect?: () => void;
  onNextTrack: () => void;
  onSkipFinish: () => void;
  onRetryRun: () => void;
  onReturnToChalet: () => void;
  onResumeRun?: () => void;
  /** `persist` is false while a slider is still being dragged. */
  onSettingsChange?: (patch: Partial<GameSettings>, persist: boolean) => void;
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
    badge: string;
    badgeClass: string;
    trickHint: string;
    desc: string;
    carve: number;
    drift: number;
    brake: number;
    speed: number;
  }
> = {
  ski: {
    icon: '⛷',
    title: 'Лыжи Alpine ACE',
    short: 'Лыжи',
    badge: 'Точный карвинг',
    badgeClass: 'alpine-badge-green',
    trickHint: '✨ Бэкфлип · Фронтфлип · Инди Грэб',
    desc: 'Острый вход в дугу, уверенное торможение и стабильная скорость на жёстком склоне.',
    carve: 92,
    drift: 48,
    brake: 86,
    speed: 90,
  },
  snowboard: {
    icon: '🏂',
    title: 'Сноуборд Alpine',
    short: 'Сноуборд',
    badge: 'Фрирайд и трюки',
    badgeClass: 'alpine-badge-blue',
    trickHint: '✨ Метод · Мисти 540° · Тейл Грэб',
    desc: 'Широкие дуги, глубокий дрифт в пухляке и зрелищные флипы с мега-трамплинов.',
    carve: 78,
    drift: 92,
    brake: 76,
    speed: 84,
  },
  sled: {
    icon: '🛷',
    title: 'Альпийские санки',
    short: 'Санки',
    badge: 'Быстрые полозья',
    badgeClass: 'alpine-badge-green',
    trickHint: '✨ Мёртвая петля · Супермен',
    desc: 'Деревянные санки на стальных полозьях: стремительный разгон и азартный занос хвоста.',
    carve: 62,
    drift: 82,
    brake: 68,
    speed: 94,
  },
  saucer: {
    icon: '🥏',
    title: 'Новогодняя ледянка',
    short: 'Ледянка',
    badge: 'Безумный дрифт',
    badgeClass: 'alpine-badge-red',
    trickHint: '✨ Вертолёт-штопор · Руки вверх!',
    desc: 'Сверхскользкий круглый диск: весёлое раскручивание в виражах и лёгкое скольжение по пухляку!',
    carve: 48,
    drift: 98,
    brake: 52,
    speed: 88,
  },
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
      <div class="alpine-setting-group">
        <span class="alpine-setting-label">Графика</span>
        <div class="ny-sound-segment" role="group" aria-label="Качество графики">${segment('data-quality', QUALITY_LABELS)}</div>
      </div>
      ${slider('musicVolume', 'Музыка')}
      ${slider('sfxVolume', 'Эффекты')}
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

function renderRunActions(paused: boolean): string {
  return `
    <div class="alpine-modal-actions run-actions">
      <button type="button" class="alpine-btn alpine-btn-secondary" data-action="open-main-menu">Главное меню</button>
      <button type="button" class="alpine-btn alpine-btn-secondary" data-action="return-chalet">Вернуться в шале</button>
      <button type="button" class="alpine-btn alpine-btn-secondary" data-action="open-gear-select">Сменить снаряжение / трассу</button>
      <button type="button" class="alpine-btn ${paused ? 'alpine-btn-secondary' : 'alpine-btn-primary'}" data-action="retry-run">Проехать ещё раз</button>
      ${paused ? '<button type="button" class="alpine-btn alpine-btn-primary" data-action="resume-run">Продолжить спуск</button>' : ''}
    </div>`;
}

/** Shown on touch devices only, and only where the browser can do it. */
const FULLSCREEN_BUTTON = `
  <button type="button" class="alpine-icon-btn alpine-fullscreen-btn alpine-hidden" data-action="toggle-fullscreen" aria-label="На весь экран">
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"/></svg>
  </button>`;

/** Desktop shortcut next to a button label. The styles hide it on touch devices. */
const keyHint = (keys: string) => ` <span class="alpine-key-hint">[${keys}]</span>`;

const RIDING_HINT_SECONDS = 8;

const HINT_COPY: Record<HintContext, { keyboard: string; touch: string }> = {
  chalet: {
    keyboard: 'WASD — ходьба, E — действие. Выход во двор — через дверь.',
    touch: 'Стик — ходьба, кнопка — действие. Выход во двор — через дверь.',
  },
  yard: {
    keyboard: 'Тропинка с фонарями ведёт к лыжам. E — действие, Пробел — снежок.',
    touch: 'Тропинка с фонарями ведёт к лыжам. Кнопки — действие и снежок.',
  },
  riding: {
    keyboard: 'A/D — поворот, W — разгон, S — тормоз, Пробел — прыжок, Esc — пауза.',
    touch: 'Стик — поворот, вверх — разгон. Кнопки — прыжок и тормоз.',
  },
};

const WEATHER_ICONS: Record<WeatherKind, string> = {
  sun: '☀',
  snow: '❄',
  blizzard: '🌨',
};

function renderTrackThumbSvg(
  def: TrackDefinition | undefined,
  difficulty: TrackDifficulty,
  weather: WeatherKind = 'sun',
): string {
  const accent =
    difficulty === 'Green'
      ? '#00c48c'
      : difficulty === 'Red'
        ? '#ff4757'
        : difficulty === 'Black'
          ? '#a855f7'
          : '#0088ff';
  const skyTop =
    weather === 'blizzard' ? '#1c335e' : weather === 'snow' ? '#2c68b8' : '#1276e8';
  const w = 280;
  const h = 114;
  if (!def || def.turns.length < 2) {
    return `<svg class="gs-track-svg" viewBox="0 0 ${w} ${h}" aria-hidden="true"><rect width="${w}" height="${h}" fill="${skyTop}"/><path d="M18,62 Q140,22 262,64" fill="none" stroke="${accent}" stroke-width="5" stroke-linecap="round"/></svg>`;
  }

  const pts = def.turns;
  let maxAbsX = 18;
  for (const p of pts) maxAbsX = Math.max(maxAbsX, Math.abs(p.x));
  const padX = 22;
  const padY = 20;
  const usableW = w - padX * 2;
  const usableH = h - padY * 2;

  const sampleAtT = (t: number): { sx: number; sy: number } => {
    const tc = Math.max(0, Math.min(1, t));
    let i = 0;
    while (i < pts.length - 2 && pts[i + 1].t < tc) i++;
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[Math.min(pts.length - 1, i + 1)];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const span = Math.max(1e-4, p2.t - p1.t);
    const u = Math.max(0, Math.min(1, (tc - p1.t) / span));
    const u2 = u * u;
    const u3 = u2 * u;
    const xVal =
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * u +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * u2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * u3);
    const sx = padX + tc * usableW;
    const sy = padY + (0.5 + (xVal / (maxAbsX * 1.15)) * 0.5) * usableH;
    return { sx, sy };
  };

  const samples = 40;
  const coords: string[] = [];
  for (let k = 0; k <= samples; k++) {
    const p = sampleAtT(k / samples);
    coords.push(`${p.sx.toFixed(1)},${p.sy.toFixed(1)}`);
  }
  const pathD = `M${coords.join(' L')}`;

  // Ice highlight segments
  const icePaths = def.iceZones
    .map((iz) => {
      const t0 = iz.zStart / def.length;
      const t1 = iz.zEnd / def.length;
      const segPts: string[] = [];
      for (let k = 0; k <= 6; k++) {
        const p = sampleAtT(t0 + ((t1 - t0) * k) / 6);
        segPts.push(`${p.sx.toFixed(1)},${p.sy.toFixed(1)}`);
      }
      return `<path d="M${segPts.join(' L')}" fill="none" stroke="#67e8f9" stroke-width="10" stroke-linecap="round" opacity="0.72"/>`;
    })
    .join('');

  // Tunnel highlight arches
  const tunnelPaths = (def.tunnels ?? [])
    .map((tn) => {
      const t0 = tn.zStart / def.length;
      const t1 = tn.zEnd / def.length;
      const segPts: string[] = [];
      for (let k = 0; k <= 6; k++) {
        const p = sampleAtT(t0 + ((t1 - t0) * k) / 6);
        segPts.push(`${p.sx.toFixed(1)},${p.sy.toFixed(1)}`);
      }
      const strokeCol = tn.kind === 'ice' ? '#a5f3fc' : '#fbbf24';
      return `<path d="M${segPts.join(' L')}" fill="none" stroke="${strokeCol}" stroke-width="12" stroke-linecap="round" opacity="0.9"/>`;
    })
    .join('');

  // Jump kicker markers
  const jumpDots = def.jumps
    .map((j) => {
      const p = sampleAtT(j.zPeak / def.length);
      return `<circle cx="${p.sx.toFixed(1)}" cy="${p.sy.toFixed(1)}" r="4.6" fill="#ffd43b" stroke="#0f2342" stroke-width="1.6"/>`;
    })
    .join('');

  const loopPaths = (def.loops ?? []).map(loop => {
    const p = sampleAtT(loop.zEntry / def.length);
    return `<path transform="translate(${p.sx},${p.sy}) scale(2.5)" d="${LOOP_ICON}" fill="none" stroke="#ffd65d" stroke-width="2.2"/>`;
  }).join('');

  const startP = sampleAtT(0);
  const endP = sampleAtT(1);
  return `
    <svg class="gs-track-svg" viewBox="0 0 ${w} ${h}" aria-hidden="true">
      <path d="${pathD}" fill="none" stroke="rgba(15,35,66,0.45)" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="${pathD}" fill="none" stroke="rgba(255,255,255,0.88)" stroke-width="9.5" stroke-linecap="round" stroke-linejoin="round"/>
      ${icePaths}
      ${tunnelPaths}
      <path d="${pathD}" fill="none" stroke="${accent}" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/>
      ${loopPaths}
      ${jumpDots}
      <circle cx="${startP.sx.toFixed(1)}" cy="${startP.sy.toFixed(1)}" r="6.2" fill="#ffffff" stroke="${accent}" stroke-width="2.6"/>
      <circle cx="${endP.sx.toFixed(1)}" cy="${endP.sy.toFixed(1)}" r="6.6" fill="#ffd43b" stroke="#0f2342" stroke-width="2.2"/>
    </svg>
  `;
}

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
  { label: string; shortLabel: string; badgeClass: string; dotColor: string }
> = {
  Green: { label: 'Зелёная · Лёгкая', shortLabel: 'Зелёная', badgeClass: 'alpine-badge-green', dotColor: '#00c48c' },
  Blue: { label: 'Синяя · Средняя', shortLabel: 'Синяя', badgeClass: 'alpine-badge-blue', dotColor: '#0088ff' },
  Red: { label: 'Красная · Сложная', shortLabel: 'Красная', badgeClass: 'alpine-badge-red', dotColor: '#ff4757' },
  Black: { label: 'Чёрная · Экстрим', shortLabel: 'Экстрим', badgeClass: 'alpine-badge-black', dotColor: '#9333ea' },
};

function formatTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe * 10) % 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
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
  private touchControls: TouchControls | null = null;
  private activePrompt: InteractablePrompt | null = null;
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
  private progressDiffDotEl!: HTMLElement;
  private progressTrackEl!: HTMLElement;
  private progressTimerEl!: HTMLElement;
  private trackMapWrapEl!: HTMLElement;
  private trackMiniMap!: TrackMiniMap;
  private rideWeatherPillEl!: HTMLElement;
  private speedNumEl!: HTMLElement;
  private gearTagEl!: HTMLElement;
  private surfaceTagEl!: HTMLElement;
  private alertBannerEl!: HTMLElement;
  private hazardPillEl!: HTMLElement;
  private trickPopupEl!: HTMLElement;
  private calloutEl!: HTMLElement;
  private speedLinesEl!: HTMLCanvasElement;

  private countdownEl!: HTMLElement;
  private countdownNumEl!: HTMLElement;

  private gearModalEl!: HTMLElement;
  private gearStageEl!: HTMLElement;
  private gearPreview3D: GearPreview3D | null = null;
  private gearStep: 'gear' | 'tracks' = 'gear';
  private gearStepSectionEl!: HTMLElement;
  private tracksStepSectionEl!: HTMLElement;
  private stepGearTabEl!: HTMLButtonElement;
  private stepTracksTabEl!: HTMLButtonElement;
  private gearSliderEl!: HTMLElement;
  private gearDotsEl!: HTMLElement;
  private gearCounterEl!: HTMLElement;
  private gearScrollTimer: number | null = null;
  private ignoreGearScrollUntil = 0;
  private footerCloseBtnEl!: HTMLButtonElement;
  private footerBackGearBtnEl!: HTMLButtonElement;
  private footerNextTracksBtnEl!: HTMLButtonElement;
  private footerStartBtnEl!: HTMLButtonElement;
  private selectionSummaryEl!: HTMLElement;
  private trophyCountEl!: HTMLElement;
  private finishMedalEl!: HTMLElement;
  private trackDiffFilter: TrackDifficulty | 'all' = 'all';
  private trackDiffFilterBtns: HTMLButtonElement[] = [];
  private trackGridEl!: HTMLElement;
  private coverObserver?: IntersectionObserver;
  private sliderDotsEl!: HTMLElement;
  private slideCounterEl!: HTMLElement;
  private visibleTrackIds: TrackId[] = [];
  private sliderScrollTimer: number | null = null;
  private ignoreTrackScrollUntil = 0;

  private finishCinematic = false;
  private totalFrame = 0;
  private finishModalEl!: HTMLElement;
  private finishRecordBadgeEl!: HTMLElement;
  private finishTitleEl!: HTMLElement;
  private finishSubtitleEl!: HTMLElement;
  private finishStatsEl!: HTMLElement;

  private pauseModalEl!: HTMLElement;
  private toastEl!: HTMLElement;
  private weatherButtons: HTMLButtonElement[] = [];
  private muteButtons: HTMLButtonElement[] = [];

  constructor(container: HTMLElement, callbacks: UICallbacks, recordProvider?: UIBestRecordProvider) {
    this.root = container;
    this.callbacks = callbacks;
    this.recordProvider = recordProvider ?? null;
    this.buildDOM();
    this.syncVisibility();
  }

  public attachTouchInput(input: InputManager): void {
    this.touchControls = new TouchControls(this.root, input);
    this.syncTouchControls();
  }

  private syncTouchControls(): void {
    this.touchControls?.setContext(this.currentMode, this.started && !this.paused, this.activePrompt);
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

  public handleBackAction(): boolean {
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
    if (mode !== 'RIDING') {
      this.paused = false;
    }
    if (mode === 'GEAR_SELECT') {
      this.footerCloseBtnEl.textContent = this.pausedGearOrigin
        ? 'Назад к паузе'
        : previousMode === 'FINISH' ? 'К результатам' : 'Назад во двор';
      this.gearStep = 'gear';
      this.renderTrackCards(true);
      this.syncGearStepUI(true);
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
      btn.textContent = muted ? '🔇' : '🔊';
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

  public setCountdown(label: string | null): void {
    if (!label) {
      this.countdownEl.classList.add('alpine-hidden');
      return;
    }
    this.countdownNumEl.textContent = label;
    this.countdownEl.classList.remove('alpine-hidden');
  }

  public updateRidingHUD(
    rider: RiderState,
    score: ScoreSnapshot,
    trackName?: string,
    difficulty?: TrackDifficulty,
    activeTrack?: TrackDefinition,
  ): void {
    const kmh = Math.round(rider.speed * 3.6);
    this.speedNumEl.textContent = String(kmh);
    this.gearTagEl.textContent = GEAR_SHORT_LABELS[rider.gear] ?? 'Лыжи';

    this.surfaceTagEl.textContent = SNOW_LABELS[rider.snowType];
    this.surfaceTagEl.className = `alpine-surface-tag ${rider.snowType}`;

    this.scoreValEl.textContent = score.score.toLocaleString('ru-RU');
    this.giftsValEl.textContent = `${score.giftsCollected} / ${score.totalGifts}`;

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

    this.progressTimerEl.textContent = formatTime(score.timeSeconds);
    // Run time stands still while paused or wiped out, so it counts seconds actually ridden.
    if (
      this.shownHint === 'riding' &&
      this.currentMode === 'RIDING' &&
      score.timeSeconds >= RIDING_HINT_SECONDS
    ) {
      this.closeHint();
    }
    this.trackMiniMap.update(rider);

    // Combo badge
    const showCombo = score.combo > 1.0 && score.comboTimer > 0;
    this.comboBadgeEl.classList.toggle('alpine-hidden', !showCombo);
    if (showCombo) {
      this.comboTextEl.textContent = `×${score.combo.toFixed(2).replace(/\.00$/, '')}`;
      const ratio = Math.max(0, Math.min(1, score.comboTimer / score.comboDuration));
      this.comboFillEl.style.width = `${(ratio * 100).toFixed(1)}%`;

      if (score.combo > this.lastComboDisplayed) {
        this.comboBadgeEl.classList.remove('pop');
        void this.comboBadgeEl.offsetWidth;
        this.comboBadgeEl.classList.add('pop');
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
      this.hazardPillEl.textContent = label;
      this.hazardPillEl.className = `alpine-hazard-pill ${kindClass}`;
    } else {
      this.hazardPillEl.className = 'alpine-hazard-pill alpine-hidden';
    }

    // Contextual alerts
    if (rider.mode === 'wipeout') {
      this.alertBannerEl.textContent = 'Падение! Рудольф поднимается…';
      this.alertBannerEl.classList.remove('alpine-hidden');
    } else if (rider.offPiste) {
      this.alertBannerEl.textContent = isTouchDevice()
        ? 'Вне трассы — вернитесь на склон или нажмите «На трассу»'
        : 'Вне трассы — вернитесь на склон или нажмите [R]';
      this.alertBannerEl.classList.remove('alpine-hidden');
    } else {
      this.alertBannerEl.classList.add('alpine-hidden');
    }
  }

  public setFinishCinematic(active: boolean): void {
    this.finishCinematic = active;
    this.syncVisibility();
  }

  public showFinishModal(result: RunResult, isNewRecord: boolean): void {
    const track = this.trackDefMap.get(result.trackId) ?? TRACK_LIST[0];
    const medal = getMedal(result.score, getMedalThresholds(track));
    const stamps = { gold: 'Экспресс-доставка!', silver: 'Подарки доставлены!',
      bronze: 'Доставлено с приключениями!', none: 'Финиш пройден!' };
    this.finishTitleEl.textContent = stamps[medal];
    this.finishSubtitleEl.textContent = `${track.name} · ${GEAR_FULL_LABELS[result.gear]}`;
    this.finishRecordBadgeEl.classList.toggle('alpine-hidden', !isNewRecord);
    this.q('[data-role="finish-route"]').innerHTML = renderRunReplaySvg(track, result.telemetry, result.events);
    const b = result.breakdown;
    const points = (n?: number) => n === undefined ? '' : '+' + n.toLocaleString('ru-RU');
    const rows = [
      ['Подарки', `${result.giftsCollected}/${result.totalGifts}`, points(b?.gifts)],
      ['Трюки / рейлы', b ? `${b.tricksCount} / ${b.railsCount}` : '—', points(b?.tricks)],
      ['Время', formatTime(result.timeSeconds), ''],
      ['Макс. скорость', Math.round(result.maxSpeedKmh) + ' км/ч', ''],
      ['Скорость и бонусы', '', points(b?.speed)],
      [result.wipeouts ? 'Падения' : 'Чистый спуск', result.wipeouts || '', points(b?.cleanBonus)],
    ];
    this.finishStatsEl.innerHTML = rows.map(([label, value, score]) =>
      `<div><span>${label}</span><b>${value}</b><strong>${score}</strong></div>`).join('') +
      '<div class="delivery-total">Итоговый счёт <output>0</output></div>';
    const output = this.finishStatsEl.querySelector('output')!;
    cancelAnimationFrame(this.totalFrame);
    const start = performance.now();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const count = (now: number) => {
      const t = reduced ? 1 : Math.min(1, Math.max(0, now - start) / 850);
      output.value = Math.round(result.score * (1 - (1 - t) ** 3)).toLocaleString('ru-RU');
      if (t < 1) this.totalFrame = requestAnimationFrame(count);
    };
    count(start);
    this.renderFinishMedal(result);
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
        ? { name: 'бронзы', score: th.bronze }
        : medal === 'bronze'
          ? { name: 'серебра', score: th.silver }
          : medal === 'silver'
            ? { name: 'золота', score: th.gold }
            : null;
    const earned =
      medal === 'none' ? 'Пока без медали' : `${MEDAL_META[medal].icon} ${MEDAL_META[medal].label}`;
    const delta = next ? ` · До ${next.name}: ${(next.score - result.score).toLocaleString('ru-RU')}` : '';
    this.finishMedalEl.textContent = earned + delta;
  }

  public showTrickPopup(text: string): void {
    // The first successful move replaces the riding tutorial in the same HUD area.
    if (this.shownHint === 'riding') this.closeHint();
    this.trickPopupEl.textContent = text;
    this.trickPopupEl.classList.remove('alpine-hidden', 'fade-out');
    this.trickPopupEl.classList.remove('pop');
    void this.trickPopupEl.offsetWidth;
    this.trickPopupEl.classList.add('pop');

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
    this.calloutEl.textContent = text;
    this.calloutEl.className = `alpine-callout ${side}`;
    void this.calloutEl.offsetWidth;
    this.calloutEl.classList.add('pop');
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
    cancelAnimationFrame(this.totalFrame);
    this.coverObserver?.disconnect();
    this.touchControls?.dispose();
    this.touchControls = null;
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
        ${FULLSCREEN_BUTTON}

        <div class="ny-menu-layout">
          <div class="ny-menu-column">
            <header class="ny-menu-header">
              <div class="ny-eyebrow">
                <svg aria-hidden="true" viewBox="0 0 32 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
                  <path d="M1 15 11 2l10 13H1Zm16-6 5-6 9 12H21M7 8l4 2 3-3"/>
                </svg>
                Зимнее приключение
              </div>
              <h1 class="ny-title">Альпы <span>Рудольфа</span></h1>
            </header>

            <nav class="ny-menu-nav" aria-label="Меню запуска">
              <button type="button" class="ny-menu-btn ny-btn-primary" data-action="continue-game" data-menu-item="0">
                <span class="ny-btn-main">
                  <span class="ny-btn-title">Продолжить</span>
                  <span class="ny-btn-meta" data-role="continue-meta">Пока нет сохранения</span>
                </span>
                <span class="ny-btn-arrow" aria-hidden="true">▶</span>
              </button>

              <button type="button" class="ny-menu-btn ny-btn-glass" data-action="new-game" data-menu-item="1">
                <span class="ny-btn-main">
                  <span class="ny-btn-title">Новая игра</span>
                  <span class="ny-btn-meta">Начать в шале</span>
                </span>
                <span class="ny-btn-arrow" aria-hidden="true">＋</span>
              </button>

              <button type="button" class="ny-menu-btn ny-btn-glass" data-action="open-leaderboard" data-menu-item="2">
                <span class="ny-btn-main">
                  <span class="ny-btn-title">Рейтинг</span>
                  <span class="ny-btn-meta">Рекорды трасс</span>
                </span>
                <span class="ny-btn-arrow" aria-hidden="true">★</span>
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
                <summary class="ny-settings-summary" data-menu-item="3">Настройки</summary>
                ${renderSettingsPanel()}
              </details>

              <button type="button" class="ny-menu-btn ny-btn-glass alpine-hidden" data-action="quit-app" data-menu-item="4">
                <span class="ny-btn-main">
                  <span class="ny-btn-title">Выйти из игры</span>
                  <span class="ny-btn-meta">Закрыть программу</span>
                </span>
                <span class="ny-btn-arrow" aria-hidden="true">✕</span>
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

      <!-- Chalet / Yard HUD -->
      <div class="alpine-hidden" data-role="chalet-hud">
        <div class="alpine-hud-top">
          <div class="alpine-location-block">
            <div class="alpine-glass-pill">
              <span class="alpine-dot"></span>
              <span class="alpine-location-name" data-role="location-label">Шале Рудольфа</span>
            </div>
            <div class="alpine-controls-hint">
              WASD — ходьба · Мышь — обзор · E — действие · Пробел — снежки во дворе · 1/2/3 — погода
            </div>
          </div>

          <div class="alpine-top-right alpine-hud-interactive">
            <div class="alpine-weather-group" role="group" aria-label="Погода">
              <button type="button" class="alpine-weather-btn" data-weather="sun">Солнце</button>
              <button type="button" class="alpine-weather-btn active" data-weather="snow">Снег</button>
              <button type="button" class="alpine-weather-btn" data-weather="blizzard">Метель</button>
            </div>
            <button type="button" class="alpine-icon-btn" data-action="next-chalet-track" title="Сменить мелодию" aria-label="Сменить мелодию">♪</button>
            <button type="button" class="alpine-icon-btn" data-action="toggle-mute" title="Выключить звук (M)">🔊</button>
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
                <span class="alpine-metric-label">Счёт</span>
                <span class="alpine-metric-value" data-role="score-val">0</span>
              </div>
              <div class="alpine-metric">
                <span class="alpine-metric-label">Подарки</span>
                <span class="alpine-metric-value" data-role="gifts-val">0 / 0</span>
              </div>
            </div>
            <div class="alpine-combo-badge alpine-hidden" data-role="combo-badge">
              <span class="alpine-combo-text" data-role="combo-text">×1.25</span>
              <div class="alpine-combo-bar-track">
                <div class="alpine-combo-bar-fill" data-role="combo-fill"></div>
              </div>
            </div>
          </div>

          <div class="alpine-top-right alpine-hud-interactive">
            <div class="alpine-glass-pill alpine-ride-weather">
              <span class="alpine-location-name" data-role="ride-weather">Снег</span>
            </div>
            <button type="button" class="alpine-icon-btn" data-action="toggle-mute" title="Выключить звук (M)">🔊</button>
            ${FULLSCREEN_BUTTON}
          </div>
        </div>

        <div class="alpine-progress-wrap">
          <div class="alpine-progress-header">
            <div class="alpine-progress-title-group">
              <span class="alpine-diff-dot" data-role="progress-diff-dot" style="background:#34d399;color:#34d399"></span>
              <span class="alpine-progress-track-name" data-role="progress-track">Sunnegga Glacier</span>
            </div>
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
          <div class="alpine-speedo-meta">
            <span data-role="gear-tag">Лыжи</span>
            <span class="alpine-surface-tag packed" data-role="surface-tag">Укатанный снег</span>
          </div>
        </div>

        <div class="alpine-ride-bottom">
          <div class="alpine-alert-banner alpine-hidden" data-role="alert-banner"></div>
          <div class="alpine-ride-hints">
            A/D — карвинг · W — стойка · S — тормоз · Пробел — прыжок · 2× Пробел — сальто · A/D в воздухе — 360° · Пробел в воздухе — грэб · [R] На трассу · [Esc] Пауза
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

      <!-- 2-Step Astro Bot PS5 Modal: Step 1 Gear Slider -> Step 2 Track Slider -->
      <div class="alpine-modal-backdrop alpine-hidden" data-role="gear-modal">
        <div class="alpine-modal gs-modal" role="dialog" aria-label="Выбор снаряжения и трассы">
          <div class="gs-header">
            <div class="gs-header-left">
              <div class="gs-stepper" role="tablist" aria-label="Этапы выбора">
                <button type="button" class="gs-step-pill active" data-step-tab="gear" role="tab" aria-selected="true">
                  <span class="gs-step-num">1</span>
                  <span data-role="step-gear-label">Снаряжение</span>
                </button>
                <span class="gs-step-sep" aria-hidden="true">›</span>
                <button type="button" class="gs-step-pill" data-step-tab="tracks" role="tab" aria-selected="false">
                  <span class="gs-step-num">2</span>
                  <span>Трассы</span>
                </button>
              </div>
              <span class="gs-trophies" data-role="trophy-count">🏆 0 / ${TRACK_LIST.length * 3}</span>
            </div>
            <button type="button" class="alpine-icon-btn" data-action="close-gear" aria-label="Закрыть выбор" title="Закрыть (Esc)">✕</button>
          </div>

          <div class="gs-body gs-wizard-body">
            <!-- Step 1: Large Swipeable Astro Bot PS5 Gear Slider -->
            <section class="gs-step-pane gs-gear-step" data-role="gear-step" aria-label="Выбор снаряжения">
              <div class="gs-step-bar">
                <span class="gs-step-heading">Листай снаряжение и смотри характеристики</span>
                <span class="gs-slide-counter" data-role="gear-counter">1 / ${GEAR_ORDER.length}</span>
              </div>
              <div class="gs-slider-shell">
                <button type="button" class="gs-slider-arrow prev" data-action="gear-prev" aria-label="Предыдущее снаряжение">‹</button>
                <div class="gs-gear-slider" data-role="gear-slider">
                  ${GEAR_ORDER.map((g) => {
                    const m = GEAR_META[g];
                    return `
                      <div class="gs-gear-slide ${g === 'ski' ? 'selected' : ''}" data-gear-slide="${g}" role="button" tabindex="0">
                        <div class="gs-gear-visual">
                          <div class="gs-gear-emblem" aria-hidden="true">
                            <span class="gs-gear-emblem-icon">${m.icon}</span>
                            <span class="gs-gear-emblem-name">${m.short}</span>
                          </div>
                          <div class="gs-gear-stage-slot" data-gear-stage-slot="${g}"></div>
                          <span class="gs-stage-hint">↻ Крути 3D-модель</span>
                        </div>
                        <div class="gs-gear-details">
                          <div class="gs-gear-head">
                            <h3 class="gs-gear-card-title">${m.title}</h3>
                            <span class="alpine-badge ${m.badgeClass}">${m.badge}</span>
                          </div>
                          <p class="gs-gear-card-desc">${m.desc}</p>
                          <div class="gs-traits-grid">
                            <div class="gs-trait">
                              <div class="gs-trait-head"><span>Карвинг</span><span class="gs-trait-val">${m.carve}%</span></div>
                              <div class="alpine-trait-bar"><div class="alpine-trait-fill" style="width:${m.carve}%"></div></div>
                            </div>
                            <div class="gs-trait">
                              <div class="gs-trait-head"><span>Занос</span><span class="gs-trait-val">${m.drift}%</span></div>
                              <div class="alpine-trait-bar"><div class="alpine-trait-fill" style="width:${m.drift}%"></div></div>
                            </div>
                            <div class="gs-trait">
                              <div class="gs-trait-head"><span>Торможение</span><span class="gs-trait-val">${m.brake}%</span></div>
                              <div class="alpine-trait-bar"><div class="alpine-trait-fill" style="width:${m.brake}%"></div></div>
                            </div>
                            <div class="gs-trait">
                              <div class="gs-trait-head"><span>Скорость</span><span class="gs-trait-val">${m.speed}%</span></div>
                              <div class="alpine-trait-bar"><div class="alpine-trait-fill" style="width:${m.speed}%"></div></div>
                            </div>
                          </div>
                          <div class="gs-gear-trick-pill">${m.trickHint}</div>
                        </div>
                      </div>`;
                  }).join('')}
                </div>
                <button type="button" class="gs-slider-arrow next" data-action="gear-next" aria-label="Следующее снаряжение">›</button>
              </div>
              <div class="gs-slider-dots" data-role="gear-dots" aria-label="Навигация по снаряжению">
                ${GEAR_ORDER.map(
                  (g, idx) =>
                    `<button type="button" class="gs-dot ${g === 'ski' ? 'active' : ''}" data-dot-gear="${g}" aria-label="${GEAR_META[g].title} (${idx + 1}/${GEAR_ORDER.length})"></button>`,
                ).join('')}
              </div>
            </section>

            <!-- Step 2: Full-Width Astro Bot PS5 Hero Track Slider -->
            <section class="gs-step-pane gs-tracks-pane alpine-hidden" data-role="tracks-step" aria-label="Выбор трассы">
              <div class="gs-tracks-bar">
                <div class="gs-diff-tabs" role="tablist" aria-label="Сложность трасс">
                  <button type="button" class="gs-diff-tab active" data-diff-filter="all">Все (${TRACK_LIST.length})</button>
                  <button type="button" class="gs-diff-tab" data-diff-filter="Green">
                    <span class="alpine-diff-dot" style="background:#00c48c;color:#00c48c"></span>Зелёные
                  </button>
                  <button type="button" class="gs-diff-tab" data-diff-filter="Blue">
                    <span class="alpine-diff-dot" style="background:#0088ff;color:#0088ff"></span>Синие
                  </button>
                  <button type="button" class="gs-diff-tab" data-diff-filter="Red">
                    <span class="alpine-diff-dot" style="background:#ff4757;color:#ff4757"></span>Красные
                  </button>
                  <button type="button" class="gs-diff-tab" data-diff-filter="Black">
                    <span class="alpine-diff-dot" style="background:#9333ea;color:#9333ea"></span>Чёрные ⚡
                  </button>
                </div>
                <span class="gs-slide-counter" data-role="slide-counter">1 / ${TRACK_LIST.length}</span>
              </div>
              <div class="gs-slider-shell">
                <button type="button" class="gs-slider-arrow prev" data-action="track-prev" aria-label="Предыдущая трасса">‹</button>
                <div class="gs-track-grid gs-track-slider" data-role="track-grid"></div>
                <button type="button" class="gs-slider-arrow next" data-action="track-next" aria-label="Следующая трасса">›</button>
              </div>
              <div class="gs-slider-dots" data-role="slider-dots" aria-label="Навигация по трассам"></div>
            </section>
          </div>

          <div class="gs-footer">
            <div class="gs-summary" data-role="selection-summary">⛷ Лыжи Alpine ACE · Точный карвинг</div>
            <div class="gs-footer-actions">
              <button type="button" class="alpine-btn alpine-btn-secondary" data-action="close-gear" data-role="footer-close-gear">Назад во двор</button>
              <button type="button" class="alpine-btn alpine-btn-secondary alpine-hidden" data-action="back-to-gear" data-role="footer-back-gear">← Снаряжение${keyHint('Backspace')}</button>
              <button type="button" class="alpine-btn alpine-btn-primary" data-action="next-to-tracks" data-role="footer-next-tracks">Выбрать трассу →${keyHint('Enter / Пробел')}</button>
              <button type="button" class="alpine-btn alpine-btn-primary alpine-hidden" data-action="start-run" data-role="footer-start-run">На старт!${keyHint('Enter / Пробел')}</button>
            </div>
          </div>
        </div>
      </div>

      <!-- Pause Mini Modal -->
      <div class="alpine-modal-backdrop alpine-hidden" data-role="pause-modal">
        <div class="alpine-modal alpine-modal-sm" role="dialog" aria-label="Пауза">
          <div class="alpine-modal-header">
            <div>
              <div class="alpine-eyebrow">Пауза</div>
              <h2 class="alpine-modal-title">Спуск приостановлен</h2>
            </div>
            <button type="button" class="alpine-icon-btn" data-action="resume-run" aria-label="Продолжить спуск" title="Продолжить спуск (Esc)">✕</button>
          </div>
          ${renderSettingsPanel()}
          ${renderRunActions(true)}
        </div>
      </div>

      <button class="delivery-skip alpine-hidden" data-role="finish-skip">Пропустить ››</button>
      <div class="alpine-modal-backdrop alpine-hidden" data-role="finish-modal">
        <section class="delivery-card" role="dialog" aria-modal="true" aria-label="Отчёт о доставке">
          <header>
            <div><h2>Отчёт о доставке</h2><div data-role="finish-subtitle"></div></div>
            <div class="delivery-stamp"><b data-role="finish-title"></b>
              <span data-role="finish-record">★ Новый рекорд!</span></div>
            <button data-action="return-chalet" aria-label="Закрыть и вернуться в шале">×</button>
          </header>
          <div class="delivery-body">
            <div class="delivery-map">
              <div data-role="finish-route"></div>
              <div class="delivery-key"><span>● Подарки</span><span>★ Трюки</span><span>✕ Падения</span><span>ϟ Пик</span></div>
              <div data-role="finish-medal"></div>
            </div>
            <div data-role="finish-stats"></div>
          </div>
          <footer>
            <button data-action="return-chalet">В шале</button>
            <button data-action="open-gear-select">Снаряжение / трасса</button>
            <button data-action="retry-run">Ещё раз</button>
            <button data-action="next-track">Следующая трасса →</button>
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
    this.progressDiffDotEl = this.q('[data-role="progress-diff-dot"]');
    this.progressTrackEl = this.q('[data-role="progress-track"]');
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
    this.gearStepSectionEl = this.q('[data-role="gear-step"]');
    this.tracksStepSectionEl = this.q('[data-role="tracks-step"]');
    this.stepGearTabEl = this.q<HTMLButtonElement>('[data-step-tab="gear"]');
    this.stepTracksTabEl = this.q<HTMLButtonElement>('[data-step-tab="tracks"]');
    this.gearSliderEl = this.q('[data-role="gear-slider"]');
    this.gearDotsEl = this.q('[data-role="gear-dots"]');
    this.gearCounterEl = this.q('[data-role="gear-counter"]');
    this.footerCloseBtnEl = this.q<HTMLButtonElement>('[data-role="footer-close-gear"]');
    this.footerBackGearBtnEl = this.q<HTMLButtonElement>('[data-role="footer-back-gear"]');
    this.footerNextTracksBtnEl = this.q<HTMLButtonElement>('[data-role="footer-next-tracks"]');
    this.footerStartBtnEl = this.q<HTMLButtonElement>('[data-role="footer-start-run"]');
    this.selectionSummaryEl = this.q('[data-role="selection-summary"]');
    this.trophyCountEl = this.q('[data-role="trophy-count"]');
    this.finishMedalEl = this.q('[data-role="finish-medal"]');
    this.trackDiffFilterBtns = Array.from(
      this.root.querySelectorAll<HTMLButtonElement>('[data-diff-filter]'),
    );
    this.trackGridEl = this.q('[data-role="track-grid"]');
    this.sliderDotsEl = this.q('[data-role="slider-dots"]');
    this.slideCounterEl = this.q('[data-role="slide-counter"]');

    // Create single reusable live 3D gear showcase mounted inside the currently centered gear card
    this.gearStageEl = document.createElement('div');
    this.gearStageEl.className = 'gs-stage';
    const initialSlot = this.gearSliderEl.querySelector<HTMLElement>('[data-gear-stage-slot="ski"]');
    initialSlot?.appendChild(this.gearStageEl);

    try {
      this.gearPreview3D = new GearPreview3D(this.gearStageEl);
    } catch {
      this.gearPreview3D = null;
    }

    this.finishModalEl = this.q('[data-role="finish-modal"]');
    this.finishRecordBadgeEl = this.q('[data-role="finish-record"]');
    this.finishTitleEl = this.q('[data-role="finish-title"]');
    this.finishSubtitleEl = this.q('[data-role="finish-subtitle"]');
    this.finishStatsEl = this.q('[data-role="finish-stats"]');

    this.pauseModalEl = this.q('[data-role="pause-modal"]');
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

    if (canGoFullscreen()) {
      this.root.querySelectorAll('[data-action="toggle-fullscreen"]').forEach((btn) => {
        btn.classList.remove('alpine-hidden');
        btn.addEventListener('click', () => toggleFullscreen());
      });
      document.addEventListener('fullscreenchange', this.syncFullscreenButtons);
    }

    this.stepGearTabEl.addEventListener('click', () => this.setGearStep('gear'));
    this.stepTracksTabEl.addEventListener('click', () => this.setGearStep('tracks'));
    this.footerNextTracksBtnEl.addEventListener('click', () => this.setGearStep('tracks'));
    this.footerBackGearBtnEl.addEventListener('click', () => this.setGearStep('gear'));

    this.q('[data-action="gear-prev"]').addEventListener('click', () => this.stepGearSlide(-1));
    this.q('[data-action="gear-next"]').addEventListener('click', () => this.stepGearSlide(1));
    this.gearSliderEl.querySelectorAll<HTMLElement>('[data-gear-slide]').forEach((slide) => {
      slide.addEventListener('click', () => {
        const g = slide.dataset.gearSlide as GearType;
        this.selectGear(g, 'smooth');
      });
    });
    this.gearDotsEl.querySelectorAll<HTMLButtonElement>('[data-dot-gear]').forEach((dot) => {
      dot.addEventListener('click', () => {
        const g = dot.dataset.dotGear as GearType;
        this.selectGear(g, 'smooth');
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
        this.trackDiffFilterBtns.forEach((b) => b.classList.toggle('active', b === btn));
        this.renderTrackCards(true);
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

    this.root.querySelectorAll('[data-action="close-gear"]').forEach((el) => {
      el.addEventListener('click', () => this.closeGearSelect());
    });

    this.q('[data-action="start-run"]').addEventListener('click', () => {
      this.triggerStartRunFromUI();
    });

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

    this.bindSettingsPanels();
    this.q('[data-action="next-chalet-track"]').addEventListener('click', () => {
      const ids = Object.keys(CHALET_TRACKS) as GameSettings['chaletTrack'][];
      const next = ids[(ids.indexOf(this.settings.chaletTrack) + 1) % ids.length];
      this.changeSettings({ chaletTrack: next }, true);
      this.showToast(`♪ ${CHALET_TRACKS[next].title}`);
    });
    this.renderTrackCards();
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
    this.syncSettingsPanels();
  }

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
    }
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

  public setRunLoading(loading: boolean): void {
    this.runLoading = loading;
    this.footerStartBtnEl.disabled = loading;
    this.footerStartBtnEl.innerHTML = loading
      ? 'Загрузка трассы…'
      : 'На старт!' + keyHint('Enter / Пробел');
  }

  private triggerStartRunFromUI(): void {
    if (this.runLoading) return;
    this.callbacks.onStartRun(this.selectedTrackId, this.selectedGear);
  }

  private readonly handleMenuKeydown = (ev: KeyboardEvent): void => {
    if (this.finishCinematic && (ev.code === 'Space' || ev.key === 'Enter')) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (!ev.repeat) this.callbacks.onSkipFinish();
      return;
    }
    if (this.started && this.currentMode === 'GEAR_SELECT') {
      if (ev.key === 'Escape') {
        if (this.pausedGearOrigin) {
          // Consume Escape before the game input handler resumes the run.
          ev.preventDefault();
          ev.stopImmediatePropagation();
          this.closeGearSelect();
        }
      } else if (ev.key === 'ArrowLeft' || ev.code === 'KeyA') {
        ev.preventDefault();
        if (this.gearStep === 'gear') this.stepGearSlide(-1);
        else this.stepTrackSlide(-1);
      } else if (ev.key === 'ArrowRight' || ev.code === 'KeyD') {
        ev.preventDefault();
        if (this.gearStep === 'gear') this.stepGearSlide(1);
        else this.stepTrackSlide(1);
      } else if (ev.key === 'Backspace' && this.gearStep === 'tracks') {
        ev.preventDefault();
        this.setGearStep('gear');
      } else if ((ev.key === 'Enter' || ev.code === 'Space') && !ev.repeat) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (this.gearStep === 'gear') {
          this.setGearStep('tracks');
        } else {
          this.triggerStartRunFromUI();
        }
      }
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
    this.continueBtnEl.classList.toggle('ny-btn-primary', hasSave);
    this.continueBtnEl.classList.toggle('ny-btn-glass', !hasSave);
    this.continueBtnEl.classList.toggle('ny-btn-disabled', !hasSave);

    this.newGameBtnEl.classList.toggle('ny-btn-primary', !hasSave);
    this.newGameBtnEl.classList.toggle('ny-btn-glass', hasSave);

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

  private setGearStep(step: 'gear' | 'tracks'): void {
    this.clearSliderScrollTimers();
    this.gearStep = step;
    this.syncGearStepUI(true);
    if (step === 'tracks') {
      this.renderTrackCards(true);
    }
    this.gearPreview3D?.setActive(this.started && this.currentMode === 'GEAR_SELECT' && step === 'gear');
  }

  private syncGearStepUI(snapInstant = false): void {
    const isGear = this.gearStep === 'gear';
    this.gearStepSectionEl.classList.toggle('alpine-hidden', !isGear);
    this.tracksStepSectionEl.classList.toggle('alpine-hidden', isGear);
    if (isGear) this.coverObserver?.disconnect();

    this.stepGearTabEl.classList.toggle('active', isGear);
    this.stepGearTabEl.classList.toggle('done', !isGear);
    this.stepGearTabEl.setAttribute('aria-selected', String(isGear));
    this.stepTracksTabEl.classList.toggle('active', !isGear);
    this.stepTracksTabEl.setAttribute('aria-selected', String(!isGear));

    const gearLabelEl = this.stepGearTabEl.querySelector<HTMLElement>('[data-role="step-gear-label"]');
    if (gearLabelEl) {
      gearLabelEl.textContent = isGear ? 'Снаряжение' : `✓ ${GEAR_META[this.selectedGear].short}`;
    }

    this.footerCloseBtnEl.classList.toggle('alpine-hidden', !isGear);
    this.footerBackGearBtnEl.classList.toggle('alpine-hidden', isGear);
    this.footerNextTracksBtnEl.classList.toggle('alpine-hidden', !isGear);
    this.footerStartBtnEl.classList.toggle('alpine-hidden', isGear);

    this.syncGearSliderChrome();
    if (isGear) {
      requestAnimationFrame(() => {
        this.scrollSelectedGearIntoView(snapInstant ? 'auto' : 'smooth');
        this.mountGearStageIntoSelected();
      });
    } else {
      requestAnimationFrame(() => {
        this.scrollSelectedCardIntoView(snapInstant ? 'auto' : 'smooth');
      });
    }
    this.updateSelectionSummary();
  }

  private selectGear(gear: GearType, behavior: ScrollBehavior = 'smooth'): void {
    this.selectedGear = gear;
    this.gearPreview3D?.setGear(gear);
    this.syncGearSliderChrome();
    this.mountGearStageIntoSelected();
    this.scrollSelectedGearIntoView(behavior);
    this.updateSelectionSummary();
  }

  private stepGearSlide(delta: -1 | 1): void {
    const idx = Math.max(0, GEAR_ORDER.indexOf(this.selectedGear));
    const nextIdx = (idx + delta + GEAR_ORDER.length) % GEAR_ORDER.length;
    this.selectGear(GEAR_ORDER[nextIdx], 'smooth');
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
      this.gearPreview3D?.setGear(closest);
      this.syncGearSliderChrome();
      this.mountGearStageIntoSelected();
      this.updateSelectionSummary();
    }
  }

  private mountGearStageIntoSelected(): void {
    const slot = this.gearSliderEl.querySelector<HTMLElement>(`[data-gear-stage-slot="${this.selectedGear}"]`);
    if (slot && this.gearStageEl.parentElement !== slot) {
      slot.appendChild(this.gearStageEl);
    }
  }

  private syncGearSliderChrome(): void {
    const idx = Math.max(0, GEAR_ORDER.indexOf(this.selectedGear));
    if (this.gearCounterEl) {
      this.gearCounterEl.textContent = `${idx + 1} / ${GEAR_ORDER.length}`;
    }
    this.gearSliderEl.querySelectorAll<HTMLElement>('[data-gear-slide]').forEach((el) => {
      el.classList.toggle('selected', el.dataset.gearSlide === this.selectedGear);
    });
    this.gearDotsEl.querySelectorAll<HTMLElement>('[data-dot-gear]').forEach((dot) => {
      dot.classList.toggle('active', dot.dataset.dotGear === this.selectedGear);
    });
  }

  private updateSelectionSummary(): void {
    const track = this.tracks.find((t) => t.id === this.selectedTrackId) ?? this.tracks[0];
    const gear = GEAR_META[this.selectedGear];
    if (!this.selectionSummaryEl) return;
    if (this.gearStep === 'gear') {
      this.selectionSummaryEl.textContent = `${gear.icon} ${gear.title} · ${gear.badge}`;
    } else if (track) {
      this.selectionSummaryEl.textContent = `${gear.icon} ${gear.title} · ${track.name} · ${track.length} м`;
    }
  }

  private renderTrackCards(snapInstant = false): void {
    const bestScore = (id: TrackId) => this.recordProvider?.getBestScore(id) ?? 0;
    const maxTrophies = this.tracks.length * 3;
    this.trophyCountEl.textContent = `🏆 ${countTrophies(bestScore)} / ${maxTrophies}`;
    const visibleTracks =
      this.trackDiffFilter === 'all'
        ? this.tracks
        : this.tracks.filter((t) => t.difficulty === this.trackDiffFilter);

    this.visibleTrackIds = visibleTracks.map((t) => t.id);
    if (visibleTracks.length > 0 && !this.visibleTrackIds.includes(this.selectedTrackId)) {
      this.selectedTrackId = visibleTracks[0].id;
    }

    this.trackGridEl.dataset.count = String(visibleTracks.length);
    this.trackGridEl.innerHTML = visibleTracks
      .map((t) => {
        const diff = DIFFICULTY_INFO[t.difficulty];
        const def = this.trackDefMap.get(t.id);
        const rec = this.recordProvider?.getBestRecord(t.id, this.selectedGear) ?? null;
        const hasTunnel = (def?.tunnels?.length ?? 0) > 0;
        const jumpCount = def?.jumps?.length ?? 0;
        const thumbSvg = renderTrackThumbSvg(def, t.difficulty, t.defaultWeather);
        const medal = def ? getMedal(bestScore(t.id), getMedalThresholds(def)) : 'none';
        const medalHtml =
          medal === 'none'
            ? ''
            : `<span class="gs-track-medal" role="img" aria-label="Медаль: ${MEDAL_META[medal].label}" title="${MEDAL_META[medal].label}">${MEDAL_META[medal].icon}</span>`;
        const recordHtml = rec
          ? `<span class="gs-track-rec">★ ${rec.bestScore.toLocaleString('ru-RU')}</span>`
          : '';

        return `
          <button type="button" class="gs-track-card ${t.id === this.selectedTrackId ? 'selected' : ''}" data-track-id="${t.id}" data-difficulty="${t.difficulty}">
            <div class="gs-track-hero">
              <img class="gs-track-cover" data-cover="${t.id}" alt="" decoding="async" draggable="false">
              <span class="gs-route-badge">${thumbSvg}</span>
              <div class="gs-hero-badges">
                <span class="gs-diff-pill diff-${t.difficulty.toLowerCase()}">
                  <span class="alpine-diff-dot" style="background:${diff.dotColor};color:${diff.dotColor}"></span>
                  ${diff.label}
                </span>
                <div class="gs-hero-right-badges">
                  ${medalHtml}
                  ${recordHtml}
                </div>
              </div>
            </div>
            <div class="gs-track-info">
              <div class="gs-track-top">
                <span class="gs-track-name">${t.name}</span>
              </div>
              ${t.inspiration ? `<div class="gs-track-loc">📍 ${t.inspiration}</div>` : ''}
              <p class="gs-track-sub">${t.subtitle}</p>
              <div class="gs-track-metrics">
                <span class="gs-chip">📏 ${t.length} м</span>
                <span class="gs-chip">⬇ ${t.verticalDrop} м</span>
                <span class="gs-chip" aria-label="${WEATHER_LABELS[t.defaultWeather]}">${WEATHER_ICONS[t.defaultWeather]}<span class="gs-chip-detail"> ${WEATHER_LABELS[t.defaultWeather]}</span></span>
                ${jumpCount > 0 ? `<span class="gs-chip" aria-label="Трамплины: ${jumpCount}">🛫 ${jumpCount}<span class="gs-chip-detail"> трампл.</span></span>` : ''}
                ${hasTunnel ? '<span class="gs-chip gs-chip-tunnel" aria-label="Тоннель">⛰<span class="gs-chip-detail"> Тоннель</span></span>' : ''}
              </div>
            </div>
          </button>`;
      })
      .join('');

    this.sliderDotsEl.innerHTML = visibleTracks
      .map(
        (t, idx) =>
          `<button type="button" class="gs-dot ${t.id === this.selectedTrackId ? 'active' : ''}" data-dot-track="${t.id}" aria-label="${t.name} (${idx + 1}/${visibleTracks.length})"></button>`,
      )
      .join('');

    this.trackGridEl.querySelectorAll<HTMLButtonElement>('[data-track-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.trackId as TrackId;
        this.selectTrackInSlider(id, 'smooth');
      });
    });

    this.sliderDotsEl.querySelectorAll<HTMLButtonElement>('[data-dot-track]').forEach((dot) => {
      dot.addEventListener('click', () => {
        const id = dot.dataset.dotTrack as TrackId;
        this.selectTrackInSlider(id, 'smooth');
      });
    });

    this.syncSliderChrome();
    requestAnimationFrame(() => {
      this.scrollSelectedCardIntoView(snapInstant ? 'auto' : 'smooth');
    });
  }

  private selectTrackInSlider(id: TrackId, behavior: ScrollBehavior = 'smooth'): void {
    this.selectedTrackId = id;
    this.syncSliderChrome();
    this.scrollSelectedCardIntoView(behavior);
  }

  private stepTrackSlide(delta: -1 | 1): void {
    if (this.visibleTrackIds.length === 0) return;
    const idx = Math.max(0, this.visibleTrackIds.indexOf(this.selectedTrackId));
    const nextIdx = (idx + delta + this.visibleTrackIds.length) % this.visibleTrackIds.length;
    this.selectTrackInSlider(this.visibleTrackIds[nextIdx], 'smooth');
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
      this.syncSliderChrome();
    }
  }

  private hydrateVisibleTrackCovers(): void {
    this.coverObserver?.disconnect();
    this.coverObserver = undefined;
    if (this.gearStep !== 'tracks' || !this.trackGridEl.getClientRects().length) return;

    const paint = (img: HTMLImageElement) => {
      if (img.hasAttribute('src')) return;
      const track = this.trackDefMap.get(img.dataset.cover as TrackId);
      if (track) img.src = trackCover(track);
    };
    if (typeof IntersectionObserver !== 'undefined') {
      this.coverObserver = new IntersectionObserver((entries, observer) => {
        if (observer !== this.coverObserver || this.gearStep !== 'tracks' || this.currentMode !== 'GEAR_SELECT') return;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          paint(entry.target as HTMLImageElement);
          observer.unobserve(entry.target);
        }
      }, { root: this.trackGridEl, rootMargin: '0px 55%' });
    }

    // WebView can miss the first intersection when the track panel becomes visible.
    const selectedIdx = this.visibleTrackIds.indexOf(this.selectedTrackId);
    this.trackGridEl.querySelectorAll<HTMLImageElement>('[data-cover]').forEach((img, idx) => {
      if (img.hasAttribute('src')) return;
      const nearby = selectedIdx < 0 ? idx < 3 : Math.abs(idx - selectedIdx) <= 1;
      if (nearby || !this.coverObserver) paint(img);
      else this.coverObserver.observe(img);
    });
  }

  private syncSliderChrome(): void {
    this.hydrateVisibleTrackCovers();
    const idx = Math.max(0, this.visibleTrackIds.indexOf(this.selectedTrackId));
    const total = this.visibleTrackIds.length;
    if (this.slideCounterEl) {
      this.slideCounterEl.textContent = total > 0 ? `${idx + 1} / ${total}` : '0 / 0';
    }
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
    this.gearModalEl.classList.toggle('alpine-hidden', !showGearModal);
    if (!showGearModal) this.coverObserver?.disconnect();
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
    const copy = HINT_COPY[context];
    this.hintTextEl.textContent = isTouchDevice() ? copy.touch : copy.keyboard;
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
