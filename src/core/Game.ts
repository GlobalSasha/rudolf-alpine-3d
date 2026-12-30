import * as THREE from 'three';
import type {
  GameMode,
  GearType,
  GiftItem,
  InteractablePrompt,
  HatId,
  RiderState,
  RunMode,
  RunModifierId,
  RunResult,
  SurfaceSampler,
  TrackDefinition,
  TrackId,
  TrailId,
  Vec3,
  WeatherKind,
} from './Contracts';
import { getViewportSize, isIOSDevice, isTouchDevice, toggleFullscreen } from './Device';
import { InputManager } from './Input';
import { triggerHaptic } from './Haptics';
import { AssetProgress, CHALET_ASSET_BYTES } from './AssetProgress';
import { TRACK_LIST, TRACKS } from '../data/tracks';
import { computeImpactEnergy, SURFACE_IMPACTS } from '../data/surfaceImpacts';
import { TrackSurface } from '../world/Surface';
import {
  activateMagnet,
  activateShield,
  addBoostCharge,
  bounceSkater,
  createInitialRiderState,
  setKidsAssist,
  setRunModifiers,
  stepRiderPhysics,
} from '../physics/RiderPhysics';
import { createSnowUniforms, type SnowUniforms } from '../render/SnowMaterial';
import { SnowDeformationSystem } from '../render/SnowDeformation';
import { ContactShadow } from '../render/ContactShadow';
import { updateHeroRim } from '../render/HeroRim';
import { SnowTrails } from '../render/SnowTrails';
import { AlpineSky } from '../render/Sky';
import { PostFXPipeline } from '../render/PostFX';
import { ImpactFlashLight } from '../render/ImpactFlashLight';
import { DiamondDust } from '../render/DiamondDust';
import { updateTreeWind } from '../render/TreeWind';
import { createTechGym, type TechGymHandle, type TechGymId } from '../debug/TechGyms';
import {
  detectGpuTier,
  getRenderTuning,
  QUALITY_PROFILES,
  resolveQuality,
  stepDownQuality,
  type GpuTier,
  type QualityProfile,
  type RenderTuning,
  type ResolvedQuality,
} from '../render/Quality';
import { WeatherSystem } from '../render/WeatherSystem';
import { ChaletWorld } from '../world/ChaletWorld';
import { containsXZ, SAVOYARD_PORCH, SAVOYARD_STAIRS, villageFloor } from '../world/VillageLayout';
import { SlopeWorld } from '../world/SlopeWorld';
import {
  COCOA_SIP_DURATION,
  RudolfController,
  TANGERINE_EAT_DURATION,
  type RudolfChaletActivity,
} from '../player/RudolfController';
import { CameraController } from '../player/CameraController';
import { giftReach, NEAR_MISS_POINTS, NearMissTracker, SNOWBALL_NEAR_MISS, speedRush, stompPoints } from '../gameplay/RideMoments';
import {
  buildDuelLiveSnapshot,
  createDuelRivalState,
  DuelGrinchVisual,
  finalizeDuelResult,
  stepDuelRival,
  type DuelSimState,
} from '../gameplay/DuelRival';
import { BoostEffects } from '../render/BoostEffects';
import { GhostRivalMesh } from '../world/GhostRivalMesh';
import { GhostSystem, listFamilyGhosts, type GhostPose } from '../gameplay/GhostSystem';
import { getAdventCalendarDays, getDailyRunSpec, getTodayKey, MODIFIER_CATALOG, type DailyRunSpec } from '../gameplay/DailyRun';
import { getMedal, getMedalThresholds } from '../gameplay/Medals';
import { MAX_PROFILES, ProfileStore } from '../gameplay/ProfileStore';
import {
  CAMPAIGN_STAGES,
  getCampaignLiveTarget,
  getCampaignStageByTrack,
  getFrontierStageIndex,
  isStageUnlocked,
} from '../gameplay/Campaign';
import { evaluateRunQuests, getRankInfo, getRunCookies, STAR_COOKIES } from '../gameplay/QuestSystem';
import { buyOrEquipHat, buyOrEquipTrail, HATS, TRAILS, type WardrobeOutcome } from '../gameplay/Wardrobe';
import { SessionMetrics } from '../gameplay/SessionMetrics';
import { ScoreSystem, type FinalizeRunOutcome } from '../gameplay/ScoreSystem';
import {
  clearSavedSession,
  isHintDismissed,
  loadKidsAssist,
  loadSavedSession,
  loadSettings,
  loadSoundEnabled,
  saveKidsAssist,
  saveSession,
  saveSettings,
  saveSoundEnabled,
  type GameSettings,
  type SavedSession,
} from '../gameplay/GameSave';
import { AudioEngine } from '../audio/AudioEngine';
import { UIManager } from '../ui/UIManager';
import { ChessModal } from '../ui/ChessModal';

const FIXED_DT = 1 / 120;
const WALK_SPEED = 3.4;
const FOOTSTEP_DISTANCE = 0.88;
const DUST_PRESETS = {
  sun: { tintHex: 0xfff4d6, strength: 0.78 },
  snow: { tintHex: 0xddeeff, strength: 0.55 },
  blizzard: { tintHex: 0xcde4ff, strength: 0.36 },
  night_aurora: { tintHex: 0x9ce7ff, strength: 0.62 },
  twilight: { tintHex: 0xbddcff, strength: 0.52 },
  goldenHour: { tintHex: 0xffd49c, strength: 0.68 },
} as const;
/** Charge the Northern Boost gets from the rewards that only the game sees. Physics adds the rest. */
const BOOST_CHARGE = { nearMiss: 0.18, slalom: 0.16 };
/** Metres: how close a star or a power-up is picked up, how far the magnet reaches and where it lets a parcel in. */
const STAR_REACH = 2.5;
const POWER_UP_REACH = 2.4;
const MAGNET_RANGE = 10.5;
const MAGNET_CATCH = 2.2;
const MAGNET_SECONDS = 8;
const NEW_STAR_POINTS = 400;
const OWNED_STAR_POINTS = 150;
const COUNTDOWN_SECONDS = 2.6;
/** The gate opens at 0.15, so a restart hands control back on the next frame. */
const RESTART_COUNTDOWN_SECONDS = 0.15;
const AUDIO_GESTURES = ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'click', 'keydown'] as const;

declare global {
  interface Window {
    __rudolfHandleBack?: () => 'handled' | 'exit';
  }
}

export class Game {
  private exitDeadline = 0;
  private readonly canvas: HTMLCanvasElement;
  private readonly uiRoot: HTMLElement;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly postFX: PostFXPipeline;
  private readonly impactFlash: ImpactFlashLight;
  private readonly diamondDust: DiamondDust;
  private readonly mobileLite: boolean;
  private cleanupLookCheck?: () => void;
  private readonly sky: AlpineSky;
  private readonly weather: WeatherSystem;
  private readonly snowUniforms: SnowUniforms;

  private readonly chaletWorld: ChaletWorld;
  private readonly rudolf: RudolfController;
  private readonly cameraCtrl: CameraController;
  private readonly snowTrails: SnowTrails;
  private readonly contactShadow = new ContactShadow();
  private readonly snowDeform = new SnowDeformationSystem();
  private readonly isIOS: boolean;
  private readonly isTouch: boolean;
  private shadowFrameCounter = 0;
  private readonly gpuTier: GpuTier | undefined;
  private contextLost = false;
  private orientationTimer: number | null = null;
  private autoQualityFloor: ResolvedQuality | null = null;
  private pendingAutoQualityApply = false;
  private slowFrameAccum = 0;
  private slowFrameCount = 0;
  private readonly focusPosTmp = new THREE.Vector3();
  private readonly camForwardTmp = new THREE.Vector3();
  private readonly camRightTmp = new THREE.Vector3();
  private readonly moveDirTmp = new THREE.Vector3();
  private readonly handOriginTmp = new THREE.Vector3();
  private evidenceCamLock: { pos: THREE.Vector3; lookAt: THREE.Vector3; fov: number } | null = null;
  private evidenceLookDev: 'clay' | 'shiny' | 'roughness' | null = null;
  private activeTechGym: TechGymHandle | null = null;
  private readonly prevRiderPos = new THREE.Vector3();
  private hasPrevRiderPos = false;
  private visualHitStopTimer = 0;
  private fastTerrainEnabled = false;
  private godRaysEnabled = false;
  private iceReflectionsEnabled = false;
  private readonly input: InputManager;
  private pendingFinishOutcome?: FinalizeRunOutcome;
  private finishCinematicTimer = 0;
  private finishStartX = 0;
  private readonly score: ScoreSystem;
  private readonly nearMiss = new NearMissTracker();
  private readonly audio: AudioEngine;
  private readonly ui: UIManager;
  private readonly chessModal: ChessModal;

  // Active slope state
  private activeTrack: TrackDefinition = TRACKS.sunnegga;
  private activeGear: GearType = 'ski';
  private activeRunMode: RunMode = 'solo';
  private activeCampaignStageIndex: number | null = null;
  private duelState: DuelSimState | null = null;
  private duelVisual: DuelGrinchVisual | null = null;
  private duelNotifiedGrinchFinish = false;
  private activeSurface: TrackSurface | null = null;
  /** Same piste with turbo gates, bonus slalom, snowmen and mega-kicker pops, as RiderPhysics sees it */
  private physicsSurface: SurfaceSampler | null = null;
  private activeSlopeWorld: SlopeWorld | null = null;
  private activeGifts: GiftItem[] = [];
  private riderState: RiderState | null = null;
  /** True once `activeSlopeWorld` is fully built for the active track, gear and mode */
  private slopeReady = false;
  private readonly ghost = new GhostSystem();
  private ghostMesh: GhostRivalMesh | null = null;
  private boostFX: BoostEffects | null = null;
  private duelFX: BoostEffects | null = null;
  private ghostPose: GhostPose | null = null;
  private readonly metrics = new SessionMetrics();
  private readonly profileStore: ProfileStore;
  private selectedGhostProfileId: string | 'auto' = 'auto';

  // The run's rules and what it has done for the quests so far
  private activeModifiers: RunModifierId[] = [];
  private isDailyRun = false;
  private dailyDateKey = '';
  private runBoostUses = 0;
  private runSlalomGates = 0;
  private runTricksCount = 0;
  private runMaxStompStreak = 0;
  private runNewStars = 0;
  private lastSeenShieldBreakSeq = 0;
  /** Parcels in the grip of the magnet: they keep coming even if it runs out on the way */
  private readonly pulledGifts = new Set<string>();
  private kidsAssist = loadKidsAssist();

  // Mode & chalet state
  private mode: GameMode = 'CHALET';
  private paused = false;
  private hasEntered = false;
  private isSitting = false;
  private firewoodAnimTimer = 0;
  private cocoaAnimTimer = 0;
  private tangerineAnimTimer = 0;
  private countdownTimer = 0;
  private lastSeenTrickSeq = 0;
  private lastSeenImpactSeq = 0;
  private lastSeenFeatureSeq = 0;
  private lastSeenQuickUpSeq = 0;
  private lastSeenJumpSeq = 0;
  private lastSeenLandingSeq = 0;
  private lastSeenCarveSeq = 0;
  private wipeoutHintShown = false;
  private savedSession: SavedSession | null = null;
  private soundEnabled = true;
  private settings: GameSettings = loadSettings();
  private lastVillageLocation = '';
  private walkPos = new THREE.Vector3(-0.35, 0, -1.85);
  private footstepDistance = 0;
  private footstepIndex = 0;
  private walkYaw = 0; // Facing +Z toward panoramic window

  private prevRiderMode: RiderState['mode'] = 'ground';
  private wasBoosting = false;
  private physicsAccumulator = 0;
  private pendingJump = false;
  private pendingFlip = false;
  private pendingRecover = false;
  private elapsedTime = 0;
  private lastFrameTime = 0;
  private targetFrameMs = 0;
  private renderedMenuWarmup = false;
  private rafId = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement) {
    this.canvas = canvas;
    this.uiRoot = uiRoot;
    this.isIOS = isIOSDevice();
    this.isTouch = isTouchDevice();
    const isMobile = this.isIOS || this.isTouch;
    this.mobileLite = isMobile;
    const initialViewport = getViewportSize();

    // Renderer (WebGL2, ACES Filmic, soft shadows; mobile uses default powerPreference & capped DPR/shadows to avoid overheating)
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: isMobile ? 'default' : 'high-performance',
    });
    this.renderer.debug.checkShaderErrors = true;
    this.gpuTier = detectGpuTier(this.renderer);
    const initialTuning = this.resolvedQualityAndTuning().tuning;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, initialTuning.maxPixelRatio));
    this.renderer.setSize(initialViewport.width, initialViewport.height, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      54,
      initialViewport.width / Math.max(1, initialViewport.height),
      0.1,
      2600,
    );

    this.snowUniforms = createSnowUniforms();
    this.sky = new AlpineSky(this.scene, this.renderer);
    this.weather = new WeatherSystem(this.scene, 'snow');
    this.postFX = new PostFXPipeline(this.renderer, this.scene, this.camera, {
      exposure: 1.0,
      maxPixelRatio: initialTuning.maxPixelRatio,
      directRender: initialTuning.directRender,
    });

    this.chaletWorld = new ChaletWorld({ mobileLiteLights: isMobile });
    this.impactFlash = new ImpactFlashLight(this.scene, !this.mobileLite);
    this.diamondDust = new DiamondDust(!this.mobileLite, 280);
    this.diamondDust.visible = false;
    this.scene.add(this.diamondDust);
    this.scene.add(this.chaletWorld.group);

    this.rudolf = new RudolfController();
    this.scene.add(this.rudolf.root);

    this.snowTrails = new SnowTrails();
    this.snowTrails.group.visible = false;
    this.scene.add(this.snowTrails.group);
    this.scene.add(this.contactShadow.mesh);

    this.cameraCtrl = new CameraController(this.camera);
    this.cameraCtrl.setReducedMotion(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    this.input = new InputManager(this.canvas);
    this.profileStore = new ProfileStore();
    this.score = new ScoreSystem();
    this.score.setProfileStore(this.profileStore);
    this.audio = new AudioEngine();

    this.savedSession = loadSavedSession();
    this.soundEnabled = loadSoundEnabled();
    this.audio.setMuted(!this.soundEnabled);

    this.ui = new UIManager(this.uiRoot, {
      onEnterChalet: () => {
        this.startFreshChaletSession();
      },
      onNewGame: () => {
        this.startFreshChaletSession();
      },
      onContinueGame: () => {
        this.continueSavedSession();
      },
      onOpenMainMenu: () => {
        this.openMainMenuFromGame();
      },
      onSetSoundEnabled: (enabled: boolean) => {
        this.soundEnabled = enabled;
        saveSoundEnabled(enabled);
        if (enabled) {
          this.audio.unlock();
          if (!this.hasEntered) this.updateAudio(0);
        }
        this.audio.setMuted(!enabled);
        this.ui.setMuted(!enabled);
        if (enabled) {
          this.audio.playUIClick();
        }
      },
      onClearLeaderboard: () => {
        this.score.clearLeaderboard();
      },
      onSelectWeather: (kind: WeatherKind) => {
        if (this.soundEnabled) this.audio.unlock();
        this.audio.playUIClick();
        this.weather.setWeather(kind);
        this.ui.setWeather(kind);
        this.persistSession();
      },
      onToggleMute: () => {
        this.audio.unlock();
        const muted = this.audio.toggleMute();
        this.soundEnabled = !muted;
        if (!muted && !this.hasEntered) this.updateAudio(0);
        saveSoundEnabled(this.soundEnabled);
        this.ui.setMuted(muted);
      },
      onStartRun: (trackId: TrackId, gear: GearType, runMode: RunMode = 'solo') => {
        if (this.soundEnabled) this.audio.unlock();
        this.audio.playUIClick();
        void this.startSlopeRun(trackId, gear, runMode);
      },
      onCloseGearSelect: () => {
        this.audio.playUIClick();
        this.closeGearSelect();
      },
      onOpenGearSelect: () => {
        this.audio.playUIClick();
        this.setMode('GEAR_SELECT');
      },
      onNextTrack: () => {
        this.audio.playUIClick();
        if (this.activeRunMode === 'campaign' && this.activeCampaignStageIndex !== null) {
          const progress = this.profileStore.getCampaignProgress();
          const nextIdx = Math.min(CAMPAIGN_STAGES.length - 1, this.activeCampaignStageIndex + 1);
          const targetIdx = isStageUnlocked(progress, nextIdx) ? nextIdx : getFrontierStageIndex(progress);
          const stage = CAMPAIGN_STAGES[targetIdx];
          if (stage) {
            void this.startSlopeRun(stage.trackId, this.activeGear, 'campaign');
            return;
          }
        }
        const index = TRACK_LIST.findIndex(track => track.id === this.activeTrack.id);
        void this.startSlopeRun(TRACK_LIST[(index + 1) % TRACK_LIST.length].id, this.activeGear, this.activeRunMode);
      },
      onSkipFinish: () => this.showFinishReport(),
      onRetryRun: () => {
        this.audio.playUIClick();
        this.retryRun();
      },
      onReturnToChalet: () => {
        this.audio.playUIClick();
        this.returnToChalet();
      },
      onPauseRun: () => this.setPaused(true),
      onResumeRun: () => {
        this.audio.playUIClick();
        this.setPaused(false);
      },
      onSettingsChange: (patch, persist) => {
        this.settings = { ...this.settings, ...patch };
        this.applySettings();
        if (persist) saveSettings(this.settings);
        this.ui.setSettings(this.settings);
      },
      onSetKidsAssist: (enabled: boolean) => this.setKidsAssist(enabled),
      onUiTick: () => this.audio.playUITick(),
      onUiClick: () => this.audio.playUIClick(),
      onStarChime: (starIndex: number) => this.audio.playStarChime(starIndex),
      onOpenClub: () => this.syncProfileToUI(),
      onStartDailyRun: () => this.startDailyRun(),
      onSelectProfile: (id: string) => this.selectProfile(id),
      onCreateProfile: (name: string, avatar?: string) => {
        const created = this.profileStore.createProfile(name, avatar);
        if (created) this.selectProfile(created.id);
      },
      onRenameProfile: (id: string, name: string) => void this.profileStore.renameProfile(id, name),
      onDeleteProfile: (id: string) => {
        if (!this.canPause() && this.profileStore.deleteProfile(id)) this.applyProfile();
      },
      onBuyOrEquipHat: (id: HatId) => this.finishFitting(buyOrEquipHat(this.profileStore, id)),
      onBuyOrEquipTrail: (id: TrailId) => this.finishFitting(buyOrEquipTrail(this.profileStore, id)),
      onSelectGhostProfile: (id: string | 'auto') => {
        this.selectedGhostProfileId = id;
        this.syncGhostOptions();
      },
      onRequestGhostOptions: (trackId: TrackId, gear: GearType) => this.syncGhostOptions(trackId, gear),
    });
    this.applySettings();
    this.ui.setSettings(this.settings);
    this.ui.setKidsAssist(this.kidsAssist);
    this.ui.attachTouchInput(this.input);

    this.ui.setTracks(TRACK_LIST);
    this.applyProfile();
    this.profileStore.onChange(() => this.syncProfileToUI());
    void this.profileStore.hydrateFromIndexedDB().then((restored) => {
      if (restored && !this.disposed) this.applyProfile();
    });
    this.ui.setSavedSession(this.savedSession);
    this.ui.setMuted(!this.soundEnabled);
    this.ui.setWeather('snow');
    this.input.setEnabled(false);

    this.chessModal = new ChessModal(this.uiRoot, {
      onClose: () => {
        this.ui.showToast('Возвращаемся в шале');
      },
      onMoveSound: (captured, check) => {
        if (check) this.audio.playClockChime();
        else if (captured) this.audio.playGiftPickup(2, false);
        else this.audio.playUITick();
      },
      onWinSound: () => {
        this.audio.playFinish();
      },
      onUiClick: () => {
        this.audio.playUIClick();
      },
    });

    window.addEventListener('resize', this.handleResize);
    window.visualViewport?.addEventListener('resize', this.handleResize);
    window.addEventListener('orientationchange', this.handleOrientationChange);
    window.addEventListener('pagehide', this.handlePageHide);
    window.addEventListener('pageshow', this.handlePageShow);
    this.canvas.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored, false);
    this.canvas.addEventListener('gesturestart', this.blockGesture, { passive: false });
    this.canvas.addEventListener('gesturechange', this.blockGesture, { passive: false });
    for (const type of AUDIO_GESTURES) window.addEventListener(type, this.unlockAudio, { capture: true, passive: true });
    window.addEventListener('keydown', this.handleDesktopShortcut);
    window.__rudolfHandleBack = this.handleBack;
    document.addEventListener('visibilitychange', this.handleVisibility);
    this.handleVisibility();
  }

  private resolvedQualityAndTuning(): { preset: ResolvedQuality; profile: QualityProfile; tuning: RenderTuning } {
    const coarsePointer = window.matchMedia('(pointer: coarse)').matches || isTouchDevice();
    let preset = resolveQuality(this.settings.quality, {
      coarsePointer,
      isIOS: this.isIOS,
      cores: navigator.hardwareConcurrency,
      memoryGb: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
      gpuTier: this.gpuTier,
    });
    if (this.settings.quality === 'auto' && this.autoQualityFloor) {
      const rank: Record<ResolvedQuality, number> = { low: 0, medium: 1, high: 2, ultra: 3 };
      if (rank[this.autoQualityFloor] < rank[preset]) {
        preset = this.autoQualityFloor;
      }
    }
    return {
      preset,
      profile: QUALITY_PROFILES[preset],
      tuning: getRenderTuning(preset, coarsePointer, this.isIOS),
    };
  }

  private qualityProfile(): QualityProfile {
    return this.resolvedQualityAndTuning().profile;
  }

  private applySettings(): void {
    if (this.settings.quality !== 'auto') {
      this.autoQualityFloor = null;
    }
    const { profile, tuning } = this.resolvedQualityAndTuning();
    this.postFX.setDirectRender(tuning.directRender);
    this.postFX.applyQuality(profile, tuning.maxPixelRatio);
    this.weather.setShadowQuality(tuning.shadowMapSize ?? profile.shadowMapSize);
    this.renderer.shadowMap.needsUpdate = true;
    this.weather.setSnowParticleBudget(tuning.snowParticles);
    this.snowUniforms.uMobileFast.value = tuning.mobileSnowShader ? 1.0 : 0.0;
    this.fastTerrainEnabled = tuning.mobileSnowShader;
    this.snowDeform.setEnabled(tuning.snowDeformation);
    this.snowDeform.bindUniforms(this.snowUniforms);
    this.godRaysEnabled = tuning.godRays;
    this.iceReflectionsEnabled = tuning.iceReflections;
    this.activeSlopeWorld?.setIceReflectionsEnabled(tuning.iceReflections);
    this.targetFrameMs = tuning.targetFps > 0 ? 1000 / tuning.targetFps : 0;
    this.audio.setMusicVolume(this.settings.musicVolume);
    this.audio.setSfxVolume(this.settings.sfxVolume);
    this.audio.setChaletTrack(this.settings.chaletTrack);
  }

  public async init(onProgress?: (ratio: number) => void): Promise<void> {
    const progress = onProgress && new AssetProgress(CHALET_ASSET_BYTES, onProgress);
    await Promise.all([
      this.chaletWorld.load(this.snowUniforms, progress),
      this.rudolf.loadModel('./assets/rudolf.glb?v=8'),
    ]);
    this.chaletWorld.applyInteriorReflectionProbe(this.renderer);
    // Silently warm slope GLB models in background on desktop only after user settles; mobile loads on demand
    if (!this.isIOS && !this.isTouch) {
      window.setTimeout(() => {
        if (!this.disposed && (this.mode === 'CHALET' || this.mode === 'YARD')) {
          SlopeWorld.preloadAssets();
        }
      }, 6500);
    }
    this.postFX.invalidateSceneCache();

    this.rudolf.setGear(null);
    const safeSpawn = this.chaletSpawn();
    this.walkPos.set(safeSpawn.x, safeSpawn.y, safeSpawn.z);
    this.rudolf.setTransform(this.walkPos, this.walkYaw);
    this.cameraCtrl.setOrbit(Math.PI, 0.22);
    this.cameraCtrl.snapTo(
      { x: safeSpawn.x + 0.5, y: 2.35, z: safeSpawn.z - 2.6 },
      { x: 0.0, y: 2.1, z: 5.5 },
      58,
    );

    // Pre-compile chalet, yard, and village shaders up front to avoid first-doorway hitches
    const restoreCompile = this.chaletWorld.prepareForCompile();
    try {
      this.compileForActiveTarget();
    } finally {
      restoreCompile();
    }

    // Optional URL query params for direct scene preview / automated QA
    const params = new URLSearchParams(window.location.search);
    const weatherParam = params.get('weather') as WeatherKind | null;
    if (weatherParam === 'sun' || weatherParam === 'snow' || weatherParam === 'blizzard') {
      this.weather.setWeather(weatherParam, true);
      this.ui.setWeather(weatherParam);
    }

    const sceneParam = params.get('scene');
    if (sceneParam === 'yard') {
      this.hasEntered = true;
      this.ui.hideMainMenu(true);
      this.input.setEnabled(true);
      this.enterYard();
    } else if (sceneParam === 'slope') {
      this.hasEntered = true;
      this.ui.hideMainMenu(true);
      this.input.setEnabled(true);
      const trackParam = (params.get('track') as TrackId) || 'sunnegga';
      const gearParam = (params.get('gear') as GearType) || 'ski';
      const rawMode = params.get('mode');
      const modeParam: RunMode =
        rawMode === 'duel' ? 'duel' : rawMode === 'campaign' ? 'campaign' : 'solo';
      await this.startSlopeRun(
        TRACKS[trackParam] ? trackParam : 'sunnegga',
        ['snowboard', 'sled', 'saucer'].includes(gearParam) ? gearParam : 'ski',
        modeParam,
      );
      this.countdownTimer = 0;
      this.setMode('RIDING');
    } else if (sceneParam === 'chalet') {
      this.hasEntered = true;
      this.ui.hideMainMenu(true);
      this.input.setEnabled(true);
      this.ui.setMode('CHALET');
      if (params.get('sofa') === '1') {
        this.sitOnSofa();
      } else if (params.get('chess') === '1') {
        this.walkPos.set(1.35, 3.55, -3.55);
        this.chessModal.show();
      }
    }

    // Opt-in graphics diagnostics: fixed evidence cameras, tonemapping, env scale, LookDev overrides
    if (params.get('hidehud') === '1') {
      this.uiRoot.style.display = 'none';
    }
    const tonemapParam = params.get('tonemap');
    if (tonemapParam === 'agx') {
      this.renderer.toneMapping = THREE.AgXToneMapping;
    } else if (tonemapParam === 'neutral') {
      this.renderer.toneMapping = THREE.NeutralToneMapping;
    } else if (tonemapParam === 'aces') {
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    }
    const envParam = Number(params.get('env'));
    if (Number.isFinite(envParam) && envParam > 0) {
      this.sky.setEnvIntensityScale(envParam);
    }
    const camParam = params.get('cam');
    if (camParam) {
      let lock: { pos: THREE.Vector3; lookAt: THREE.Vector3; fov: number } | null = null;
      if (camParam === 'hero_closeup') {
        this.walkPos.set(0, 0, -10.5);
        this.walkYaw = 0.42;
        this.rudolf.setTransform(this.walkPos, this.walkYaw);
        this.chaletWorld.setZoneVisibility(false, this.walkPos);
        lock = { pos: new THREE.Vector3(1.35, 1.55, -8.1), lookAt: new THREE.Vector3(0.0, 1.08, -10.5), fov: 44 };
      } else if (camParam === 'chalet_interior') {
        lock = { pos: new THREE.Vector3(4.2, 2.35, -4.6), lookAt: new THREE.Vector3(-2.8, 1.45, 2.6), fov: 52 };
      } else if (camParam === 'village_square') {
        this.walkPos.set(0, 0, -23.5);
        this.walkYaw = Math.PI;
        this.rudolf.setTransform(this.walkPos, this.walkYaw);
        this.chaletWorld.setZoneVisibility(false, this.walkPos);
        lock = { pos: new THREE.Vector3(0.8, 2.8, -20.8), lookAt: new THREE.Vector3(-0.4, 3.8, -42.0), fov: 62 };
      } else if (camParam === 'pub_closeup') {
        this.walkPos.set(-3.5, 0, -22.0);
        this.walkYaw = Math.PI * 0.75;
        this.rudolf.setTransform(this.walkPos, this.walkYaw);
        this.chaletWorld.setZoneVisibility(false, this.walkPos);
        lock = { pos: new THREE.Vector3(-4.8, 2.1, -21.5), lookAt: new THREE.Vector3(-12.5, 2.0, -29.0), fov: 46 };
      } else if (camParam === 'savoyard_outside') {
        this.walkPos.set(14.8, 0, -39.4);
        this.walkYaw = Math.PI * 0.96;
        this.rudolf.setTransform(this.walkPos, this.walkYaw);
        this.chaletWorld.setZoneVisibility(false, this.walkPos);
        lock = { pos: new THREE.Vector3(8.2, 2.6, -37.2), lookAt: new THREE.Vector3(16.0, 2.6, -47.5), fov: 56 };
      } else if (camParam === 'savoyard_stairs') {
        this.walkPos.set(15.8, 0.55, -42.4);
        this.walkYaw = Math.PI;
        this.rudolf.setTransform(this.walkPos, this.walkYaw);
        this.chaletWorld.setZoneVisibility(false, this.walkPos);
        lock = { pos: new THREE.Vector3(15.8, 2.3, -38.8), lookAt: new THREE.Vector3(15.8, 2.4, -47.5), fov: 54 };
      } else if (camParam === 'savoyard_interior') {
        this.walkPos.set(15.2, 1.35, -48.0);
        this.walkYaw = Math.PI;
        this.rudolf.setTransform(this.walkPos, this.walkYaw);
        this.chaletWorld.setZoneVisibility(false, this.walkPos);
        lock = { pos: new THREE.Vector3(15.9, 3.05, -46.4), lookAt: new THREE.Vector3(15.6, 2.3, -52.8), fov: 66 };
      } else if (camParam === 'chalet_textures') {
        this.walkPos.set(19.5, 0, -38.5);
        this.walkYaw = -Math.PI * 0.6;
        this.rudolf.setTransform(this.walkPos, this.walkYaw);
        this.chaletWorld.setZoneVisibility(false, this.walkPos);
        lock = { pos: new THREE.Vector3(17.5, 2.2, -37.0), lookAt: new THREE.Vector3(24.5, 2.2, -39.5), fov: 52 };
      } else if ((camParam === 'slope_day' || camParam === 'slope_night') && this.riderState) {
        const rp = this.riderState.position;
        this.riderState.speed = 0;
        lock = {
          pos: new THREE.Vector3(rp.x, rp.y + 2.8, rp.z - 10.6),
          lookAt: new THREE.Vector3(rp.x, rp.y + 2.45, rp.z + 14.0),
          fov: 64,
        };
      }
      if (lock) {
        this.evidenceCamLock = lock;
        this.camera.position.copy(lock.pos);
        this.camera.fov = lock.fov;
        this.camera.updateProjectionMatrix();
        this.camera.lookAt(lock.lookAt);
      }
    }
    const lookdevParam = params.get('lookdev');
    if (lookdevParam === 'clay' || lookdevParam === 'shiny' || lookdevParam === 'roughness') {
      this.evidenceLookDev = lookdevParam;
      this.applyLookDevOverride(lookdevParam);
    }

    // Opt-in diagnostic probe (read-only snapshot of live renderer counters)
    (window as unknown as Record<string, unknown>).__PERF_PROBE__ = () => {
      const sceneStats = this.postFX.getSceneStats();
      return {
        mode: this.mode,
        calls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        sceneCalls: sceneStats.calls,
        sceneTriangles: sceneStats.triangles,
        points: this.renderer.info.render.points,
        lines: this.renderer.info.render.lines,
        geometries: this.renderer.info.memory.geometries,
        textures: this.renderer.info.memory.textures,
        programs: this.renderer.info.programs?.length ?? 0,
        exposure: +this.renderer.toneMappingExposure.toFixed(4),
        toneMapping: this.renderer.toneMapping,
        pixelRatio: this.renderer.getPixelRatio(),
        directRender: this.postFX.isDirectRender(),
        shadowMapType: this.renderer.shadowMap.type,
        shadowMapSize: this.weather.sunLight.shadow.mapSize.x,
        shadowHalfExtent: this.weather.sunLight.shadow.camera.right,
        shadowBias: this.weather.sunLight.shadow.bias,
        shadowNormalBias: this.weather.sunLight.shadow.normalBias,
        shadowRadius: this.weather.sunLight.shadow.radius,
        sunIntensity: +this.weather.sunLight.intensity.toFixed(3),
        hemiIntensity: +this.weather.hemiLight.intensity.toFixed(3),
        fogDensity: this.weather.fog.density,
      };
    };

    // Opt-in tech gyms (?gym=shadows|materials|lighting) — zero impact when absent
    if (params.get('lookcheck') === '1') {
      this.installLookCheck();
    }
    const gymParam = params.get('gym') as TechGymId | null;
    if (gymParam === 'shadows' || gymParam === 'materials' || gymParam === 'lighting') {
      this.uiRoot.style.display = 'none';
      this.chaletWorld.group.visible = false;
      this.rudolf.root.visible = false;
      this.snowTrails.group.visible = false;
      this.contactShadow.mesh.visible = false;
      this.weather.snowPoints.visible = false;
      if (params.get('night') === '1') {
        this.weather.setTwilight(true);
        this.weather.setNightAurora(true);
      }
      const wParam = params.get('weather');
      if (wParam === 'sun' || wParam === 'snow' || wParam === 'blizzard') {
        this.weather.setWeather(wParam, true);
      }
      if (params.get('nopost') === '1') {
        if (this.postFX.gtaoPass) this.postFX.gtaoPass.enabled = false;
        if (this.postFX.bloomPass) this.postFX.bloomPass.enabled = false;
        if (this.postFX.colorGradePass) this.postFX.colorGradePass.enabled = false;
      }
      this.weather.setChaletExclusion(false);
      this.activeTechGym = createTechGym(gymParam, {
        scene: this.scene,
        weather: this.weather,
        sky: this.sky,
        snowUniforms: this.snowUniforms,
        params,
      });
      this.scene.add(this.activeTechGym.group);
      this.evidenceCamLock = {
        pos: this.activeTechGym.cameraPos.clone(),
        lookAt: this.activeTechGym.cameraLookAt.clone(),
        fov: this.activeTechGym.cameraFov,
      };
      this.camera.position.copy(this.evidenceCamLock.pos);
      this.camera.fov = this.evidenceCamLock.fov;
      this.camera.updateProjectionMatrix();
      this.camera.lookAt(this.evidenceCamLock.lookAt);
      this.postFX.setGtaoSceneEnabled(gymParam !== 'materials');
      this.postFX.invalidateSceneCache();
      this.renderer.shadowMap.needsUpdate = true;
    }

    this.lastFrameTime = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private applyLookDevOverride(mode: 'clay' | 'shiny' | 'roughness'): void {
    const clayMat = new THREE.MeshStandardMaterial({ color: 0x808080, roughness: 0.85, metalness: 0.0 });
    const shinyMat = new THREE.MeshStandardMaterial({ color: 0x777777, roughness: 0.16, metalness: 0.25 });
    const roughCache = new Map<THREE.Material, THREE.MeshBasicMaterial>();

    this.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (obj.name === 'AlpineSkyDome' || /mountain|backdrop/i.test(obj.name)) {
        if (mode === 'roughness') obj.visible = false;
        return;
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const nextMats = mats.map((raw) => {
        if (!raw || raw instanceof THREE.ShaderMaterial) return raw;
        if (raw.side === THREE.BackSide || raw.depthWrite === false) return raw;
        if (raw.transparent && raw.opacity < 0.52) return raw;
        // Preserve alpha-cutout pine foliage cards so LookDev never renders invisible cutouts as solid rectangles
        if (raw.alphaTest > 0) return raw;
        if (mode === 'clay') return clayMat;
        if (mode === 'shiny') return shinyMat;
        if (!(raw instanceof THREE.MeshStandardMaterial)) return raw;
        let cached = roughCache.get(raw);
        if (!cached) {
          const r = THREE.MathUtils.clamp(raw.roughness, 0, 1);
          cached = new THREE.MeshBasicMaterial({
            color: new THREE.Color(r, r, r),
            map: raw.roughnessMap ?? null,
          });
          roughCache.set(raw, cached);
        }
        return cached;
      });
      obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0]!;
    });
    if (this.evidenceLookDev) {
      this.postFX.invalidateSceneCache();
    }
  }

  private setMode(next: GameMode): void {
    this.footstepDistance = 0;
    if (this.pendingFinishOutcome && next !== 'FINISH') {
      this.pendingFinishOutcome = undefined;
      this.ui.setFinishCinematic(false);
    }
    this.lastVillageLocation = next === 'YARD' ? 'Заснеженный двор' : '';
    this.mode = next;
    this.paused = false;
    this.ui.setPaused(false);
    this.ui.setMode(next);
    this.postFX.setGtaoSceneEnabled(next === 'CHALET' || next === 'YARD');
    if (this.pendingAutoQualityApply && next !== 'RIDING' && next !== 'COUNTDOWN') {
      this.pendingAutoQualityApply = false;
      this.applySettings();
    }

    if (next === 'CHALET') {
      this.ui.setChaletLocation('Альпийское шале');
    } else if (next === 'YARD') {
      this.ui.setChaletLocation(this.lastVillageLocation);
    }
  }

  private canPause(): boolean {
    return this.mode === 'COUNTDOWN' || this.mode === 'RIDING' || this.mode === 'WIPEOUT' || this.mode === 'RECOVERY';
  }

  private setPaused(value: boolean): void {
    if (!this.canPause()) {
      return;
    }
    this.paused = value;
    if (value) this.footstepDistance = 0;
    this.ui.setPaused(value);
    if (value) this.ui.setSpeedLines(0);
  }

  private persistSession(): void {
    const location: 'chalet' | 'yard' = this.mode === 'YARD' || this.mode === 'GEAR_SELECT' ? 'yard' : 'chalet';
    this.savedSession = {
      location,
      weather: this.weather.getState().kind,
      lastTrackId: this.activeTrack.id,
      lastGear: this.activeGear,
      savedAt: Date.now(),
    };
    saveSession(this.savedSession);
    this.ui.setSavedSession(this.savedSession);
  }

  private startFreshChaletSession(): void {
    clearSavedSession();
    this.hasEntered = true;
    if (this.soundEnabled) {
      this.audio.unlock();
      this.audio.playUIClick();
    }
    this.audio.setMuted(!this.soundEnabled);
    this.weather.setWeather('snow', true);
    this.ui.setWeather('snow');
    this.returnToChalet();
    this.input.setEnabled(true);
    this.persistSession();
  }

  private continueSavedSession(): void {
    const saved = this.savedSession ?? loadSavedSession();
    this.hasEntered = true;
    if (this.soundEnabled) {
      this.audio.unlock();
      this.audio.playUIClick();
    }
    this.audio.setMuted(!this.soundEnabled);

    if (saved) {
      this.activeTrack = TRACKS[saved.lastTrackId] ?? TRACKS.sunnegga;
      this.activeGear = saved.lastGear;
      this.weather.setWeather(saved.weather, true);
      this.ui.setWeather(saved.weather);
      if (saved.location === 'yard') {
        this.returnToChalet();
        this.enterYard();
      } else {
        this.returnToChalet();
      }
    } else {
      this.returnToChalet();
    }
    this.input.setEnabled(true);
    this.persistSession();
  }

  private openMainMenuFromGame(): void {
    this.persistSession();
    this.returnToChalet();
    this.exitDeadline = 0;
    this.hasEntered = false;
    this.paused = false;
    this.updateAudio(0);
    this.input.setEnabled(false);
    this.ui.setSavedSession(this.savedSession);
  }

  private enterYard(): void {
    this.isSitting = false;
    const yardSpawn = this.chaletWorld.getYardEntrySpawn();
    this.walkPos.set(yardSpawn.x, yardSpawn.y, yardSpawn.z);
    this.walkYaw = Math.PI; // Facing -Z toward ski rack
    this.rudolf.setGear(null);
    this.rudolf.setTransform(this.walkPos, this.walkYaw);
    this.cameraCtrl.setOrbit(0, 0.31);
    // Start camera cleanly on the snowy porch looking straight down the lantern-lit path to the Ski Rack
    this.cameraCtrl.snapTo(
      { x: yardSpawn.x + 0.45, y: 2.65, z: yardSpawn.z + 1.85 },
      { x: 0.0, y: 1.4, z: yardSpawn.z - 6.8 },
      63,
    );
    this.setMode('YARD');
    if (this.hasEntered) this.persistSession();
    // The yard hint says the same thing while it is still on screen.
    if (isHintDismissed('yard')) {
      this.ui.showToast('Идите по тропинке с фонарями к стойке с лыжами');
    }
  }

  /** On an upright phone Rudolf starts a step further in, or the wall behind him pushes the camera onto his back. */
  private chaletSpawn(): Vec3 {
    const spawn = this.chaletWorld.getChaletEntrySpawn();
    if (this.camera.aspect < 1) spawn.z += 0.85;
    return this.chaletWorld.clampWalkPosition(spawn, true);
  }

  private enterChaletFromYard(): void {
    this.isSitting = false;
    this.rudolf.clearSnowball();
    const safeEntry = this.chaletSpawn();
    this.walkPos.set(safeEntry.x, safeEntry.y, safeEntry.z);
    this.walkYaw = 0; // Facing +Z toward grand hall & 2-story panoramic window
    this.rudolf.setGear(null);
    this.rudolf.setTransform(this.walkPos, this.walkYaw);
    this.cameraCtrl.setOrbit(Math.PI, 0.24);
    this.cameraCtrl.snapTo(
      { x: safeEntry.x + 0.4, y: 2.35, z: Math.max(-5.9, safeEntry.z - 2.2) },
      { x: 0.0, y: 2.1, z: 5.5 },
      60,
    );
    this.setMode('CHALET');
    if (this.hasEntered) this.persistSession();
  }

  private sitOnSofa(): void {
    const pose = this.chaletWorld.getSofaSitPose();
    this.isSitting = true;
    this.ui.setInteractionPrompt({ id: 'sofa', label: 'Встать с дивана', keyHint: 'E' });
    this.walkPos.set(pose.sitPos.x, pose.sitPos.y, pose.sitPos.z);
    this.walkYaw = pose.sitYaw;
  }

  private disposeRideVisuals(): void {
    this.ghostMesh?.dispose();
    this.ghostMesh = null;
    this.ghostPose = null;
    this.boostFX?.dispose();
    this.duelFX?.dispose();
    this.boostFX = this.duelFX = null;
    this.ui.clearRideCallouts();
    this.postFX.invalidateSceneCache();
  }

  private clearDuelRival(): void {
    if (this.duelVisual) {
      this.scene.remove(this.duelVisual.root);
      this.duelVisual.dispose();
      this.duelVisual = null;
    }
    this.duelState = null;
    this.duelNotifiedGrinchFinish = false;
  }

  public getKidsAssist(): boolean {
    return this.kidsAssist;
  }

  public setKidsAssist(enabled: boolean): void {
    this.kidsAssist = enabled;
    saveKidsAssist(enabled);
    if (this.riderState) setKidsAssist(this.riderState, enabled);
    this.ui.setKidsAssist(enabled);
  }

  /** Where the ghost rival is on this frame, null off the slope. */
  public getGhostPose(): GhostPose | null {
    return this.ghostPose;
  }

  /** Brings everything that belongs to a profile in line with the active one. */
  private applyProfile(): void {
    this.score.reloadFromProfile();
    if (!this.profileStore.getProfile(this.selectedGhostProfileId)) this.selectedGhostProfileId = 'auto';
    this.applyWardrobe();
    this.activeSlopeWorld?.syncOwnedStars(this.profileStore.getTrackStars(this.activeTrack.id));
    this.ui.setRecordProvider(this.score);
    this.syncProfileToUI();
  }

  private applyWardrobe(): void {
    const { equippedHat, equippedTrail } = this.profileStore.getActiveProfile();
    this.rudolf.setHat(equippedHat);
    this.boostFX?.setTrailStyle(equippedTrail);
  }

  private finishFitting(outcome: WardrobeOutcome): void {
    if (outcome.reason === 'not_enough_cookies') this.ui.showToast('Не хватает имбирного печенья');
    if (!outcome.ok) return;
    if (outcome.bought) this.audio.playWardrobeBuy();
    else this.audio.playUIClick();
    this.applyWardrobe();
  }

  /** Not in the middle of a run: its stars, score and ghost belong to whoever started it. */
  private selectProfile(id: string): void {
    if (this.canPause() || !this.profileStore.setActiveProfile(id)) return;
    if (this.selectedGhostProfileId === id) this.selectedGhostProfileId = 'auto';
    this.applyProfile();
  }

  private syncProfileToUI(): void {
    const active = this.profileStore.getActiveProfile();
    const today = getTodayKey();
    this.ui.setProfileState({
      active, profiles: this.profileStore.listProfiles(), maxProfiles: MAX_PROFILES,
      rank: getRankInfo(active.completedQuests), totalStars: this.profileStore.getTotalStars(),
    });
    this.ui.setCampaignProgress(this.profileStore.getCampaignProgress());
    this.ui.setClubData({
      hats: HATS, trails: TRAILS, quests: active.activeQuests, daily: getDailyRunSpec(today),
      dailyDone: active.adventStickers.includes(today), modifiers: MODIFIER_CATALOG,
      calendar: getAdventCalendarDays(active.adventStickers),
    });
  }

  private syncGhostOptions(trackId: TrackId = this.activeTrack.id, gear: GearType = this.activeGear): void {
    this.ui.setFamilyGhostOptions(listFamilyGhosts(this.profileStore, trackId, gear), this.selectedGhostProfileId);
  }

  private syncRunStarsHud(): void {
    this.ui.setRunStarsHud((this.activeSlopeWorld?.stars ?? []).map(({ index, collectedThisRun, alreadyOwned }) => (
      { index, collectedThisRun, alreadyOwned })));
  }

  private syncPowerUpHud(rider: RiderState): void {
    this.ui.setPowerUpHud({
      magnetSeconds: rider.magnetTimer, magnetEndless: this.activeModifiers.includes('magnet_bag'),
      shield: rider.shieldCharges > 0,
    });
  }

  /** The run of the day, from the club or straight from the main menu. */
  private startDailyRun(): void {
    if (this.soundEnabled) this.audio.unlock();
    this.audio.playUIClick();
    if (!this.hasEntered) {
      this.hasEntered = true;
      this.ui.hideMainMenu(true);
      this.input.setEnabled(true);
    }
    const daily = getDailyRunSpec();
    void this.startSlopeRun(daily.trackId, daily.gear, 'solo', daily);
  }

  private retryRun(): void {
    if (this.slopeReady) this.restartSlopeRunFast();
    else {
      const daily = this.isDailyRun ? getDailyRunSpec(this.dailyDateKey) : undefined;
      void this.startSlopeRun(this.activeTrack.id, this.activeGear, this.activeRunMode, daily);
    }
  }

  /** Back to the start gate of the same track, gear and mode in the world that is already built. */
  public restartSlopeRunFast(): void {
    if (!this.slopeReady || !this.activeSlopeWorld) return;
    this.clearDuelRival();
    this.ghostMesh?.reset();
    this.boostFX?.reset();
    this.duelFX?.reset();
    this.ui.clearRideCallouts();
    this.activeSlopeWorld.resetRun();
    this.snowDeform.clear();
    this.snowDeform.bindUniforms(this.snowUniforms);
    this.input.clearQueuedActions();
    this.metrics.recordInstantRestart();
    this.beginRun(RESTART_COUNTDOWN_SECONDS);
  }

  private async startSlopeRun(
    trackId: TrackId, gear: GearType, runMode: RunMode = 'solo', daily?: DailyRunSpec,
  ): Promise<void> {
    this.isDailyRun = daily !== undefined;
    this.dailyDateKey = daily?.dateKey ?? '';
    this.activeModifiers = daily ? [...daily.modifiers] : [];
    let resolvedTrackId = trackId;
    this.activeCampaignStageIndex = null;
    if (runMode === 'campaign') {
      const progress = this.profileStore.getCampaignProgress();
      const requested = getCampaignStageByTrack(trackId);
      const stageIdx = requested && isStageUnlocked(progress, requested.index)
        ? requested.index
        : getFrontierStageIndex(progress);
      this.activeCampaignStageIndex = stageIdx;
      resolvedTrackId = CAMPAIGN_STAGES[stageIdx]?.trackId ?? 'sunnegga';
    }
    this.activeTrack = TRACKS[resolvedTrackId] ?? TRACKS.sunnegga;
    this.activeGear = gear;
    this.activeRunMode = runMode;
    this.slopeReady = false;
    this.ui.setRunMode(runMode);
    this.clearDuelRival();
    this.disposeRideVisuals();
    this.ui.setRunLoading(true);
    // Let WebKit / Chromium actually paint "Загрузка трассы…" before synchronous mesh build starts
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );

    try {
      // Clean up previous slope world if any
      if (this.activeSlopeWorld) {
        this.scene.remove(this.activeSlopeWorld.group);
        this.activeSlopeWorld.dispose();
        this.activeSlopeWorld = null;
      }

      // Hide chalet while skiing the mountain
      this.chaletWorld.group.visible = false;
      this.weather.setTwilight(this.activeTrack.twilight === true);
      this.weather.setNightAurora(this.activeTrack.theme === 'night_aurora');
      this.weather.setGoldenHour(this.activeTrack.goldenHour === true);
      this.weather.setChaletExclusion(false);
      this.weather.setWeather(this.activeTrack.defaultWeather, true);
      this.ui.setWeather(this.activeTrack.defaultWeather);

      // Build mathematical surface + deterministic gifts & obstacles
      this.activeSurface = new TrackSurface(this.activeTrack);
      this.activeGifts = this.activeSurface.getGifts();
      const obstacles = this.activeSurface.getAllObstacles();

      this.activeSlopeWorld = new SlopeWorld(
        this.activeSurface,
        this.activeTrack,
        this.activeGifts,
        obstacles,
        this.snowUniforms,
        this.mobileLite,
      );
      this.activeSlopeWorld.setFastTerrain(this.fastTerrainEnabled);
      this.activeSlopeWorld.setIceReflectionsEnabled(this.iceReflectionsEnabled);
      await this.activeSlopeWorld.build();
      this.scene.add(this.activeSlopeWorld.group);
      this.boostFX = new BoostEffects();
      this.scene.add(this.boostFX.root);
      if (runMode === 'solo') {
        this.ghostMesh = new GhostRivalMesh();
        this.scene.add(this.ghostMesh.root);
      } else {
        this.duelFX = new BoostEffects();
        this.scene.add(this.duelFX.root);
      }
      this.postFX.setGtaoSceneEnabled(false);
      this.postFX.invalidateSceneCache();
      this.snowDeform.clear();
      this.snowDeform.bindUniforms(this.snowUniforms);
      // Pre-compile all slope/town/ice shaders up front so zero mid-ride Metal/D3D11 hitches occur
      const restoreCompile = this.activeSlopeWorld.prepareForCompile();
      try {
        this.compileForActiveTarget();
      } finally {
        restoreCompile();
      }
      this.slowFrameAccum = 0;
      this.slowFrameCount = 0;
    } finally {
      this.ui.setRunLoading(false);
    }

    this.physicsSurface = this.activeSlopeWorld.createPhysicsSurface();
    this.slopeReady = true;
    this.metrics.recordRunStart();
    this.beginRun(COUNTDOWN_SECONDS);
  }

  /** Puts Rudolf, the rivals, the score and the camera at the start gate of the built slope. */
  private beginRun(countdown: number): void {
    if (!this.physicsSurface || !this.activeSurface) return;
    // Initialize physics rider state
    this.riderState = createInitialRiderState(this.activeGear, this.physicsSurface);
    setKidsAssist(this.riderState, this.kidsAssist);
    setRunModifiers(this.riderState, this.activeModifiers);
    this.runBoostUses = this.runSlalomGates = this.runTricksCount = 0;
    this.runMaxStompStreak = this.runNewStars = this.lastSeenShieldBreakSeq = 0;
    this.pulledGifts.clear();
    this.activeSlopeWorld?.syncOwnedStars(this.profileStore.getTrackStars(this.activeTrack.id));
    this.applyWardrobe();
    this.syncRunStarsHud();
    this.syncPowerUpHud(this.riderState);
    this.syncGhostOptions();
    this.ui.setActiveModifiersHud(this.activeModifiers);
    this.prevRiderMode = this.riderState.mode;
    this.wasBoosting = false;
    this.lastSeenTrickSeq = 0;
    this.lastSeenImpactSeq = 0;
    this.lastSeenFeatureSeq = 0;
    this.lastSeenQuickUpSeq = 0;
    this.lastSeenJumpSeq = this.lastSeenLandingSeq = this.lastSeenCarveSeq = 0;
    this.nearMiss.reset();
    this.ui.setSpeedLines(0);
    this.physicsAccumulator = 0;
    this.pendingJump = false;
    this.pendingFlip = false;
    this.pendingRecover = false;

    // Show snow trails & equip gear on Rudolf
    this.rudolf.clearSnowball();
    this.rudolf.resetSquash();
    this.snowTrails.reset();
    this.snowTrails.group.visible = true;
    this.rudolf.setGear(this.activeGear);
    this.rudolf.updateRiding(0.016, this.riderState, this.weather.getState());

    // Snap chase camera at elevated angled perspective behind start gate
    const startPos = this.riderState.position;
    const camGroundY = this.activeSurface.sampleSurface(startPos.x, startPos.z - 4.4).height;
    const lookGroundY = this.activeSurface.sampleSurface(startPos.x, startPos.z + 6.5).height;
    this.cameraCtrl.snapTo(
      {
        x: startPos.x,
        y: Math.max(startPos.y + 3.1, camGroundY + 2.7),
        z: startPos.z - 4.4,
      },
      {
        x: startPos.x,
        y: THREE.MathUtils.lerp(startPos.y + 0.95, lookGroundY + 1.12, 0.62),
        z: startPos.z + 6.5,
      },
      56,
    );

    // Start score tracking & countdown
    this.score.startRun(this.activeTrack.id, this.activeGear, this.activeGifts.length);
    this.score.setScoreMultiplier(this.activeModifiers.includes('double_points') ? 2 : 1);
    const best = this.score.getBestRecord(this.activeTrack.id, this.activeGear);
    this.ghost.startRun(this.activeTrack, this.activeGear, this.activeSurface, best?.bestScore ?? 0, {
      profileStore: this.profileStore, rivalProfileId: this.selectedGhostProfileId,
    });
    this.ghostPose = this.ghostMesh ? this.ghost.sampleAt(0, this.activeSurface) : null;
    this.ghostMesh?.update(0, this.getGhostPose());

    // Spawn Grinch rival for Duel mode OR Campaign boss stages!
    const isCampaignBoss =
      this.activeRunMode === 'campaign' &&
      this.activeCampaignStageIndex !== null &&
      Boolean(CAMPAIGN_STAGES[this.activeCampaignStageIndex]?.isBoss);
    if ((this.activeRunMode === 'duel' || isCampaignBoss) && this.activeSurface) {
      this.duelState = createDuelRivalState(this.activeTrack, this.activeSurface, this.activeGifts.length);
      this.duelVisual = new DuelGrinchVisual(this.duelState.gear);
      this.duelVisual.update(0.016, this.elapsedTime, this.duelState, this.riderState.position);
      this.scene.add(this.duelVisual.root);
      const gearNames: Record<GearType, string> = {
        ski: 'Лыжи',
        snowboard: 'Сноуборд',
        sled: 'Санки',
        saucer: 'Ледянка',
      };
      this.ui.showToast(
        isCampaignBoss
          ? `👑 БОСС-ЭТАП! Обгони Грумма (${gearNames[this.duelState.gear]})`
          : `⚔ ДУЭЛЬ! Грумм выбрал: ${gearNames[this.duelState.gear]}`,
        3200,
      );
    }

    this.postFX.invalidateSceneCache();
    this.persistSession();
    this.countdownTimer = countdown;
    this.setMode('COUNTDOWN');
    const duelSnap = this.duelState ? buildDuelLiveSnapshot(this.duelState, this.riderState) : null;
    const campaignTarget = this.activeRunMode === 'campaign' && this.activeCampaignStageIndex !== null
      ? getCampaignLiveTarget(this.activeCampaignStageIndex)
      : null;
    this.ui.updateRidingHUD(this.riderState, this.score.getSnapshot(), this.activeTrack.name, this.activeTrack.difficulty, this.activeTrack, duelSnap, campaignTarget);
    this.ui.setCountdown(countdown > 1.7 ? '3' : 'ПОЕХАЛИ!');
  }

  private returnToChalet(): void {
    this.clearDuelRival();
    this.slopeReady = false;
    this.disposeRideVisuals();
    if (this.activeSlopeWorld) {
      this.scene.remove(this.activeSlopeWorld.group);
      this.activeSlopeWorld.dispose();
      this.activeSlopeWorld = null;
    }
    this.activeSurface = null;
    this.physicsSurface = null;
    this.activeGifts = [];
    this.riderState = null;

    this.snowTrails.reset();
    this.snowTrails.group.visible = false;
    this.contactShadow.hide();

    this.chaletWorld.group.visible = true;
    this.postFX.invalidateSceneCache();
    this.weather.setTwilight(false);
    this.weather.setNightAurora(false);
    this.weather.setGoldenHour(false);
    this.weather.setChaletExclusion(true);

    this.isSitting = false;
    const safeReturn = this.chaletSpawn();
    this.walkPos.set(safeReturn.x, safeReturn.y, safeReturn.z);
    this.walkYaw = 0;
    this.rudolf.setGear(null);
    this.rudolf.setTransform(this.walkPos, this.walkYaw);
    this.cameraCtrl.setOrbit(Math.PI, 0.22);
    this.cameraCtrl.snapTo(
      { x: safeReturn.x + 0.5, y: 2.35, z: Math.max(-5.9, safeReturn.z - 2.4) },
      { x: 0.0, y: 2.1, z: 5.5 },
      58,
    );

    this.setMode('CHALET');
  }

  private installLookCheck(): void {
    const visibility = new Map<THREE.Light, boolean>();
    const shadows = new Map<THREE.Light, boolean>();
    const normals = new Map<THREE.MeshStandardMaterial, THREE.Texture>();
    const roughness = new Map<THREE.MeshStandardMaterial, THREE.Texture>();
    let originalShadows: boolean | undefined;

    const toggleLights = (key: 'visible' | 'castShadow', saved: Map<THREE.Light, boolean>, enabled: boolean) => {
      if (enabled) {
        saved.forEach((value, light) => { light[key] = value; });
        saved.clear();
        return;
      }
      this.scene.traverse(object => {
        if (!(object instanceof THREE.Light)) return;
        if (!saved.has(object)) saved.set(object, object[key]);
        object[key] = false;
      });
    };
    const toggleMaps = (key: 'normalMap' | 'roughnessMap', saved: Map<THREE.MeshStandardMaterial, THREE.Texture>, enabled: boolean) => {
      if (enabled) {
        saved.forEach((texture, material) => {
          material[key] = texture;
          material.needsUpdate = true;
        });
        saved.clear();
        return;
      }
      this.scene.traverse(object => {
        if (!(object instanceof THREE.Mesh)) return;
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
          if (!(material instanceof THREE.MeshStandardMaterial) || !material[key]) continue;
          if (!saved.has(material)) saved.set(material, material[key]);
          material[key] = null;
          material.needsUpdate = true;
        }
      });
    };

    const hook = {
      getStats: () => {
        const stats = this.postFX.getSceneStats();
        return {
          mode: this.mode, sceneCalls: stats.calls, sceneTriangles: stats.triangles,
          programs: this.renderer.info.programs?.length ?? 0,
          glErr: this.renderer.getContext().getError(),
        };
      },
      setLightsEnabled: (enabled: boolean) => toggleLights('visible', visibility, enabled),
      setShadowsEnabled: (enabled: boolean) => {
        const shadowMap = this.renderer.shadowMap;
        if (enabled && originalShadows === undefined) return;
        originalShadows ??= shadowMap.enabled;
        shadowMap.enabled = enabled ? originalShadows : false;
        if (enabled) originalShadows = undefined;
        shadowMap.needsUpdate = true;
        toggleLights('castShadow', shadows, enabled);
      },
      setNormalMapsEnabled: (enabled: boolean) => toggleMaps('normalMap', normals, enabled),
      setRoughnessMapsEnabled: (enabled: boolean) => toggleMaps('roughnessMap', roughness, enabled),
      renderOnce: () => this.postFX.render(),
    };
    const target = window as unknown as Record<string, unknown>;
    target.__LOOK_CHECK__ = hook;
    this.cleanupLookCheck = () => {
      hook.setLightsEnabled(true);
      hook.setShadowsEnabled(true);
      hook.setNormalMapsEnabled(true);
      hook.setRoughnessMapsEnabled(true);
      if (target.__LOOK_CHECK__ === hook) delete target.__LOOK_CHECK__;
    };
  }

  private readonly loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    // Zero GPU/CPU draw when desktop window or browser tab is minimized/hidden
    if (document.hidden) {
      this.lastFrameTime = now;
      return;
    }

    // Pause heavy 3D rendering while opaque Main Menu covers the canvas (stops phone overheating in menu!)
    if (!this.hasEntered && this.renderedMenuWarmup && !this.activeTechGym) {
      this.lastFrameTime = now;
      return;
    }

    // Mobile frame pacing: prevents 90/120 Hz Android screens from burning GPU/CPU unnecessarily
    const elapsedMs = now - this.lastFrameTime;
    const isCalmMobile = (this.isTouch || this.isIOS) && (this.mode === 'CHALET' || this.mode === 'YARD');
    const frameMs = this.mode === 'FINISH' && !this.pendingFinishOutcome
      ? Math.max(this.targetFrameMs, 1000 / 30)
      : isCalmMobile
        ? Math.max(this.targetFrameMs, 1000 / 36)
        : this.targetFrameMs;
    if (elapsedMs < frameMs - 1.2) {
      return;
    }

    const rawDt = elapsedMs / 1000;
    this.lastFrameTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    this.impactFlash.update(dt);

    // Live FPS/thermal watchdog in Auto quality: step down on sustained slowdown in riding, chalet, or village
    const watchThermal =
      this.settings.quality === 'auto' &&
      this.hasEntered &&
      (this.mode === 'RIDING' || this.mode === 'CHALET' || this.mode === 'YARD') &&
      !this.paused &&
      !this.chessModal.isOpen() &&
      elapsedMs < 400;
    if (watchThermal) {
      this.slowFrameAccum += elapsedMs;
      this.slowFrameCount++;
      if (this.slowFrameAccum >= 3000 && this.slowFrameCount >= 20) {
        const avgMs = this.slowFrameAccum / this.slowFrameCount;
        this.slowFrameAccum = 0;
        this.slowFrameCount = 0;
        const current = this.resolvedQualityAndTuning().preset;
        // Account for 60 Hz VSync quantization on capped mobile frame rates (e.g. 45 FPS -> 33.3 ms frames).
        const slowThresholdMs = frameMs > 0 ? Math.max(44, frameMs * 1.65) : 34;
        if (avgMs > slowThresholdMs && current !== 'low') {
          this.autoQualityFloor = stepDownQuality(current);
          if (this.mode === 'RIDING') {
            // Defer full applySettings() until leaving RIDING so toggling shadows/directRender never freezes mid-run.
            this.pendingAutoQualityApply = true;
            const { tuning } = this.resolvedQualityAndTuning();
            this.weather.setSnowParticleBudget(tuning.snowParticles);
          } else {
            this.applySettings();
            this.ui.showToast('Автооптимизация графики для плавного FPS', 2600);
          }
        }
      }
    } else {
      this.slowFrameAccum = 0;
      this.slowFrameCount = 0;
    }

    this.update(dt, rawDt);
    // Avoid redundant/dual WebGL rendering while paused, in chess, context-lost, or while the Gear & Track 3D studio modal is open
    if (this.mode !== 'GEAR_SELECT' && !this.paused && !this.chessModal.isOpen() && !this.contextLost) {
      if (!this.renderer.shadowMap.autoUpdate) {
        this.shadowFrameCounter++;
        // Update directional sun shadows at 30 Hz (imperceptible on moving snow, cuts shadow draw calls in half)
        if (this.shadowFrameCounter <= 2 || this.shadowFrameCounter % 2 === 0) {
          this.renderer.shadowMap.needsUpdate = true;
        }
      }
      if (this.activeSlopeWorld?.needsFinishWarmup) {
        this.activeSlopeWorld.warmFinishEffects(() => this.postFX.render());
      } else {
        this.postFX.render();
      }
      if (!this.hasEntered) {
        this.renderedMenuWarmup = true;
      }
    }
  };

  private update(dt: number, rawDt = dt): void {
    // Global hotkeys (mute, weather 1/2/3, escape)
    if (this.input.consumeMuteToggle()) {
      const muted = this.audio.toggleMute();
      this.soundEnabled = !muted;
      saveSoundEnabled(this.soundEnabled);
      this.ui.setMuted(muted);
    }

    const weatherKey = this.input.consumeWeatherSwitch();
    if (weatherKey) {
      this.weather.setWeather(weatherKey);
      this.ui.setWeather(weatherKey);
    }

    if (this.input.consumeEscape()) {
      if (this.chessModal.isOpen()) {
        this.chessModal.close();
      } else if (this.mode === 'GEAR_SELECT') {
        this.closeGearSelect();
      } else if (this.canPause()) {
        this.setPaused(!this.paused);
      }
    }

    // While riding R means "back to the piste", in the pause menu and on the finish screen it restarts the run.
    if (this.paused || this.mode === 'FINISH' || this.mode === 'GEAR_SELECT') {
      const restart = this.input.consumeRecover();
      if (restart && this.slopeReady && !this.ui.isGearSelectOpen()) this.restartSlopeRunFast();
    }

    if (this.paused || this.chessModal.isOpen()) {
      this.updateAudio(dt);
      return;
    }

    this.elapsedTime += dt;

    if (this.activeTechGym) {
      if (this.evidenceCamLock) {
        this.camera.position.copy(this.evidenceCamLock.pos);
        this.camera.lookAt(this.evidenceCamLock.lookAt);
        this.camera.updateMatrixWorld();
      }
      if (this.activeTechGym.id !== 'shadows') {
        this.weather.update(dt, this.focusPosTmp.set(0, 0, 0), this.sky, this.snowUniforms);
      } else {
        this.sky.update(dt, this.weather.getState(), this.camera.position);
      }
      this.weather.snowPoints.visible = false;
      this.activeTechGym.update(dt, this.camera);
      (window as unknown as Record<string, unknown>).__TECH_GYM_METRICS__ = {
        ...this.activeTechGym.getMetrics(),
        exposure: +this.renderer.toneMappingExposure.toFixed(4),
        toneMapping: this.renderer.toneMapping,
        calls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        textures: this.renderer.info.memory.textures,
        geometries: this.renderer.info.memory.geometries,
        programs: this.renderer.info.programs?.length ?? 0,
      };
      return;
    }

    // Update mode-specific simulation
    let insideVillageBuilding = false;
    if (this.mode === 'CHALET' || this.mode === 'YARD' || (this.mode === 'GEAR_SELECT' && !this.activeSlopeWorld)) {
      insideVillageBuilding = this.updateChaletAndYard(dt);
    } else if (this.mode === 'COUNTDOWN') {
      this.updateCountdown(dt);
    } else if (this.mode === 'RIDING' || this.mode === 'WIPEOUT' || this.mode === 'RECOVERY') {
      this.updateRiding(dt);
    } else if (this.mode === 'FINISH' || (this.mode === 'GEAR_SELECT' && this.activeSlopeWorld)) {
      this.updateFinish(this.pendingFinishOutcome ? rawDt : dt);
    }

    // Update sky, weather, snow shader uniforms, and audio
    const focusPos =
      this.riderState && !this.chaletWorld.group.visible
        ? this.focusPosTmp.set(this.riderState.position.x, this.riderState.position.y, this.riderState.position.z)
        : this.walkPos;

    this.weather.update(dt, focusPos, this.sky, this.snowUniforms);
    this.sky.update(dt, this.weather.getState(), this.camera.position);
    updateTreeWind(this.elapsedTime, this.weather.getState(), this.sky.getSunDirection());

    const isInsideChalet = this.mode === 'CHALET';
    updateHeroRim(this.sky.getSunDirection(), this.weather.getState(), isInsideChalet);
    // Keep bright sunny outdoor snow razor-crisp (no washed-out glare), cozy chalet & snow slightly warmer
    const weatherKind = this.weather.getState().kind;
    const isTwilight = !this.chaletWorld.group.visible && this.activeTrack.twilight === true;
    const goldenHour = !this.chaletWorld.group.visible && this.activeTrack.goldenHour === true;
    this.diamondDust.visible = !this.mobileLite && !(this.chaletWorld.group.visible && (isInsideChalet || insideVillageBuilding));
    if (this.diamondDust.visible) {
      const aurora = !this.chaletWorld.group.visible && this.activeTrack.theme === 'night_aurora';
      const preset = aurora ? 'night_aurora' : isTwilight ? 'twilight' : goldenHour ? 'goldenHour' : weatherKind;
      const { tintHex, strength } = DUST_PRESETS[preset];
      this.diamondDust.update(this.elapsedTime, focusPos, tintHex, strength);
    }
    this.postFX.updateGodRays(
      this.sky.getSunDirection(),
      this.godRaysEnabled && !isInsideChalet,
      isTwilight ? 0.30 : weatherKind === 'blizzard' ? 0 : goldenHour ? 0.78 : weatherKind === 'sun' ? 0.62 : 0.16,
      isTwilight ? 0x99d9ff : goldenHour ? 0xffcc88 : 0xffe4b0,
    );
    const directBoost = this.postFX.isDirectRender() ? 0.04 : 0.0;
    const targetExposure = (!isInsideChalet && weatherKind === 'sun' ? 0.94 : isInsideChalet ? 1.04 : 1.01) + directBoost;
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(
      this.renderer.toneMappingExposure,
      targetExposure,
      1 - Math.exp(-dt * 3.5),
    );

    this.updateAudio(dt);
  }

  /**
   * Touch browsers let audio start at the end of a tap rather than on its first contact, and iOS can park
   * a running context later on. So every gesture tries again until the context really runs.
   */
  private readonly unlockAudio = (ev?: Event): void => {
    if (ev && 'repeat' in ev && (ev as KeyboardEvent).repeat) return;
    if (!this.soundEnabled || (this.hasEntered && this.audio.isRunning())) return;
    this.audio.unlock();
    // The main menu stops the simulation loop after its warmup frame.
    if (!this.hasEntered) this.updateAudio(0);
  };

  private updateAudio(dt: number): void {
    this.audio.update(dt, {
      mode: this.mode,
      paused: this.paused,
      inMainMenu: !this.hasEntered,
      trackDifficulty: this.activeTrack.difficulty,
      twilight: this.activeTrack.twilight,
      isInsideChalet: this.mode === 'CHALET',
      weather: this.weather.getState(),
      rider: this.paused ? undefined : this.riderState ?? undefined,
      fireplaceIntensity: 1 + this.chaletWorld.getFireBoost(),
    });
  }

  private getWalkSurface(x: number, z: number): 'snow' | 'cobble' | 'wood' | 'stone' {
    const stairs = SAVOYARD_STAIRS;
    if (
      (Math.abs(x) < 7.85 && z > -6.85 && z < 6.85) ||
      villageFloor(x, z) || containsXZ(SAVOYARD_PORCH, x, z) ||
      (x >= stairs.minX && x <= stairs.maxX && z >= stairs.topZ && z <= stairs.bottomZ)
    ) return 'wood';
    if (
      (Math.abs(x) < 2.4 && z <= -6.5 && z >= -24.5) ||
      Math.hypot(x, z + 42) < 12.2 ||
      (Math.abs(x) < 4.5 && z <= -19 && z >= -36)
    ) return 'cobble';
    return 'snow';
  }

  private updateFootsteps(distance: number): void {
    if (!Number.isFinite(distance) || distance <= 0) {
      this.footstepDistance = 0;
      return;
    }
    this.footstepDistance += distance;
    if (this.footstepDistance >= FOOTSTEP_DISTANCE) {
      this.footstepDistance %= FOOTSTEP_DISTANCE;
      const surface = this.getWalkSurface(this.walkPos.x, this.walkPos.z);
      this.audio.playFootstep(surface, this.footstepIndex++);
    }
  }

  /** Returns whether the current village room has indoor camera bounds. */
  private updateChaletAndYard(dt: number): boolean {
    this.chaletWorld.update(dt, this.elapsedTime, this.weather.getState(), this.sky.getSunDirection(), this.walkPos);

    const orbit = this.input.getOrbitDelta();
    const zoom = this.input.consumeZoomDelta();
    if (this.hasEntered && this.mode !== 'GEAR_SELECT') {
      this.cameraCtrl.applyOrbitDelta(orbit.yaw, orbit.pitch);
      this.cameraCtrl.applyZoomDelta(zoom);
    }

    const inChalet = this.mode === 'CHALET';
    let speed = 0;
    let walkDistance = 0;
    let walkX = 0;
    let walkZ = 0;

    if (this.hasEntered && this.mode !== 'GEAR_SELECT') {
      const walk = this.input.getWalkVector();
      walkX = walk.x;
      walkZ = walk.z;
      const hasMove = Math.abs(walk.z) > 0.01 || Math.abs(walk.x) > 0.01;

      if (this.isSitting) {
        if (this.input.consumeJump() || this.input.consumeInteract() || hasMove) {
          this.standUp();
        }
      } else {
        // Move relative to camera horizontal direction
        if (hasMove) {
          this.camera.getWorldDirection(this.camForwardTmp);
          this.camForwardTmp.y = 0;
          if (this.camForwardTmp.lengthSq() < 1e-4) this.camForwardTmp.set(0, 0, 1);
          this.camForwardTmp.normalize();

          this.camRightTmp.set(-this.camForwardTmp.z, 0, this.camForwardTmp.x);
          this.moveDirTmp
            .set(0, 0, 0)
            .addScaledVector(this.camForwardTmp, walk.z)
            .addScaledVector(this.camRightTmp, walk.x);

          if (this.moveDirTmp.lengthSq() > 1e-4) {
            this.moveDirTmp.normalize();
            const { x: prevX, z: prevZ } = this.walkPos;
            this.walkPos.addScaledVector(this.moveDirTmp, WALK_SPEED * dt);
            const clamped = this.chaletWorld.clampWalkPosition(this.walkPos, inChalet);
            this.walkPos.set(clamped.x, clamped.y, clamped.z);

            const actualDx = clamped.x - prevX;
            const actualDz = clamped.z - prevZ;
            walkDistance = Math.hypot(actualDx, actualDz);
            speed = Math.min(WALK_SPEED, walkDistance / Math.max(dt, 1e-4));
            const targetYaw = speed > 0.25
              ? Math.atan2(actualDx, actualDz)
              : Math.atan2(this.moveDirTmp.x, this.moveDirTmp.z);
            let diff = targetYaw - this.walkYaw;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            this.walkYaw += diff * Math.min(1, 10 * dt);
          }
        }

        // Check nearest interactable
        const nearest = this.chaletWorld.findNearestInteractable(this.walkPos, inChalet);
        const holdingSnowball = !inChalet && this.rudolf.isHoldingSnowball();
        this.ui.setInteractionPrompt(
          nearest ?? (holdingSnowball ? { id: 'snowballs', label: 'Бросить снежок', keyHint: 'Пробел' } : null),
        );

        // Consume even with nothing in reach, so a stray press can't fire at the next object.
        const interactPressed = this.input.consumeInteract();
        if (nearest && interactPressed) {
          this.handleInteraction(nearest.id);
        }

        // Yard Snowball Fight (2-step): 1st press picks up & packs a snowball in hand; 2nd press throws it at Грумм!
        if (!inChalet && this.input.consumeJump()) {
          const act = this.rudolf.triggerSnowballAction();
          if (act === 'picked_up') {
            this.chaletWorld.startYardSnowballFight();
            this.audio.playUIClick();
            this.ui.showToast(`Рудольф берёт снежок! Нажмите ${isTouchDevice() ? '«Бросить!»' : 'Пробел'} ещё раз`, 2200);
          } else if (act === 'thrown') {
            this.chaletWorld.startYardSnowballFight();
          }
        }
      }
    } else {
      this.ui.setInteractionPrompt(null);
    }
    const sbStage = this.rudolf.getSnowballStage();
    this.ui.setYardSnowballState(
      inChalet
        ? 'idle'
        : this.rudolf.isHoldingSnowball()
          ? 'holding'
          : sbStage === 'scoop' || sbStage === 'pack'
            ? 'crafting'
            : 'idle',
    );

    const yardSnowballEv = this.chaletWorld.updateYardSnowballFight(
      dt,
      this.elapsedTime,
      this.walkPos,
      inChalet || this.mode === 'GEAR_SELECT',
    );
    if (yardSnowballEv && yardSnowballEv.kind !== 'grinch_throw') {
      this.rudolf.triggerSquash(1.07);
      triggerHaptic('snowballHit');
      if (yardSnowballEv.kind === 'player_hit_grinch') {
        this.audio.playGiftPickup(3, true);
        this.ui.showToast(yardSnowballEv.message, 2200);
      } else if (yardSnowballEv.kind === 'grinch_hit_player') {
        this.impactFlash.trigger({ ...this.walkPos, y: this.walkPos.y + 1 }, 0xffe096, 6.5, 0.10);
        this.audio.playTreeImpact();
        this.ui.showToast(yardSnowballEv.message, 2200);
      }
    }

    if (this.firewoodAnimTimer > 0) {
      this.firewoodAnimTimer = Math.max(0, this.firewoodAnimTimer - dt);
    }
    if (this.cocoaAnimTimer > 0) {
      this.cocoaAnimTimer = Math.max(0, this.cocoaAnimTimer - dt);
    }
    if (this.tangerineAnimTimer > 0) {
      this.tangerineAnimTimer = Math.max(0, this.tangerineAnimTimer - dt);
    }
    if (speed > 0.28) {
      this.cocoaAnimTimer = 0;
      this.tangerineAnimTimer = 0;
    }

    let activity: RudolfChaletActivity = 'idle';
    if (this.isSitting) {
      activity = 'sit_sofa';
    } else if (this.tangerineAnimTimer > 0) {
      activity = 'eat_tangerine';
    } else if (this.cocoaAnimTimer > 0) {
      activity = 'drink_cocoa';
    } else if (this.firewoodAnimTimer > 0) {
      activity = 'add_firewood';
    } else if (speed > 0.1) {
      activity = 'walk';
    }

    // Ignore doorway teleports and movement blocked by a wall.
    const stillWalking = activity === 'walk' && this.mode === (inChalet ? 'CHALET' : 'YARD');
    this.updateFootsteps(stillWalking ? walkDistance : 0);
    this.rudolf.updateChalet(dt, {
      position: this.walkPos,
      yaw: this.walkYaw,
      speed,
      activity,
      weather: this.weather.getState(),
    });
    if (!inChalet && this.rudolf.consumeSnowballRelease()) {
      const handOrigin = this.rudolf.getThrowHandWorldPosition(this.handOriginTmp);
      if (this.chaletWorld.throwYardSnowball(handOrigin, this.walkYaw, true)) {
        this.rudolf.triggerSquash(1.07);
        triggerHaptic('snowballThrow');
        this.audio.playJump();
      }
    }
    this.chaletWorld.setZoneVisibility(inChalet, this.walkPos);
    const zone = inChalet ? null : this.chaletWorld.getVillageZoneInfo(this.walkPos);
    if (zone && this.mode === 'YARD' && zone.label !== this.lastVillageLocation) {
      this.lastVillageLocation = zone.label;
      this.ui.setChaletLocation(zone.label);
    }
    const indoors = inChalet || Boolean(zone?.indoorBounds);
    this.chaletWorld.updateWalkFootprints(this.walkPos, this.walkYaw, speed, indoors);
    if (!indoors && speed > 0.25) {
      this.snowDeform.stampFootstep(this.walkPos.x, this.walkPos.z);
      this.snowDeform.bindUniforms(this.snowUniforms);
    }
    this.chaletWorld.setTableMugVisible(!this.rudolf.isHoldingCocoaMug());

    const sofaPose = this.chaletWorld.getSofaSitPose();
    if (this.evidenceCamLock) {
      this.camera.position.copy(this.evidenceCamLock.pos);
      this.camera.lookAt(this.evidenceCamLock.lookAt);
    } else {
      this.cameraCtrl.updateChalet(dt, {
        playerPos: this.walkPos,
        playerYaw: this.walkYaw,
        isInside: indoors,
        isMainChalet: inChalet,
        isSitting: this.isSitting,
        walkSpeed: speed,
        walkInputX: walkX,
        walkInputZ: walkZ,
        isUserOrbiting: this.input.isPointerDragging(),
        chaletBounds: zone?.indoorBounds ?? this.chaletWorld.getChaletBounds(),
        sofaCamera: {
          position: sofaPose.cameraPos,
          lookAt: sofaPose.cameraLookAt,
        },
      });
    }
    this.chaletWorld.updateCameraOcclusion(this.camera.position, this.walkPos);
    return zone?.indoorBounds != null;
  }

  private handleInteraction(id: InteractablePrompt['id']): void {
    if (this.soundEnabled) this.audio.unlock();
    if (id === 'pub_ale') {
      this.chaletWorld.triggerPubToast();
      this.audio.playCocoaSip();
      this.ui.showToast('С Новым годом! Гости паба «Зелёный олень» дружно поднимают кружки эля!');
    } else if (id === 'grumm_workbench') {
      this.chaletWorld.triggerGrummWorkshopSpark();
      this.audio.playUIClick();
      this.ui.showToast('Мастерская Грумма: деревянные игрушки, чертежи и банки со светлячками!');
    } else if (id === 'carousel') {
      this.chaletWorld.boostCarousel();
      this.audio.playGiftPickup(2, false);
      this.ui.showToast('Карусель закружилась быстрее!');
    } else if (id === 'savoyard_cocoa') {
      this.chaletWorld.triggerSavoyardTreat();
      this.audio.playCocoaSip();
      this.ui.showToast('Горячее какао и свежий савойский крендель — тепло и уютно!');
    } else if (id === 'chess') {
      this.audio.playUIClick();
      this.ui.setInteractionPrompt(null);
      this.chessModal.show();
    } else if (id === 'fireplace') {
      this.chaletWorld.stokeFire();
      this.audio.boostFirewood();
      this.rudolf.triggerFirewoodGesture();
      this.firewoodAnimTimer = 0.85;
      this.ui.showToast('Дрова подброшены — в камине стало ещё теплее!');
    } else if (id === 'sofa') {
      this.sitOnSofa();
    } else if (id === 'cocoa') {
      this.tangerineAnimTimer = 0;
      this.rudolf.triggerCocoaSip();
      this.audio.playCocoaSip();
      this.cocoaAnimTimer = COCOA_SIP_DURATION;
      this.ui.showToast('Рудольф взял кружку какао и пьёт через трубочку!');
    } else if (id === 'tangerines') {
      const res = this.chaletWorld.eatTangerine();
      if (res.refilled) {
        this.audio.playUIClick();
        this.ui.showToast('Ваза снова полна свежих новогодних мандаринок!');
      } else {
        this.cocoaAnimTimer = 0;
        this.rudolf.triggerEatTangerine();
        this.audio.playEatTangerine();
        this.tangerineAnimTimer = TANGERINE_EAT_DURATION;
        const msg =
          res.remaining > 0
            ? `Рудольф чистит мандаринку и ест по долькам! Осталось: ${res.remaining}`
            : 'Последняя мандаринка съедена — скоро появятся свежие!';
        this.ui.showToast(msg);
      }
    } else if (id === 'door_exit' || id === 'door_enter') {
      this.chaletWorld.triggerDoorOpen();
      this.audio.playUIClick();
      if (id === 'door_exit') this.enterYard();
      else this.enterChaletFromYard();
    } else if (id === 'ski_rack') {
      this.audio.playUIClick();
      this.ui.setInteractionPrompt(null);
      this.setMode('GEAR_SELECT');
    } else if (id === 'snowballs') {
      if (this.rudolf.isHoldingSnowball()) {
        this.audio.playUIClick();
        this.ui.showToast(`Снежок уже в руке — нажмите ${isTouchDevice() ? '«Бросить!»' : 'Пробел'}, чтобы бросить!`, 2000);
      } else if (!this.rudolf.isCraftingOrThrowingSnowball()) {
        this.rudolf.triggerSnowballPickup();
        this.chaletWorld.startYardSnowballFight();
        this.audio.playUIClick();
        this.ui.showToast(`Рудольф берёт снежок! Нажмите ${isTouchDevice() ? '«Бросить!»' : 'Пробел'} ещё раз`, 2200);
      }
    }
    // Door transitions reset the pose, so kick the spring after placing Rudolf.
    if (
      id === 'door_exit' || id === 'door_enter' || id === 'pub_ale' ||
      id === 'grumm_workbench' || id === 'carousel' || id === 'savoyard_cocoa'
    ) {
      this.rudolf.triggerSquash(1.05);
      triggerHaptic('door');
    }
  }

  private updateCountdown(dt: number): void {
    this.countdownTimer -= dt;
    if (this.countdownTimer > 1.7) {
      this.ui.setCountdown('3');
    } else if (this.countdownTimer > 0.9) {
      this.ui.setCountdown('2');
    } else if (this.countdownTimer > 0.15) {
      this.ui.setCountdown('1');
    } else if (this.countdownTimer > -0.35) {
      this.ui.setCountdown('ПОЕХАЛИ!');
      if (this.mode === 'COUNTDOWN') {
        this.setMode('RIDING');
      }
    }

    if (this.activeSlopeWorld) {
      this.activeSlopeWorld.update(dt, this.elapsedTime, this.weather.getState(), this.sky.getSunDirection());
    }
    if (this.riderState) {
      const sampleGroundY = this.activeSurface
        ? (x: number, z: number) => this.activeSurface!.sampleSurface(x, z).height
        : undefined;
      this.rudolf.updateRiding(dt, this.riderState, this.weather.getState());
      if (this.duelState && this.duelVisual) {
        this.duelVisual.update(dt, this.elapsedTime, this.duelState, this.riderState.position);
      }
      this.updateContactShadow();
      this.ghostMesh?.update(dt, this.getGhostPose());
      this.cameraCtrl.updateRiding(dt, this.riderState, 'COUNTDOWN', sampleGroundY);
    }
  }

  private updateRiding(dt: number): void {
    if (!this.riderState || !this.activeSurface || !this.physicsSurface || !this.activeSlopeWorld) return;

    if (this.evidenceCamLock) {
      this.riderState.speed = 0;
      const ws = this.weather.getState();
      this.rudolf.updateRiding(dt, this.riderState, ws);
      this.activeSlopeWorld.update(dt, this.elapsedTime, ws, this.sky.getSunDirection(), this.riderState.position);
      this.updateContactShadow();
      this.camera.position.copy(this.evidenceCamLock.pos);
      this.camera.lookAt(this.evidenceCamLock.lookAt);
      return;
    }

    const rawInput = this.input.getRiderInput();
    // Latch edge-triggered presses so high-refresh frames (>120 Hz) never drop them
    if (rawInput.jumpPressed) this.pendingJump = true;
    if (rawInput.flipPressed) this.pendingFlip = true;
    if (rawInput.recoverPressed) this.pendingRecover = true;

    // Facing +Z with chase camera behind at -Z: screen-right is -X, so invert steer sign
    const riderInput = {
      ...rawInput,
      steer: -rawInput.steer,
      jumpPressed: this.pendingJump,
      flipPressed: this.pendingFlip,
      recoverPressed: this.pendingRecover,
    };
    const weatherState = this.weather.getState();

    // Fixed 120 Hz physics stepping with previous-position capture for render-frame interpolation (B4.1)
    this.prevRiderPos.set(
      this.riderState.position.x,
      this.riderState.position.y,
      this.riderState.position.z,
    );
    this.hasPrevRiderPos = true;
    this.physicsAccumulator += Math.min(dt, 0.05);
    const previousZ = this.riderState.position.z;
    const wasInLoop = this.riderState.inLoop;
    const wasGrinding = this.riderState.grinding;
    let stepInput = riderInput;

    while (this.physicsAccumulator >= FIXED_DT) {
      stepRiderPhysics(this.riderState, stepInput, this.physicsSurface, weatherState, FIXED_DT);
      this.pendingJump = false;
      this.pendingFlip = false;
      this.pendingRecover = false;
      stepInput = {
        ...stepInput,
        jumpPressed: false,
        flipPressed: false,
        recoverPressed: false,
      };
      this.physicsAccumulator -= FIXED_DT;
    }

    const { position, progress } = this.riderState;
    const surface = this.activeSurface.sampleSurface(position.x, position.z);
    const lateral = THREE.MathUtils.clamp((position.x - surface.centerX) / surface.trackHalfWidth, -1.5, 1.5);
    if (!wasInLoop && this.riderState.inLoop) this.audio.playLoopBoost();
    for (const tower of this.activeTrack.clockTowers ?? []) {
      if (previousZ < tower.z && position.z >= tower.z && Math.abs(position.x - surface.centerX) < tower.halfWidth) {
        this.score.addBonusPoints(300);
        this.score.recordEvent(progress, lateral, 'trick');
        this.audio.playClockChime();
        this.ui.showTrickPopup('БОЙ КУРАНТОВ +300!');
      }
    }
    if (this.activeSlopeWorld.updateTown(dt, position) && this.riderState.mode === 'ground') {
      bounceSkater(this.riderState);
      this.audio.playSkaterBoing();
      this.ui.showTrickPopup('ОЙ, ГРУММ НА КАТКЕ!');
    }
    this.activeSlopeWorld.highlightRail(this.riderState.railId ?? null);
    if (!wasGrinding && this.riderState.grinding) {
      this.score.recordEvent(progress, lateral, 'rail');
      this.audio.playRailLand();
    }
    if (wasGrinding && !this.riderState.grinding) this.audio.playRailLand(true);

    // A buffered hop can land and take off again within one frame, so pops are counted rather than inferred
    const popped = this.riderState.jumpSeq !== this.lastSeenJumpSeq;
    this.lastSeenJumpSeq = this.riderState.jumpSeq;
    if (popped || (this.riderState.mode === 'air' && this.prevRiderMode === 'ground')) {
      this.rudolf.triggerSquash(1.14);
      triggerHaptic('jump');
      this.audio.playJump();
    }

    if (this.riderState.boostActive && !this.wasBoosting) {
      const position = this.riderState.position;
      this.impactFlash.trigger({ ...position, y: position.y + 0.8 }, 0x6ce5ff, 10, 0.16);
      this.runBoostUses++;
      this.rudolf.triggerSquash(1.12);
      triggerHaptic('boost');
      this.audio.playTurboBoost();
    }
    this.wasBoosting = this.riderState.boostActive;

    // Detect mode transitions for audio & score
    if (this.riderState.mode !== this.prevRiderMode) {
      if (this.riderState.mode === 'wipeout') {
        this.audio.playWipeout();
        this.score.onWipeout();
        this.score.recordEvent(progress, lateral, 'wipeout');
        this.setMode('WIPEOUT');
        if (!this.wipeoutHintShown) {
          this.wipeoutHintShown = true;
          this.ui.showToast(`Кувырок! Жми ${isTouchDevice() ? '«Прыжок»' : 'Пробел или R'} — быстрый подъём`, 2200);
        }
      } else if (this.riderState.mode === 'recover') {
        this.setMode('RECOVERY');
      } else if (this.riderState.mode === 'ground' && this.mode !== 'RIDING') {
        this.setMode('RIDING');
      }
      this.prevRiderMode = this.riderState.mode;
    }

    // The Snow Shield took a fall for the rider
    if (this.riderState.shieldBreakSeq !== this.lastSeenShieldBreakSeq) {
      this.lastSeenShieldBreakSeq = this.riderState.shieldBreakSeq;
      this.audio.playShieldBreak();
      this.boostFX?.shatterShield(position);
      this.ui.showTrickPopup('❄ ЩИТ СПАС!');
    }

    // Detect physical tree & B-Net fence impacts for 3D shudder, canopy snowfall, trauma² & audio
    const impact = this.riderState.lastImpact;
    if (impact && impact.seq !== this.lastSeenImpactSeq) {
      this.lastSeenImpactSeq = impact.seq;
      if (impact.kind === 'tree' || impact.kind === 'fence') {
        const energy = computeImpactEnergy(impact.speed, impact.kind);
        this.rudolf.triggerSquash(0.85);
        triggerHaptic('impact', energy);
        this.cameraCtrl.addTrauma(energy * SURFACE_IMPACTS[impact.kind].traumaScale);
        if (impact.kind === 'tree') {
          if (energy > 0.45 && !this.duelState && this.mode === 'RIDING') {
            this.visualHitStopTimer = Math.max(this.visualHitStopTimer, SURFACE_IMPACTS.tree.hitStopMs / 1000);
          }
          this.activeSlopeWorld.triggerTreeImpact(impact.x, impact.z, impact.dirX, impact.dirZ, impact.speed);
          this.snowTrails.spray.emitTreeSnowfall({ x: impact.x, y: impact.y, z: impact.z }, impact.speed);
          this.audio.playTreeImpact(energy);
        } else {
          this.audio.playFenceCatch(energy);
        }
      }
    }

    // Touchdown: thump, trauma² and snow scaled by unified impact energy (B7.1, B7.2)
    const landing = this.riderState.lastLanding;
    const tricked = this.riderState.trickSeq !== this.lastSeenTrickSeq;
    const perfect = landing?.perfect && landing.seq !== this.lastSeenLandingSeq;
    if (landing && landing.seq !== this.lastSeenLandingSeq) {
      this.lastSeenLandingSeq = landing.seq;
      const landKind = landing.rail ? 'rail' : this.riderState.snowType;
      const energy = computeImpactEnergy(landing.impact, landKind);
      this.rudolf.triggerSquash(Math.max(0.80, 0.94 - energy * 0.12));
      triggerHaptic('land', energy);
      if (!landing.rail && landing.airTime > 0.18) {
        this.cameraCtrl.addTrauma(energy * SURFACE_IMPACTS[landKind].traumaScale);
        this.audio.playLanding(energy);
      }
      if (landing.perfect) {
        const streak = landing.stompStreak ?? this.riderState.stompStreak;
        this.runMaxStompStreak = Math.max(this.runMaxStompStreak, streak);
        this.audio.playPerfectStomp(streak);
        this.boostFX?.stomp(position, this.riderState.surfaceNormal, streak);
      }
      if (landing.stomp) {
        this.score.boostCombo(tricked ? 2 : 1);
        this.rudolf.celebrateStomp();
        if (!tricked) {
          const points = stompPoints(landing.airTime);
          this.score.addBonusPoints(points);
          if (!perfect) this.ui.showTrickPopup(`ЧИСТЫЙ СТОМП! +${points}`);
        }
      }
    }

    // Linked clean carves carry a running combo from one gift to the next
    if (this.riderState.carveSeq !== this.lastSeenCarveSeq) {
      this.lastSeenCarveSeq = this.riderState.carveSeq;
      this.score.sustainCombo(1);
    }

    // Detect stomped airborne tricks (spins & grabs)
    if (tricked) {
      this.lastSeenTrickSeq = this.riderState.trickSeq;
      if (this.riderState.lastTrickBonus > 0) {
        this.score.addTrickPoints(this.riderState.lastTrickBonus);
        this.runTricksCount++;
        // A grind also increments trickSeq on exit. Its entry already has a rail marker.
        if (!wasGrinding) this.score.recordEvent(progress, lateral, 'trick');
        if (this.riderState.mode !== 'air') this.audio.playTrickStomp(this.riderState.lastTrickBonus);
      }
      if (!perfect && this.riderState.lastTrickText) {
        const stomp = this.riderState.stompBoost > 0 ? '  ЧИСТЫЙ СТОМП!' : '';
        const doubled = this.activeModifiers.includes('double_points') ? ' ×2' : '';
        this.ui.showTrickPopup(this.riderState.lastTrickText + doubled + stomp);
      }
    }

    // Quick get-up after a tumble: back on the piste with a small boost and 1.5 s shield
    if (this.riderState.quickUpSeq !== this.lastSeenQuickUpSeq) {
      this.lastSeenQuickUpSeq = this.riderState.quickUpSeq;
      this.audio.playQuickUp();
      this.ui.showTrickPopup('БЫСТРЫЙ ПОДЪЁМ!');
    }

    // Turbo arches, bonus slalom gates and snowmen
    const feature = this.riderState.lastFeature;
    if (feature && feature.seq !== this.lastSeenFeatureSeq) {
      this.lastSeenFeatureSeq = feature.seq;
      this.activeSlopeWorld.triggerFeature(feature);
      if (feature.points > 0) this.score.addBonusPoints(feature.points);
      if (feature.text) this.ui.showTrickPopup(feature.text);
      if (feature.kind === 'turbo_gate') {
        this.rudolf.triggerSquash(1.12);
        triggerHaptic('boost');
        this.impactFlash.trigger({ x: feature.x, y: feature.y + 1, z: feature.z }, 0x6ce5ff, 10, 0.16);
        this.audio.playTurboBoost();
      } else if (feature.kind === 'slalom_gate') {
        this.runSlalomGates++;
        addBoostCharge(this.riderState, BOOST_CHARGE.slalom);
        this.audio.playSlalomGate(Math.max(1, Math.round((feature.points - 100) / 50)));
      } else if (feature.kind === 'snowman') {
        this.audio.playSnowmanPoof(feature.cleared);
        if (!feature.cleared) {
          this.impactFlash.trigger({ x: feature.x, y: feature.y + 1, z: feature.z }, 0xe6f4ff, 8.5, 0.12);
          const energy = computeImpactEnergy(feature.speed, 'snowman');
          this.rudolf.triggerSquash(0.88);
          triggerHaptic('impact', energy);
          this.cameraCtrl.addTrauma(energy * SURFACE_IMPACTS.snowman.traumaScale);
          if (energy > 0.4 && !this.duelState && this.mode === 'RIDING') {
            this.visualHitStopTimer = Math.max(this.visualHitStopTimer, SURFACE_IMPACTS.snowman.hitStopMs / 1000);
          }
          this.snowTrails.spray.emitTreeSnowfall({ x: feature.x, y: feature.y, z: feature.z }, feature.speed);
        }
      } else if (feature.cleared) {
        this.audio.playSnowmanPoof(true);
      }
    }

    // Check gift collection
    const rx = this.riderState.position.x;
    const ry = this.riderState.position.y + 0.8;
    const rz = this.riderState.position.z;
    const reach = giftReach(this.riderState);

    const magnetTarget = { x: rx, y: ry, z: rz };
    for (const gift of this.activeGifts) {
      if (gift.collected) continue;
      const dx = gift.x - rx;
      const dy = (gift.y + 0.5) - ry;
      const dz = gift.z - rz;
      const distanceSq = dx * dx + dy * dy + dz * dz;
      if (this.riderState.magnetTimer > 0 && distanceSq <= MAGNET_RANGE * MAGNET_RANGE) this.pulledGifts.add(gift.id);
      const pulled = this.pulledGifts.has(gift.id) ? this.activeSlopeWorld.pullGiftToward(gift.id, magnetTarget, dt) : null;
      const caught = pulled && Math.hypot(pulled.x - rx, pulled.y - ry, pulled.z - rz) <= MAGNET_CATCH;
      if (caught || distanceSq <= reach * reach) {
        const res = this.score.collectGift(gift);
        this.score.recordEvent(progress, lateral, 'gift');
        if (res) {
          gift.collected = true;
          this.activeSlopeWorld.collectGift(gift.id);
          this.rudolf.triggerSquash(gift.golden ? 1.11 : 1.06);
          triggerHaptic('gift', gift.golden ? 1.25 : 0.85);
          this.audio.playGiftPickup(res.giftStreak, gift.golden);
          this.impactFlash.trigger(pulled ?? { x: gift.x, y: gift.y + 0.5, z: gift.z }, 0xffcf5a, gift.golden ? 11.5 : 7.5, 0.13);
        }
      }
    }

    this.collectPickups(this.riderState, this.activeSlopeWorld, magnetTarget);

    // Update score, visuals, trails, and camera
    const sampleGroundY = (x: number, z: number) => this.activeSurface!.sampleSurface(x, z).height;
    this.snowDeform.stampRider(this.riderState);
    this.snowDeform.bindUniforms(this.snowUniforms);
    this.score.update(dt, this.riderState.speed, this.riderState.mode !== 'wipeout');
    if (this.mode === 'RIDING' || this.riderState.finished) {
      this.score.recordTelemetry(
        progress, lateral, this.riderState.speed * 3.6, position.y, this.riderState.mode === 'air');
    }
    // The run clock stands still during a wipeout, for the ghost as for the player.
    const runTime = this.score.getSnapshot().timeSeconds;
    this.ghost.recordSample(
      runTime, position, Boolean(this.riderState.mode === 'air' || this.riderState.grinding || this.riderState.inLoop));
    this.ghostPose = this.ghostMesh ? this.ghost.sampleAt(runTime, this.activeSurface) : null;
    this.ghostMesh?.update(dt, this.getGhostPose());
    this.boostFX?.update(dt, position, this.riderState.boostActive, {
      speed: this.riderState.speed,
      shieldActive: this.riderState.shieldCharges > 0,
      magnetActive: this.riderState.magnetTimer > 0,
    });
    this.activeSlopeWorld.update(dt, this.elapsedTime, weatherState, this.sky.getSunDirection(), this.riderState.position);
    const ambushEv = this.activeSlopeWorld.updateGrinchAmbush(dt, this.elapsedTime, this.riderState);
    if (ambushEv) {
      if (ambushEv.dodged && ambushEv.bonusPoints > 0) {
        this.score.addBonusPoints(ambushEv.bonusPoints);
        this.ui.showTrickPopup(ambushEv.message);
        this.audio.playGiftPickup(3, true);
        if (ambushEv.missDistance < SNOWBALL_NEAR_MISS) {
          this.celebrateNearMiss(position, ambushEv.position.x >= position.x ? 1 : -1);
        }
      } else if (ambushEv.hit) {
        this.rudolf.triggerSquash(1.07);
        triggerHaptic('snowballHit');
        this.ui.showTrickPopup(ambushEv.message);
        this.audio.playTreeImpact();
      }
    }
    const penguinEv = this.activeSlopeWorld.updatePenguinSquad(dt, this.elapsedTime, this.riderState);
    if (penguinEv) {
      if (penguinEv.kind === 'entered') {
        this.audio.playPenguinChirp();
        this.ui.showToast(
          penguinEv.mode === 'bobsled'
            ? 'Осторожно: пингвины на бобслее!'
            : 'Осторожно: банда пингвинов на склоне!',
          2300,
        );
      } else if (penguinEv.kind === 'bumped') {
        if (this.riderState.mode === 'ground') bounceSkater(this.riderState);
        this.audio.playPenguinChirp();
        this.audio.playSkaterBoing();
        this.ui.showTrickPopup(
          penguinEv.mode === 'bobsled' ? 'Бобслей пингвинов подрезал! Оп-ля!' : 'Пингвин подрезал! Оп-ля!',
        );
      } else if (penguinEv.kind === 'dodged') {
        const pts = penguinEv.bonusPoints ?? 200;
        this.score.addBonusPoints(pts);
        this.audio.playGiftPickup(3, true);
        this.ui.showTrickPopup(
          penguinEv.mode === 'bobsled'
            ? `Увернулся от бобслея! +${pts}`
            : `Увернулся от пингвинов! +${pts}`,
        );
      }
    }
    const miss = this.nearMiss.update(dt, this.riderState, this.physicsSurface, this.activeSlopeWorld.getMovers());
    if (miss) this.celebrateNearMiss(miss, miss.side);
    this.activeSlopeWorld.updateFenceStretch(this.riderState.fenceStretch, dt);
    this.snowTrails.update(
      dt,
      this.riderState,
      weatherState.wind,
      weatherState,
      this.sky.getSunDirection(),
      sampleGroundY,
    );
    if (this.visualHitStopTimer > 0) {
      this.visualHitStopTimer = Math.max(0, this.visualHitStopTimer - dt);
    } else {
      this.rudolf.updateRiding(dt, this.riderState, weatherState);
      if (this.hasPrevRiderPos && !this.riderState.inLoop && !this.riderState.grinding) {
        const dx = this.riderState.position.x - this.prevRiderPos.x;
        const dy = this.riderState.position.y - this.prevRiderPos.y;
        const dz = this.riderState.position.z - this.prevRiderPos.z;
        if (dx * dx + dy * dy + dz * dz < 4.0) {
          const alpha = THREE.MathUtils.clamp(this.physicsAccumulator / FIXED_DT, 0, 1);
          this.rudolf.root.position.set(
            this.prevRiderPos.x + dx * alpha,
            this.prevRiderPos.y + dy * alpha,
            this.prevRiderPos.z + dz * alpha,
          );
        }
      }
    }
    if (this.duelState && this.duelVisual) {
      const duelEv = stepDuelRival(
        this.duelState,
        dt,
        this.activeTrack,
        this.physicsSurface,
        this.activeGifts,
        this.riderState,
      );
      this.duelVisual.update(dt, this.elapsedTime, this.duelState, this.riderState.position);
      this.duelFX?.update(dt, this.duelState.position, this.duelState.boostTimer > 0);
      if (!this.duelState.airborne && this.duelState.speed > 4.5) {
        this.snowTrails.spray.emitRivalSpray(
          this.duelState.position,
          this.duelState.yaw,
          this.duelState.bank,
          this.duelState.speed,
          this.duelState.surfaceNormal,
          this.duelState.gear,
          dt,
        );
      }
      if (duelEv.justFinished && !this.duelNotifiedGrinchFinish && !this.riderState.finished) {
        this.duelNotifiedGrinchFinish = true;
        this.audio.playClockChime();
        this.ui.showTrickPopup('😈 Грумм финишировал первым! Жми к финишу!');
      }
    }
    this.updateContactShadow();
    this.cameraCtrl.updateRiding(dt, this.riderState, this.mode, sampleGroundY);
    const duelSnap = this.duelState ? buildDuelLiveSnapshot(this.duelState, this.riderState) : null;
    const campaignTarget = this.activeRunMode === 'campaign' && this.activeCampaignStageIndex !== null
      ? getCampaignLiveTarget(this.activeCampaignStageIndex)
      : null;
    this.ui.updateRidingHUD(this.riderState, this.score.getSnapshot(), this.activeTrack.name, this.activeTrack.difficulty, this.activeTrack, duelSnap, campaignTarget);
    this.syncPowerUpHud(this.riderState);
    if (perfect) this.ui.showPerfectStomp(landing.stompStreak ?? this.riderState.stompStreak);
    this.ui.setSpeedLines(speedRush(this.riderState.speed, this.cameraCtrl.getSurge()));

    // Check finish line
    if (this.riderState.finished) {
      const outcome = this.score.finalizeRun();
      outcome.result.runMode = this.activeRunMode;
      this.ghost.finishRun(outcome.result.score, outcome.isNewRecord, this.profileStore);
      this.rewardRun(outcome.result);
      this.metrics.recordRunFinish();
      if (this.duelState) {
        outcome.result.duel = finalizeDuelResult(
          this.duelState,
          outcome.result.timeSeconds,
          this.activeTrack.length,
        );
      }
      if (this.activeRunMode === 'campaign' && this.activeCampaignStageIndex !== null) {
        const beatGrumm = outcome.result.duel?.winner === 'rudolf';
        const campaignOutcome = this.profileStore.recordCampaignRun(this.activeCampaignStageIndex, {
          timeSeconds: outcome.result.timeSeconds,
          score: outcome.result.score,
          beatGrumm,
        });
        outcome.result.campaign = campaignOutcome;
        this.syncProfileToUI();
        if (campaignOutcome.chapterCompleted && campaignOutcome.chapterRewardLabel) {
          this.ui.showToast(`🏆 Глава «${campaignOutcome.chapterTitle}» пройдена! ${campaignOutcome.chapterRewardLabel}`, 4200);
        } else if (campaignOutcome.newlyUnlockedTrackName) {
          this.ui.showToast(`🔓 Открыт новый этап: ${campaignOutcome.newlyUnlockedTrackName}!`, 3200);
        }
      }
      this.rudolf.triggerSquash(1.16);
      triggerHaptic('victory');
      this.audio.playFinish();
      this.activeSlopeWorld.triggerFinishDelivery(outcome.result.giftsCollected, () => {
        if (this.pendingFinishOutcome) this.audio.playDeliveryChime();
      });
      this.activeSlopeWorld.triggerFinishFireworks(() => this.audio.playFireworkPop());
      this.finishStartX = position.x;
      this.pendingFinishOutcome = outcome;
      this.finishCinematicTimer = 2.6;
      this.ui.setFinishCinematic(true);
      this.ghostPose = null;
      this.ghostMesh?.reset();
      this.setMode('FINISH');
    }
  }

  /** Stars and power-ups within reach of `body`, the middle of the rider. */
  private collectPickups(rider: RiderState, world: SlopeWorld, body: Vec3): void {
    const within = (item: Vec3, reach: number) => Math.hypot(item.x - body.x, item.y - body.y, item.z - body.z) <= reach;
    for (const item of world.powerUps) {
      if (item.collected || !within(item, POWER_UP_REACH)) continue;
      world.collectPowerUp(item.id);
      this.audio.playPowerUp(item.kind);
      if (item.kind === 'magnet') {
        activateMagnet(rider, MAGNET_SECONDS);
        this.ui.showTrickPopup('🧲 МАГНИТ ПОДАРКОВ!');
      } else {
        activateShield(rider);
        this.ui.showTrickPopup('❄ СНЕЖНЫЙ ЩИТ!');
      }
    }
    for (const star of world.stars) {
      if (star.collectedThisRun || !within(star, STAR_REACH)) continue;
      world.collectStar(star.id);
      this.audio.playStarCollect(star.index);
      if (this.profileStore.markStarCollected(star.trackId, star.index)) {
        this.runNewStars++;
        // Paid at once, so that leaving before the finish does not lose it. The finish only counts it in.
        this.profileStore.addCookies(STAR_COOKIES);
        this.score.addBonusPoints(NEW_STAR_POINTS);
        this.ui.showTrickPopup(`★ ЗВЕЗДА ТРАССЫ! +${STAR_COOKIES} 🍪`);
      } else {
        this.score.addBonusPoints(OWNED_STAR_POINTS);
        this.ui.showTrickPopup(`★ ЗВЕЗДА! +${OWNED_STAR_POINTS}`);
      }
      this.syncRunStarsHud();
    }
  }

  /** Cookies, the advent sticker and quests for a finished run, noted in its result. */
  private rewardRun(result: RunResult): void {
    const newSticker = this.isDailyRun && this.profileStore.recordAdventSticker(this.dailyDateKey);
    const cookies = getRunCookies({
      gifts: result.giftsCollected, medal: getMedal(result.score, getMedalThresholds(this.activeTrack)),
      newStars: this.runNewStars, newSticker,
    });
    this.profileStore.updateProfile((profile) => {
      const quests = evaluateRunQuests(profile, {
        giftsCollected: result.giftsCollected,
        maxStompStreak: this.runMaxStompStreak,
        tricksCount: this.runTricksCount,
        boostUses: this.runBoostUses,
        slalomGates: this.runSlalomGates,
        newStars: this.runNewStars,
        cleanFinish: result.wipeouts === 0,
        isDailyRun: this.isDailyRun,
        isDuel: this.activeRunMode === 'duel',
      });
      result.cookiesEarned = cookies + quests.bonusCookies;
      result.completedQuestTitles = quests.completedTitles;
      result.rankUp = quests.rankUp;
      profile.cookies += result.cookiesEarned - this.runNewStars * STAR_COOKIES;
    });
    result.newStars = this.runNewStars;
    result.dailyCompleted = this.isDailyRun;
    result.dailyStickerDate = newSticker ? this.dailyDateKey : null;
    result.activeModifiers = [...this.activeModifiers];
    if (result.completedQuestTitles?.length) this.audio.playQuestComplete();
  }

  private updateContactShadow(): void {
    if (!this.riderState || !this.activeSurface) return;
    const { x, z } = this.riderState.position;
    this.contactShadow.update(this.riderState, this.activeSurface.sampleSurface(x, z));
  }

  /** `side` is along world X. The chase camera looks down +Z, so +X is on the left of the screen. */
  private celebrateNearMiss(at: Vec3, side: -1 | 1): void {
    if (!this.riderState) return;
    addBoostCharge(this.riderState, BOOST_CHARGE.nearMiss);
    this.score.addBonusPoints(NEAR_MISS_POINTS);
    this.score.boostCombo();
    this.ui.showCallout(`Впритирку! +${NEAR_MISS_POINTS}`, side > 0 ? 'left' : 'right');
    this.audio.playNearMiss(-side);
    this.activeSlopeWorld?.sparkNearMiss(at, side, this.riderState.velocity);
    this.rudolf.dodge(side);
  }

  private showFinishReport(): void {
    const outcome = this.pendingFinishOutcome;
    if (!outcome) return;
    this.pendingFinishOutcome = undefined;
    this.finishCinematicTimer = 0;
    this.ui.setFinishCinematic(false);
    this.ui.showFinishModal(outcome.result, outcome.isNewRecord);
  }

  private updateFinish(dt: number): void {
    if (!this.activeSlopeWorld || !this.riderState || !this.activeSurface) return;
    const ground = (x: number, z: number) => this.activeSurface!.sampleSurface(x, z).height;
    this.finishCinematicTimer = Math.max(0, this.finishCinematicTimer - dt);
    this.boostFX?.update(dt, this.riderState.position, false);
    if (this.duelState) this.duelFX?.update(dt, this.duelState.position, false);
    const age = 2.6 - this.finishCinematicTimer;
    const glide = 1 - Math.pow(1 - Math.min(1, age / 0.85), 2);
    const end = this.activeTrack.length;
    const center = this.activeSurface.sampleSurface(0, end).centerX;
    const pos = this.riderState.position;
    pos.x = THREE.MathUtils.lerp(this.finishStartX, center, glide);
    pos.z = end + 10.5 * glide;
    pos.y = ground(pos.x, pos.z);
    this.activeSlopeWorld.update(dt, this.elapsedTime, this.weather.getState(), this.sky.getSunDirection());
    this.rudolf.updateFinish(dt, this.weather.getState(), pos, age);
    if (this.duelState && this.duelVisual && this.physicsSurface) {
      stepDuelRival(this.duelState, dt, this.activeTrack, this.physicsSurface, this.activeGifts, this.riderState);
      this.duelVisual.update(dt, this.elapsedTime, this.duelState, pos);
    }
    this.updateContactShadow();
    this.cameraCtrl.updateRiding(dt, this.riderState, 'FINISH', ground);
    if (this.pendingFinishOutcome && !this.finishCinematicTimer) this.showFinishReport();
  }

  private readonly handleResize = (): void => {
    const { width: w, height: h } = getViewportSize();
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.postFX.resize(w, h);
  };

  private readonly handleOrientationChange = (): void => {
    this.handleResize();
    if (this.orientationTimer !== null) window.clearTimeout(this.orientationTimer);
    // iOS Safari finishes updating visualViewport ~120-260ms after orientationchange
    this.orientationTimer = window.setTimeout(() => {
      this.orientationTimer = null;
      this.handleResize();
    }, 220);
  };

  private readonly blockGesture = (e: Event): void => {
    e.preventDefault();
  };

  private readonly handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    this.setPaused(true);
    this.ui.showToast('Восстанавливаем графику…', 2800);
  };

  private readonly handleContextRestored = (): void => {
    this.contextLost = false;
    this.applySettings();
    this.handleResize();
    this.lastFrameTime = performance.now();
  };

  private readonly handlePageHide = (): void => {
    this.audio.setBackgrounded(true);
    this.exitDeadline = 0;
    this.setPaused(true);
  };

  private readonly handlePageShow = (): void => {
    this.audio.setBackgrounded(document.hidden);
    this.handleResize();
  };

  private standUp(): void {
    this.isSitting = false;
    const pose = this.chaletWorld.getSofaSitPose();
    const safeStand = this.chaletWorld.clampWalkPosition(pose.standPos, this.mode === 'CHALET');
    this.walkPos.set(safeStand.x, safeStand.y, safeStand.z);
    this.ui.showToast('Рудольф встал с дивана');
  }

  private closeGearSelect(): void {
    this.setMode(this.activeSlopeWorld && this.riderState?.finished ? 'FINISH' : 'YARD');
  }

  private readonly handleBack = (): 'handled' | 'exit' => {
    const deadline = this.exitDeadline;
    this.exitDeadline = 0;
    if (this.chessModal.isOpen()) {
      this.chessModal.close();
      return 'handled';
    }
    if (this.ui.handleBackAction()) return 'handled';

    if (this.mode === 'GEAR_SELECT') {
      this.closeGearSelect();
    } else if (this.canPause()) {
      this.setPaused(!this.paused);
    } else if (this.mode === 'FINISH') {
      this.returnToChalet();
    } else if (this.hasEntered) {
      if (this.mode === 'CHALET' || this.mode === 'YARD') {
        if (this.isSitting) this.standUp();
        else {
          this.ui.openMainMenu();
          this.openMainMenuFromGame();
        }
      }
    } else {
      const now = performance.now();
      if (now < deadline) return 'exit';
      this.exitDeadline = now + 2500;
      this.ui.showToast('Нажмите «Назад» ещё раз, чтобы выйти', 2500);
    }
    return 'handled';
  };

  private readonly handleDesktopShortcut = (ev: KeyboardEvent): void => {
    if (ev.key !== 'F11' && !(ev.altKey && ev.key === 'Enter')) return;
    ev.preventDefault();
    const tauri = (window as unknown as {
      __TAURI_INTERNALS__?: { invoke?: (cmd: string) => Promise<unknown> };
    }).__TAURI_INTERNALS__;
    if (tauri?.invoke) {
      void tauri.invoke('toggle_fullscreen');
      return;
    }
    toggleFullscreen();
  };

  private readonly handleVisibility = (): void => {
    this.audio.setBackgrounded(document.hidden);
    if (document.hidden) {
      this.exitDeadline = 0;
      this.setPaused(true);
    }
  };

  private compileForActiveTarget(): void {
    // Match RenderPass's linear buffer so prewarm doesn't compile a duplicate sRGB/tone-mapped shader set.
    const target = this.postFX.isDirectRender() ? null : this.postFX.composer?.readBuffer;
    const previousTarget = this.renderer.getRenderTarget();
    try {
      if (target) this.renderer.setRenderTarget(target);
      this.renderer.compile(this.scene, this.camera);
    } finally {
      if (target) this.renderer.setRenderTarget(previousTarget);
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.cleanupLookCheck?.();
    this.impactFlash.dispose();
    this.diamondDust.dispose();
    cancelAnimationFrame(this.rafId);
    if (this.orientationTimer !== null) window.clearTimeout(this.orientationTimer);
    window.removeEventListener('resize', this.handleResize);
    window.visualViewport?.removeEventListener('resize', this.handleResize);
    window.removeEventListener('orientationchange', this.handleOrientationChange);
    window.removeEventListener('pagehide', this.handlePageHide);
    window.removeEventListener('pageshow', this.handlePageShow);
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost, false);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored, false);
    this.canvas.removeEventListener('gesturestart', this.blockGesture);
    this.canvas.removeEventListener('gesturechange', this.blockGesture);
    for (const type of AUDIO_GESTURES) window.removeEventListener(type, this.unlockAudio, true);
    window.removeEventListener('keydown', this.handleDesktopShortcut);
    if (window.__rudolfHandleBack === this.handleBack) delete window.__rudolfHandleBack;
    document.removeEventListener('visibilitychange', this.handleVisibility);

    this.input.dispose();
    this.audio.dispose();
    this.chessModal.dispose();
    this.disposeRideVisuals();
    this.ui.dispose();
    this.rudolf.dispose();
    this.snowTrails.dispose();
    this.contactShadow.dispose();
    this.snowDeform.dispose();
    this.chaletWorld.dispose();
    this.clearDuelRival();
    this.activeSlopeWorld?.dispose();
    this.weather.dispose();
    this.sky.dispose();
    this.postFX.dispose();
    this.renderer.dispose();
  }
}
