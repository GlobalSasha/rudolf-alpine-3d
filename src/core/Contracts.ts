// Shared strict contracts for Rudolf's Alpine 3D MVP
// Single source of truth used by Physics (Astra 6.3 High), World/Render, Player, Gameplay, Audio, and UI.

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type GameMode =
  | 'CHALET'
  | 'YARD'
  | 'GEAR_SELECT'
  | 'COUNTDOWN'
  | 'RIDING'
  | 'WIPEOUT'
  | 'RECOVERY'
  | 'FINISH';

export type GearType = 'ski' | 'snowboard' | 'sled' | 'saucer';

export type WeatherKind = 'sun' | 'snow' | 'blizzard';

export type SnowType = 'packed' | 'powder' | 'ice';

export type TrackId =
  | 'sunnegga'
  | 'arlberg'
  | 'streif'
  | 'matterhorn'
  | 'eiger'
  | 'vallee_blanche'
  | 'bellunese'
  | 'saslong'
  | 'lauberhorn'
  | 'le_tunnel'
  | 'mausefalle'
  | 'bellevarde'
  | 'aiguille_midi'
  | 'starspire'
  | 'golden_valley'
  | 'taiga_glade'
  | 'cloud_freeride'
  | 'aurora_night';

export type FlipKind =
  | 'none' | 'backflip' | 'frontflip' | 'misty'
  | 'barrel'      // roll around the travel axis (snowboard, sled, saucer)
  | 'loop'        // sled loop-the-loop
  | 'corkscrew';  // saucer flip that also twists around its own axis

export type GrabKind = 'none' | 'mute' | 'indy' | 'method' | 'tail' | 'superman' | 'hands_up';

export interface WeatherState {
  kind: WeatherKind;
  sunIntensity: number;     // 0.18 .. 1.0
  snowfall: number;         // 0.0 .. 1.0
  fogDensity: number;       // 0.0005 .. 0.012
  wind: Vec3;               // m/s world-space wind vector
  sparkleStrength: number;  // 0.0 .. 1.0
  skyTopHex: number;
  skyHorizonHex: number;
  sunColorHex: number;
  ambientColorHex: number;
}

export interface SurfaceSample {
  height: number;
  normal: Vec3;
  /** Signed vertical curvature along forward slope (negative = convex crest / jump lip) */
  curvature: number;
  /** Second derivatives Hxx, Hxz, Hzz for normal-load launch calculation */
  hxx: number;
  hxz: number;
  hzz: number;
  snowType: SnowType;
  distanceToCenter: number;
  trackHalfWidth: number;
  /** 0 at start, 1 at finish */
  progress: number;
  /** Centerline X at this Z */
  centerX: number;
}

export interface ObstacleCollider {
  id: string;
  kind: 'tree' | 'rock' | 'gate_post';
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
}

export interface GiftItem {
  id: string;
  x: number;
  y: number;
  z: number;
  golden: boolean;
  collected: boolean;
  points: number;
}

export interface TrackJump {
  zStart: number;
  zPeak: number;
  zEnd: number;
  xOffset: number;
  width: number;
  height: number;
}

/** Big kicker that adds `pop` m/s along the snow normal at takeoff. */
export interface MegaJump extends TrackJump {
  pop: number;
}

export type HatId = 'classic' | 'santa_gold' | 'crown' | 'ushanka' | 'aviator' | 'star_wizard';
export type TrailId = 'snow_classic' | 'aurora' | 'gold_stars' | 'candy_cane' | 'frost_crystal' | 'rainbow_comet';

export type PowerUpKind = 'magnet' | 'shield';

export interface PowerUpItem {
  id: string;
  kind: PowerUpKind;
  x: number;
  y: number;
  z: number;
  collected: boolean;
}

/** One of the three collectible stars of a track. */
export interface TrackStar {
  id: string;
  trackId: TrackId;
  index: 0 | 1 | 2;
  x: number;
  y: number;
  z: number;
  collectedThisRun: boolean;
  /** The active profile picked it up in an earlier run */
  alreadyOwned: boolean;
}

export type RunModifierId =
  | 'big_air'
  | 'magnet_bag'
  | 'shield_scarf'
  | 'double_points'
  | 'turbo_charge'
  | 'feather_turn';
export type RunModifiers = Partial<Record<RunModifierId, boolean>>;

export type QuestKind =
  | 'gifts_run'
  | 'gifts_total'
  | 'stomp_streak'
  | 'tricks_run'
  | 'boost_uses'
  | 'slalom_gates'
  | 'collect_star'
  | 'clean_finish'
  | 'daily_run'
  | 'duel_finish';

export interface QuestProgress {
  id: string;
  kind: QuestKind;
  title: string;
  target: number;
  progress: number;
  rewardCookies: number;
  completed: boolean;
}

/** One member of the family. Records, leaderboard and ghosts are stored next to it by profile id. */
export interface PlayerProfile {
  id: string;
  name: string;
  avatar: string;
  createdAt: number;
  cookies: number;
  completedQuests: number;
  unlockedHats: HatId[];
  equippedHat: HatId;
  unlockedTrails: TrailId[];
  equippedTrail: TrailId;
  stars: Partial<Record<TrackId, [boolean, boolean, boolean]>>;
  /** Dates of finished daily runs, YYYY-MM-DD */
  adventStickers: string[];
  activeQuests: QuestProgress[];
  /** Quests handed out so far: picks the next one and keeps ids unique */
  questCounter: number;
  /** Progress for Campaign mode («Кубок Альп») */
  campaign?: CampaignProgressState;
}

export type TrackFeatureKind = 'turbo_gate' | 'slalom_gate' | 'mogul' | 'snowman' | 'ice_block';

/** Arcade object standing on the piste. */
export interface TrackFeature {
  id: string;
  kind: TrackFeatureKind;
  x: number;
  y: number;
  z: number;
  /** Direction of the piste at this point, radians around +Y */
  yaw: number;
  /** Half-width of a gate, or the radius of an obstacle */
  radius: number;
  /** Highest pass that still counts for a gate, or the air needed to clear an obstacle (m) */
  height: number;
}

export interface TrackFeatureEvent {
  seq: number;
  featureId: string;
  kind: TrackFeatureKind;
  /** True when the rider jumped over an obstacle instead of hitting it */
  cleared: boolean;
  points: number;
  text: string | null;
  x: number;
  y: number;
  z: number;
  dirX: number;
  dirZ: number;
  speed: number;
}

export interface TrackTunnel {
  zStart: number;
  zEnd: number;
  kind: 'rock' | 'ice';
  height: number;
}

export type TrackDifficulty = 'Green' | 'Blue' | 'Red' | 'Black';

export interface TrackDefinition {
  id: TrackId;
  name: string;
  subtitle: string;
  inspiration: string;
  difficulty: TrackDifficulty;
  length: number;        // meters (1200..1750)
  verticalDrop: number;  // meters
  baseHalfWidth: number; // meters
  defaultWeather: WeatherKind;
  seed: number;
  giftCount: number;
  /** Parametric spline control points for centerline X(t) and elevation drop */
  turns: Array<{ t: number; x: number; halfWidth: number; steepness: number }>;
  jumps: TrackJump[];
  iceZones: Array<{ zStart: number; zEnd: number }>;
  tunnels?: TrackTunnel[];
  theme?: 'magic_town' | 'golden_valley' | 'taiga_glade' | 'cloud_freeride' | 'night_aurora';
  twilight?: boolean;
  goldenHour?: boolean;
  rooftops?: Array<{ zStart: number; zTop: number; zEnd: number; xOffset: number; width: number; height: number }>;
  funnels?: Array<{ zStart: number; zEnd: number; depth: number }>;
  loops?: Array<{ zEntry: number; radius: number; shift: number }>;
  clockTowers?: Array<{ z: number; halfWidth: number; kind?: 'clock' | 'bridge' }>;
  cliffOverlooks?: Array<{ zStart: number; zEnd: number; side: -1 | 1; depth: number }>;
  sunkenStreets?: Array<{ zStart: number; zEnd: number; depth: number }>;
}

export interface RiderInput {
  /** -1 (left) .. +1 (right) */
  steer: number;
  /** 0..1 tuck / speed crouch (W / Up) */
  tuck: number;
  /** 0..1 brake / hockey stop (S / Down) */
  brake: number;
  /** True on jump press (Space) */
  jumpPressed: boolean;
  /** True on airborne flip press (double-tap Space in air) */
  flipPressed?: boolean;
  /** True while holding Space or Shift in air for ski/snowboard grab */
  grabHeld?: boolean;
  /** True on manual recovery press (R) */
  recoverPressed: boolean;
  /** True while the Northern Boost key (Shift) or touch button is held */
  boost?: boolean;
}

export interface UpcomingHazard {
  kind: 'jump' | 'turn_left' | 'turn_right' | 'ice';
  distance: number;
}

export interface FenceSegment {
  zStart: number;
  zEnd: number;
  outerSide: -1 | 1;
  /** Lateral offset beyond trackHalfWidth where B-Net stands (1.35m) */
  margin: number;
}

export interface ImpactEvent {
  seq: number;
  kind: 'tree' | 'rock' | 'gate_post' | 'fence';
  obstacleId?: string;
  x: number;
  y: number;
  z: number;
  dirX: number;
  dirZ: number;
  speed: number;
}

/** Touchdown report for camera punch, snow burst, thump and stomp rewards. */
export interface LandingEvent {
  seq: number;
  /** Speed into the snow, m/s */
  impact: number;
  airTime: number;
  /** Straight along the line of travel after big air */
  stomp: boolean;
  /** Onto a snowpark rail rather than the snow */
  rail: boolean;
  /** Clean touchdown on snow after at least 0.45 s of air: speed kick, boost charge and chime */
  perfect?: boolean;
  /** Perfect landings in a row, this one included */
  stompStreak?: number;
  x: number;
  y: number;
  z: number;
}

export interface FenceStretchState {
  active: boolean;
  x: number;
  y: number;
  z: number;
  side: -1 | 1;
  /** Outward elastic stretch in meters (0 .. 1.65) */
  amount: number;
}

export interface SlopeRail {
  id: string;
  style: 'down_rail' | 'rainbow' | 'box';
  zStart: number;
  zEnd: number;
  x: number;
  dxDz: number;
  height: number;
  /** Deck elevations at equal intervals, including the snow approach at index zero. */
  elevations: number[];
}

export interface RiderState {
  inLoop?: boolean;
  loopProgress?: number;
  loopAngle?: number;
  loopBoosted?: boolean;
  /** A guided jump protects its landing without triggering the recovery blink. */
  protectedLanding?: boolean;
  grinding?: boolean;
  railId?: string | null;
  railStyle?: '50-50' | 'boardslide' | 'nosepress';
  grindTime?: number;
  grindDistance?: number;
  grindTrickName?: string;

  position: Vec3;
  velocity: Vec3;
  /** Unit steering direction on the slope, independent of trick and disc rotations */
  heading: Vec3;
  surfaceNormal: Vec3;

  edgeAngle: number;      // radians, signed (-maxEdge..+maxEdge)
  yawRate: number;        // rad/s
  lateralSkid: number;    // m/s lateral velocity (drives snow spray & audio)
  speed: number;          // m/s total speed
  tuck: number;           // 0..1 smoothed
  brake: number;          // 0..1 smoothed
  compression: number;    // 0..1 knee compression on landing
  landingCompression: number; // sprung suspension travel: sinks to ~1, rebounds slightly below 0
  carveFlow: number;      // 0..1 how long and clean the current carve is
  carveBoost: number;     // m/s returned by the last carve exit
  carveSeq: number;       // increments each time a carve exit pumps speed

  mode: 'ground' | 'air' | 'wipeout' | 'recover';
  jumpSeq: number;        // increments on each deliberate pop, including buffered and late ones
  lastLanding: LandingEvent | null;
  gear: GearType;
  snowType: SnowType;

  airborneTime: number;
  modeTimer: number;
  lastSafePos: Vec3;
  lastSafeHeading: Vec3;
  progress: number;       // 0..1
  distanceToCenter: number;
  offPiste: boolean;

  saucerSpinAngle?: number; // accumulated ground spin in radians, zero for other gear
  saucerSpinRate?: number;  // signed ground spin in rad/s

  /** Trick state during jumps */
  airSpinAngle: number;       // current accumulated air spin radians
  airGrabTime: number;        // seconds grab held during current jump
  isGrabbing: boolean;        // true while actively grabbing in air
  grabKind: GrabKind;         // grab style of the current jump, 'none' until the first grab
  flipAngle: number;          // accumulated flip radians while airborne (- backflip / loop, + all others)
  flipKind: FlipKind;         // active airborne flip style
  flipCount: number;          // completed full 360° flips during current jump
  inTunnel?: boolean;         // true while riding inside a mountain tunnel
  lastTrickText: string | null;
  lastTrickBonus: number;
  trickSeq: number;           // increments each time a trick is stomped
  stompBoost: number;         // m/s gained from the last trick landing, 0 if it was not clean

  /** Seconds of fall protection left after a quick get-up */
  protectTimer: number;
  quickUpSeq: number;         // increments on each quick get-up

  /** Northern Boost: charge 0..1, seconds left (the clock waits in the air), and whether it is burning */
  boostCharge: number;
  boostTimer: number;
  boostActive: boolean;
  stompStreak: number;        // perfect landings in a row, 0 after a wipeout or a sloppy one
  lastStompPerfect: boolean;  // whether `lastLanding` was perfect, false again after a wipeout
  /** «Малыш» mode: no wipeouts, a pull towards the piste centre and automatic boosts */
  kidsAssist: boolean;

  /** Snow Shield: 0 or 1, breaks instead of the rider whether it came from a pick-up or the scarf */
  shieldCharges: number;
  shieldBreakSeq: number;     // increments each time the shield takes a wipeout
  /** Seconds of gift magnet left */
  magnetTimer: number;
  activeModifiers?: RunModifierId[];

  /** Latest gate passed or obstacle hit / cleared */
  lastFeature: TrackFeatureEvent | null;

  /** Look-ahead hazard hint (jump / sharp turn / ice 18..75m ahead) */
  upcomingHazard: UpcomingHazard | null;

  /** Latest physical obstacle/fence impact for 3D tree wobble, snowfall burst & audio */
  lastImpact: ImpactEvent | null;
  /** Live elastic B-Net safety fence stretch state while catching the rider */
  fenceStretch: FenceStretchState | null;

  wipeoutCount: number;
  maxSpeedReached: number;
  finished: boolean;
}

export interface SurfaceSampler {
  getLoops?(): NonNullable<TrackDefinition['loops']>;
  getClockTowers?(): NonNullable<TrackDefinition['clockTowers']>;
  sampleSurface(x: number, z: number): SurfaceSample;
  getTrackLength(): number;
  getObstaclesNear(z: number, radiusZ: number): ObstacleCollider[];
  registerObstacles?(extra: ObstacleCollider[]): void;
  getFenceSegments?(): FenceSegment[];
  getTunnels?(): TrackTunnel[];
  getRails?(): SlopeRail[];
  getMegaJumps?(): MegaJump[];
  getFeatures?(): TrackFeature[];
}

export interface RunTelemetryPoint {
  progress: number;
  lateral: number;
  speedKmh: number;
  /** Run time, seconds */
  t?: number;
  y?: number;
  inAir?: boolean;
}
export type RunTelemetryEventKind = 'gift' | 'trick' | 'rail' | 'wipeout' | 'peak';
export interface RunTelemetryEvent {
  progress: number;
  lateral: number;
  kind: RunTelemetryEventKind;
}
export interface RunScoreBreakdown {
  gifts: number;
  tricks: number;
  speed: number;
  cleanBonus: number;
  tricksCount: number;
  railsCount: number;
  wipeouts: number;
}

export type RunMode = 'solo' | 'duel' | 'campaign';

export interface CampaignStageRecord {
  bestTimeSec: number | null;
  bestScore: number;
  stars: 0 | 1 | 2 | 3;
  beatGrumm?: boolean;
}

export interface CampaignProgressState {
  stages: Record<string, CampaignStageRecord>;
  claimedChapters: number[];
}

export interface CampaignLiveTarget {
  stageIndex: number;
  totalStages: number;
  chapterIndex: number;
  chapterTitle: string;
  targetTimeSec: number;
  targetScore: number;
  goldTimeSec: number;
  goldScore: number;
  isBoss: boolean;
}

export interface CampaignRunOutcome {
  stageIndex: number;
  totalStages: number;
  chapterIndex: number;
  chapterTitle: string;
  passed: boolean;
  starsEarned: 0 | 1 | 2 | 3;
  bestStars: 0 | 1 | 2 | 3;
  timePassed: boolean;
  scorePassed: boolean;
  targetTimeSec: number;
  targetScore: number;
  isBoss: boolean;
  beatGrumm: boolean;
  newlyUnlockedStageIndex: number | null;
  newlyUnlockedTrackName: string | null;
  chapterCompleted: boolean;
  chapterRewardLabel: string | null;
  rewardCookies: number;
}

export interface DuelRivalResult {
  name: string;
  gear: GearType;
  finished: boolean;
  winner: 'rudolf' | 'grinch' | 'tie';
  timeSeconds: number;
  score: number;
  giftsCollected: number;
  totalGifts: number;
  maxSpeedKmh: number;
  tricksCount: number;
  wipeouts: number;
}

export interface DuelLiveSnapshot {
  gear: GearType;
  progress: number;
  /** Positive when Rudolf is ahead of Grinch, negative when Grinch leads (meters). */
  gapMeters: number;
  grinchFinished: boolean;
  grinchScore: number;
  grinchGifts: number;
}

export interface RunResult {
  telemetry?: RunTelemetryPoint[];
  events?: RunTelemetryEvent[];
  breakdown?: RunScoreBreakdown;
  runMode?: RunMode;
  duel?: DuelRivalResult;
  campaign?: CampaignRunOutcome;
  /** The next medal when the score fell at most 15% short of it */
  nearMissMedal?: { medal: 'bronze' | 'silver' | 'gold'; deficit: number } | null;
  trackId: TrackId;
  gear: GearType;
  score: number;
  giftsCollected: number;
  totalGifts: number;
  timeSeconds: number;
  maxSpeedKmh: number;
  bestCombo: number;
  wipeouts: number;
  /** Everything the run paid: finish, medal, new stars, the daily sticker and quests */
  cookiesEarned?: number;
  newStars?: number;
  completedQuestTitles?: string[];
  rankUp?: { rank: number; title: string } | null;
  /** This was the daily run, whether or not its sticker is new */
  dailyCompleted?: boolean;
  /** Date of the sticker won by this very run, null when that day already had one */
  dailyStickerDate?: string | null;
  activeModifiers?: RunModifierId[];
}

export interface InteractablePrompt {
  id: 'fireplace' | 'sofa' | 'cocoa' | 'tangerines' | 'chess' | 'door_exit' | 'door_enter' | 'ski_rack' | 'snowballs'
    | 'pub_ale' | 'grumm_workbench' | 'carousel' | 'savoyard_cocoa';
  label: string;
  keyHint: string;
}
