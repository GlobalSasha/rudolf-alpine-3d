> **Project mapping («Альпы Рудольфа» — Three.js 0.175 + WebGL2 + Vitest):**
> This reference uses Unity 6 URP terminology; in this repository the chapters map to:
> - **B1 Lighting / B2 Shadows:** `src/render/Sky.ts`, `src/render/WeatherSystem.ts`, `src/render/PostFX.ts`, `src/render/ContactShadow.ts`, `src/core/Game.ts`
> - **B3 Textures & Materials:** `src/render/PBRTextures.ts`, `src/render/SnowMaterial.ts`, `src/world/ChaletWorld.ts`, `src/world/VillageModel.ts`, `public/assets/textures/*`
> - **B4 Physics:** `src/physics/RiderPhysics.ts` (4 gears: `ski`, `snowboard`, `sled`, `saucer`), `src/world/Surface.ts`, `src/gameplay/SnowballFight.ts`
> - **B5 Destruction / B6 VFX / B7 Camera:** `src/world/SlopeWorld.ts` (`snowman`, `ice_block`, trees, B-Net), `src/render/BoostEffects.ts`, `src/render/SnowTrails.ts`, `src/player/CameraController.ts`
> - **B8 Audio / B9 Performance & Tiers:** `src/audio/AudioEngine.ts`, `src/render/Quality.ts`, `scripts/audit_assets.mjs`

# 3D Game Tech Reference for AI Agents

Shadows, lighting, textures, physics, destruction, effects, camera, animation, audio, performance.
Plus field notes from X since GPT-6.3 Astra (11 Dec 2026) and Claude Opus 5.6 (21 Dec 2026).

**Engine mapping:** Unity 6.x URP. The principles apply to any engine.
**Companion:** `AAA_GRAPHICS_AGENT_PLAYBOOK.md` holds project workflow, vehicle and Dubai playbooks, gates and tickets.
**Compiled:** 2026-12-27.

## How to use

Do not read this file top to bottom. Read Part A once, then open the chapter for your ticket.

| Ticket is about | Read |
|---|---|
| How to run Opus 5.6 / Astra 6.3 on 3D work | Part A |
| Flat image, wrong brightness | B1, B2 |
| Shadow artefacts, floating objects | B2 |
| Plastic look, shimmer, texture memory | B3 |
| Handling, jitter, tipping, tunnelling | B4 |
| Breaking things | B5 |
| Explosions, smoke, dust | B6 |
| No sense of weight | B7, B8 |
| Low frame rate | B9 |

**Labels:** [DOC] official documentation. [REPO] read in a linked repository. [CASE] one author's claim. [CALC] derived here and checked numerically. [DEFAULT] starting value, measure and change.

---

# Part A. Field notes from X, 11-27 December 2026

**Method.** Two date-filtered X exports (148 records, some duplicated and some irrelevant), plus indexed copies of longer threads. Many long posts were available only as truncated text. Two sources predate the releases and are marked. Popularity is not evidence: many posts are promotion, affiliate links or sponsored demos. Claims below are the authors' own unless marked otherwise.

## A1. What actually changed

- **Opus 5.6** reads drawings and screenshots more reliably and is stronger at 3D, animation and games. It also runs more checks by default, so say how much testing you want ([official guide](https://claude.dev/blog/getting-the-most-out-of-opus-5-6/)).
- **Astra 6.3** added a persistent mode of up to 24 hours per request. Listed API price is $8/$40 per million tokens against $4/$20 for Opus 5.6 ([comparison](https://www.datastudios.org/post/claude-opus-5-6-vs-gpt-6-3-astra-comparison), [prices](https://alphacorp.ai/blog/claude-opus-5-6-vs-gpt-6-3-astra-benchmarks-pricing-and-which-is-better)).
- There is **no settled winner for 3D**. One vendor test preferred Opus 5.6 in four of five briefs and called Astra generally faster, but with one generation per brief and different setups, so it is weak evidence ([test](https://overchat.ai/ai-hub/claude-opus-5-6-vs-gpt-6-3-astra)). Run our own asset through both if both are available.
- Unity says Opus 5.6 built interactive worlds in Unity with more cohesion than 5.5, including a real-time copy of its Montreal office ([Anthropic announcement](https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6)). This is a partner quote.
- On meshes, one Unity forum veteran sees a large quality gap between effort levels, with max clearly best ([thread](https://discussions.unity.com/t/what-can-claude-opus-5-6-do-in-game-development/1744879)) [CASE]. Use the highest effort for hero geometry, lower for exports and reports.

## A2. Working patterns that repeat across independent authors

| # | Pattern | Source |
|---|---|---|
| 1 | **Blind critic.** A separate agent sees only frames and target, never the builder's reasoning | [@everestchris6](https://x.com/everestchris6/status/2132171177208709458), official guide |
| 2 | **Ask when it looks fake.** "At what second does this start looking fake?" | [@0xMovez](https://x.com/0xMovez) |
| 3 | **A/B gate.** Keep the new version only if it wins a blind test against the old one | [official guide](https://claude.dev/blog/getting-the-most-out-of-opus-5-6/) |
| 4 | **Generated model = study.** Use it to judge the outline, then rebuild in parts so it can move and break | [fal case](https://fal.ai/learn/devs/beneath-the-surface-with-astra-6-3) |
| 5 | **Many small scripts, not one big one.** One scene used 28 | [@rewind02](https://x.com/rewind02) |
| 6 | (7 Dec, pre-release) **Render an offline target first.** A Cycles frame is an exact goal, better than "make it look good" | [@rewind02](https://x.com/rewind02/status/2129968541616980022) |
| 7 | **Test each asset in its own scene** before the main build | [@everestchris6](https://x.com/everestchris6/status/2132171177208709458) |
| 8 | **Real photos as the bar**, not only concept art. Compare against them | fal case, [@Alex_Vainshtein](https://x.com/Alex_Vainshtein/status/2133254424969764956) |
| 9 | **Scale cue.** A tiny railing made a 124.6 m ship read as huge | [@0xMovez](https://x.com/0xMovez) |
| 10 | **Real map data.** A Unity game of a real district used OpenStreetMap + Blender | [@AdityaUmale17](https://x.com/AdityaUmale17/status/2136492625138233522) |
| 11 | **Bots first, judge second.** Bots mapped where players get stuck, then a judge agent listed the ten worst faults | [build log](https://higgsfield.ai/@adilinthewildtempo/blogs/i-built-a-whole-game-with-claude-opus-5-6-every-prompt-and-the-bill) |
| 12 | (3 Dec, pre-release) **Two tries, then switch method** | [100-round Unreal test](https://www.linkedin.com/posts/toggleops_we-told-claude-make-it-more-realistic-100-activity-7534332772535107585-b08C) |
| 13 | **Document set:** game design, architecture, performance budgets, art/VFX bible, milestones | [@spicyboipasta](https://x.com/spicyboipasta/status/2135801213870293381) |

**What a scene rework looked like in practice.** One team lists its changes in this order: brighter sun and readable shade, roads with wheel tracks, three times more trees, riverbanks, inhabited places, separate armour pieces ([thread](https://x.com/Stefan_3D_AI/status/2133224714739069035)). The same order is a sane checklist for Dubai: light, ground, density, edges, story, detachable parts.

## A3. Most relevant cases for a Unity vehicle game

| Case | Takeaway | Limits |
|---|---|---|
| [Rally game, Astra 6.3 + Unity 6](https://x.com/tomaszzagorski/status/2135754458084851940) | Same engine and genre | No workflow published in the post |
| [Silk Board traffic game: Unity, Blender, OSM](https://x.com/AdityaUmale17/status/2136492625138233522) | Real street layout as the base for a city | Three days of agent work, no prompt |
| [IRON MAW winter update](https://x.com/vib3coded/status/2136945531171577971) | Vehicle damage, breakable ice, snow deformation for $27.87 | Browser, Three.js + Rapier |
| [Demolition game](https://x.com/adilinthewild/status/2135131690951712842) | 36,623 pieces and 128,102 breakable joints | Custom solver, rented GPUs, Unreal |
| [Rally with 240 Hz physics](https://x.com/renoiseai/status/2135943865064685573) | High physics rate for vehicles | Vendor demo |
| [Post-apocalyptic racer](https://www.linkedin.com/posts/adilovalber_new-opus-56-higgsfield-blender-unreal-activity-7541195505444417536-jUsS) | Closest theme to ours: 8 hours, 171M tokens | Posted by a Higgsfield employee |

## A4. What people report going wrong

- Quality and fidelity remain a challenge, and organic rigging fails early ([@zeeg](https://x.com/zeeg)).
- Prompted animation looked robotic; video-referenced animation was usable but not AAA. Three days cost $990 ([@mattworkman](https://x.com/mattworkman/status/2132585226551361942)).
- An Unreal user could model a ship but got stuck on optimisation, textures and lighting ([@CRE_Randy](https://x.com/CRE_Randy/status/2136870566661693783)).
- An overnight Opus 5.6 game had strong materials, but also lag, floating pipes, clipping and broken encounters without human playtesting ([MattVidPro](https://www.youtube.com/watch?v=QaIkIWzN0Pg)).
- A famous film-set remake drew a public complaint that props came from another artist's recreation ([thread](https://x.com/echtzeittokyo/status/2131845061910372816)). Record sources and keep designs original.

**Conclusion for this project:** generation is no longer the bottleneck. Lighting, optimisation, integration and judgement are.

## A5. New Unity tools for agents (December 2026)

| Tool | Command | Note |
|---|---|---|
| Asset Library plugin | `unity assetlibrary` | Agent finds and imports **one** asset instead of a whole pack. Free or already owned assets. Beta ([blog](https://unity.com/blog/unity-asset-store-ai-generators-coding-agents)) |
| AI Generators | `unity plugin install ai`, then `unity skill install claude-code` | Textures, 3D models, skyboxes, sounds. Paid Unity plan and credits. Quotes cost first and stores a provenance record ([docs](https://docs.unity.com/en-us/ai/generators-cli/get-started)) |

Check availability for the owner's Unity account and region before planning around them. Ask before spending credits.

## A6. Repositories from viral lists: what is worth it

Lists of "20 repos" mostly target browsers, video or robotics. These fit our work. Existence and licence were checked; code was not run.

| Repo | Use here | Licence |
|---|---|---|
| [Material Maker](https://github.com/RodZill4/material-maker) | Procedural rust, metal, concrete | MIT |
| [PartCrafter](https://github.com/wgsxm/PartCrafter) | One image to separate 3D parts. Needs a suitable GPU | MIT code; check weights |
| [CadQuery](https://github.com/CadQuery/cadquery) | Precise mechanical parts by script | Apache-2.0 |
| [text-to-cad](https://github.com/earthtojake/text-to-cad) | CAD parts from an agent | MIT |
| [Blosm](https://github.com/vvoovv/blosm) | OpenStreetMap buildings and roads into Blender | No licence file found in the root: check first |
| [Infinigen](https://github.com/princeton-vl/infinigen) | Procedural rocks and terrain | BSD-3 |
| [Open Image Denoise](https://github.com/RenderKit/oidn) | Cleaner offline targets and bakes | Apache-2.0 |
| [Jolt Physics](https://github.com/jrouwe/JoltPhysics) | Vehicle constraint code to study | MIT-style |
| [Project Chrono](https://github.com/projectchrono/chrono) | Realistic vehicle dynamics to study | BSD-3-style |

OpenStreetMap data requires attribution. Do not switch the game's physics engine because a repo is popular.

---

# Part B. Technical chapters

## B1. Lighting

### B1.1 Order of work

1. Turn off all post effects except tonemapping.
2. Place an 18% grey card, white card, chrome ball, matte grey ball.
3. Match sky and sun direction.
4. Solve exposure on the grey card.
5. Balance sun against sky.
6. Add indirect light, then reflections, then AO.
7. Add local lights, each with a visible source.
8. Add fog. Grade last.

### B1.2 Real-world ratios

URP has no complete physical light workflow in 6.x, so use **ratios**, not lux.

| Light | Illuminance |
|---|---|
| Clear sun, perpendicular | about 100,000 lx |
| Clear sky only | about 20,000 lx |
| Overcast midday | 1,000-2,000 lx (Unity table) |
| Moon | under 1 lx |

Sources: [Filament](https://google.github.io/filament/main/filament.html), [Frostbite course notes](https://media.contentapi.ea.com/content/dam/eacom/frostbite/files/course-notes-moving-frostbite-to-pbr-v32.pdf), [Unity](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition%4017.5/manual/Physical-Light-Units.html).

**Rule:** at noon, sunlit ground is about `log2(120/20)` = 2.6 stops brighter than open shade [CALC]. If shade is black, sky light is missing. If shade is nearly equal, the sun is too weak.

### B1.3 Indirect light choice

| Scene | Use |
|---|---|
| Static map, fixed sun | Lightmaps or Adaptive Probe Volumes (APV) |
| Time of day | APV with sky occlusion and scenarios |
| Heavy destruction, moving sun, Unity 6.7+ | Surface Cache GI |
| Web or weak hardware | Baked light only |

One measured comparison: lightmaps sample 3-4 times cheaper than APV but use about 3 times more memory [REPO: scenario-unity-rendering-lighting].

### B1.4 Reflections

- One baked box-projected probe per lighting zone. Without it, metal reflects only the sky.
- Probe resolution matters less than position. Put it where the player looks at metal.
- SSR adds detail on wet or glossy ground, but shows only what is on screen. Probes remain the fallback.
- Vehicle paint needs something to reflect: horizon line, large structures, bright sky gradient.

### B1.5 Composition checks

- Squint test: blur the frame to 32 px. The vehicle must still separate from the background.
- Three depth layers: dark or detailed foreground, readable mid, hazy far.
- One dominant light direction. Rim light on the hero from the sky or a motivated source.
- Most of the frame stays in mid-tones; reserve the brightest values for sun glints, fire and muzzle flashes.

---

## B2. Shadows and contact

### B2.1 Shadow map density

Shadow sharpness is texels per metre, not resolution. Unity spreads the map over Max Distance ([docs](https://docs.unity.com/en-us/engine/6000.7/manual/lighting-overview/lighting/shadows-in-urp/shadow-resolution-urp)).

- 2048 px over 40 m = 51 texels/m.
- 1024 px over 10 m = 102 texels/m: **half the resolution, twice the sharpness.**

**So reduce distance before raising resolution.**

### B2.2 Start values, PC [DEFAULT]

| Setting | Value |
|---|---|
| Max Distance | 60-80 m; the farthest shadow the player can notice |
| Resolution | 2048; try 4096 only after distance is tuned |
| Cascades | 3-4 |
| First cascade | Covers the player's vehicle completely |
| Soft shadows | Medium or High |
| Depth / Normal bias | Start near 0.1 / 0.5 |
| Small clutter | Shadow casting off |
| Distant structures | Low-poly shadow proxies |

### B2.3 Artefact table

| Artefact | Meaning | Fix |
|---|---|---|
| Stripes on lit surfaces (acne) | Bias too low | Raise normal bias slightly, then depth bias |
| Shadow detached from object | Bias too high | Lower bias, raise texel density |
| Shadow too thin | Normal bias too high | Lower it |
| Light leaks at wall joints | Thin geometry or high bias | Thicken walls, lower bias, Two Sided casting |
| Shimmering edges when camera moves | Too few texels, unstable cascades | Shorter distance, check stable fit, TAA |
| Visible ring on ground | Cascade border | Adjust split, enable blending |
| Shadows vanish far away | Max Distance | Bake far shadows or hide with haze |

In Unity 6.7 there is a Slope-Scale Depth Bias mode. Changing mode changes the range, so **re-tune bias after switching** ([docs](https://docs.unity3d.com/Manual//urp/shadows-troubleshooting-urp.html)).

### B2.4 Grounding: why objects float

A sun shadow alone does not ground an object. Use all layers:

1. Real shadow map.
2. Screen-space AO (GTAO on 6.7+) with a radius of about 0.2-0.4 m [DEFAULT].
3. Baked AO in the material for cavities.
4. Geometry: tyre flattening, sand pushed up around the contact.
5. Dirt and darkening on both surfaces near the contact.

AO darkens **indirect** light. If it looks like a black outline, radius or intensity is wrong. If AO is already baked, reduce the screen-space effect.

### B2.5 Shadow test scene

Build `Gym_Shadows.unity`: thin pole, chain-link plane, wheel on ground, box on wall, 0.05-1.8 m steps, long wall at a grazing sun angle. Capture at noon, 30° and 10° sun, with static and moving camera.

---

## B3. Textures and materials

### B3.1 Value ranges

| Property | Range | Source |
|---|---|---|
| Non-metal base colour | 10-240 sRGB | [Filament](https://google.github.io/filament/notes/material_properties.html) |
| Metal base colour | 170-255 sRGB | Filament |
| Common non-metal reflectance | 2-5%, default 4% | Filament |
| Iron | about 192,189,186 | Filament |
| Copper | 251,216,184 | Filament |
| Metallic | 0 or 1, except thin transitions | Practice |

More measured values: [physicallybased.info](https://physicallybased.info/). Real worn steel is darker and rougher because of oxide, oil and dirt, so model those layers instead of darkening pure metal.

### B3.2 Compression formats on PC

| Map | Format | Bits per texel |
|---|---|---|
| Base colour | BC7 | 8 |
| Normal | **BC5** | 8 |
| Packed masks | BC7 | 8 |
| Single mask | BC4 | 4 |
| HDR sky, emissive HDR | BC6H | 8 |

Apple Silicon can use these on macOS; verify in the build report. Web needs its own compression setting per target browser.

**Memory with mips:** `width x height x bytes x 1.33`. At 8 bits per texel: 1K = 1.4 MB, 2K = 5.6 MB, 4K = 22.4 MB [CALC].

Channel packing trap: unrelated masks in RGB can bleed into each other under BC7. Put the most sensitive one in alpha or its own texture.

### B3.3 Import checklist

- [ ] sRGB on for base colour and emission only.
- [ ] Normal map type set; OpenGL green channel.
- [ ] Mipmaps on for all world textures.
- [ ] Anisotropic filtering 4-8 for roads, walls, sand [DEFAULT].
- [ ] Mipmap streaming on for large world textures, with a measured budget.
- [ ] Max size chosen from texel density, not from source size.
- [ ] No texture larger than its largest on-screen use.

### B3.4 Texel density

`needed px = object size in m x density`. At 512 px/m, a 4 m wall needs 2048 px; tile it instead of making it unique. Keep neighbours within ±20%.

### B3.5 Specular shimmer

Shimmer on metal usually comes from normal detail that disappears in mips while roughness stays low.

- Raise roughness in lower mips according to normal variance (Toksvig-style). Precompute it before compression ([paper](https://developer.download.nvidia.com/whitepapers/2006/Mipmapping_Normal_Maps.pdf), [practical talk](https://advances.realtimerendering.com/s2012/Ubisoft/Rock-Solid%20Shading.pdf)).
- Fade micro detail with distance.
- Remove geometry thinner than a pixel at gameplay distance; put it in a normal map or decal.
- TAA hides what remains. It does not replace the steps above.

### B3.6 Realism ladder

Check each material in this order and stop at the first failure:

1. Correct value range.
2. Roughness readable in greyscale.
3. Three scales of variation: panel, stain, micro.
4. Causes: gravity, contact, heat, water, use.
5. Tiling hidden at gameplay distance.
6. Transitions between materials: rubber seal, weld, dust line.
7. Response to moving light.

Test sheet: sphere, bevelled cube, flat plane, real asset. Views: final, base colour, roughness, normal, moving light.

### B3.7 Ground blending

Blend layers by height, so sand fills cracks first. Add macro variation at 10-50 m scale, wetness or dust as a parameter, and tracks as decals or a deformation mask.

---

## B4. Physics

### B4.1 Rules for every project

1. Forces in `FixedUpdate`, visuals in `Update` or `LateUpdate`.
2. Set **Interpolate** on visible moving bodies, otherwise they jump on screens faster than the physics rate. It adds one physics step of delay ([docs](https://docs.unity3d.com/6000.1/Documentation/Manual/rigidbody-interpolation.html)).
3. Never move a dynamic Rigidbody by transform.
4. Real sizes and plausible masses.
5. Compound primitive colliders for vehicles. No concave mesh colliders on moving bodies.
6. Avoid extreme mass ratios in joints; 10:1 is a cautious limit [DEFAULT].
7. Raise solver iterations only on bodies that need it ([Unity advice](https://unity.com/how-to/enhanced-physics-performance-smooth-gameplay)).
8. Use a layer collision matrix. Debris should not collide with debris.

### B4.2 Fast projectiles

Travel per step is `speed x fixed timestep`. At 50 Hz, 100 m/s moves **2 m per step**, enough to skip through a wall.

- Large slow projectile: Rigidbody with continuous detection.
- Fast shot: sweep a ray or sphere from the previous to the current position every step.
- Never rely on discrete detection for damage.

**Aim preview mismatch.** With velocity updated before position, a ballistic body lands lower than `v t - g t²/2` by `g t dt / 2`. At 50 Hz and 2 s flight that is **0.20 m** [CALC]. Preview the shot with the same stepping as the simulation, not with the textbook formula.

### B4.3 Vehicle model choice

| Option | Use when |
|---|---|
| Unity WheelCollider | A working prototype with few vehicles. Internally a raycast vehicle with hidden tyre logic |
| Own raycast suspension | Need control, tuning, tests, unusual vehicles |
| Joint-based wheels | Rarely worth the instability |

Best practical reference found: [Vehicle Fundamentals](https://vehicle-fundamentals.prototypeeverything.com/car-controller/unity/). **Do not replace a handling model that players like** without an A/B test and owner approval.

### B4.4 Suspension start values

For mass `m`, wheel count `n`, travel `s`:

```text
k = (m / n) * 2g / s            # rests at half travel
c = 2 * zeta * sqrt(k * m / n)  # damper
force = max(0, k * compression + c * compression_speed)
```

Example, 1420 kg, 4 wheels, 0.4 m travel, one corner simulated at 50 Hz with a 1 m/s bump [CALC]:

| zeta | Damper N·s/m | Time to settle | Feel |
|---|---|---|---|
| 0.18 (c = k/20) | 871 | 2.5 s | Boat |
| 0.2 | 995 | 2.1 s | Boat |
| 0.3 | 1,492 | 1.3 s | Soft off-road |
| 0.5 | 2,486 | 0.8 s | Heavy, controlled |
| 0.7 | 3,481 | 0.5 s | Firm |

`k` = 17,413 N/m in all rows. Start at zeta 0.35-0.5 for a heavy combat vehicle [DEFAULT]. The reference above uses `c = k / 20`, the first row here; Unity's own comment calls real suspension close to critical damping. Tune by test, not by authority.

Measure compression speed from body velocity at the contact point relative to the ground. Differencing spring length causes a kick after teleports.

### B4.5 Stability

**Rollover:** `a_tip = track / (2 * centre_of_mass_height)` in g.

- 1.8 m track, 1.4 m height: 0.64 g. It tips before typical tyres (about 0.9-1.0 g) slide.
- 2.2 m track, 1.1 m height: 1.0 g. Borderline.

Fix in this order: set the centre of mass manually, widen track, add anti-roll, limit steering by speed, reduce side grip. Anti-roll force: `(compression_left - compression_right) * rate`, added to one side and removed from the other.

A turret or armour change moves the centre of mass. Recompute it on configuration change, not every frame.

### B4.6 Tyres

- Grip rises to a peak, then falls. A typical default peaks near 0.15 slip ratio or 6° slip angle.
- Forward and side force share one budget (friction circle).
- Slip formulas divide by speed, so handle near-zero speed separately or parked cars shake.
- Give each surface its own grip, sound, dust and track decal from **one** table.

### B4.7 Physics symptoms

| Symptom | Likely cause |
|---|---|
| Parked car shivers | Slip at near-zero speed; `forceAppPointDistance` = 0 |
| Launches on landing | Spring built for another mass; no bump stop |
| Tips in corners | Automatic centre of mass too high |
| Spins like a toy | Collider too small, inertia wrong |
| Jitters on screen, stable in data | No interpolation, or camera updated at the wrong time |
| Harder bounce at low FPS | Forces run per frame |
| Falls through floor | Discrete detection, thin collider |
| Structure wobbles | Too many joints, high mass ratio |

### B4.8 Automated physics gym

Build `Gym_Physics.unity` and assert numbers:

| Test | Record |
|---|---|
| Drop 1 m | Settle time, peak compression |
| Park on 15° slope, 10 s | Drift in cm |
| Accelerate and brake | Time, distance, pitch |
| Steady circle | Lateral g, roll angle |
| Slalom | Rollover yes/no |
| 0.2 m kerb at 3 speeds | Vertical g, landing |
| Wall at 3 speeds | Penetration, energy |
| 100 projectiles at thin wall | Misses must be 0 |
| Same input 5 times | Spread of final position |

Ideal braking check: `v² / (2 * mu * g)`. At 20 m/s and mu = 1 it is 20.4 m.

---

## B5. Destruction

### B5.1 Choose the level

| Level | Method | Use |
|---|---|---|
| 1 | Swap intact to damaged mesh + dust | Most props |
| 2 | Detachable parts | Vehicle armour, doors, wheels |
| 3 | Pre-fractured chunks + support graph | Walls, bridges, hero ruin |
| 4 | Runtime fracture | Rare. Measure first |

Default: 1 and 2 everywhere, 3 for one or two hero objects. In one Unity project runtime fracture cost **8-14 ms per break**, so it was dropped for prebuilt chunks ([write-up](https://polylusion.com/blog/how-we-built-destructible-buildings)) [CASE].

### B5.2 Sequence of a convincing break

1. Impact flash and sound in the same frame.
2. Dust hides the mesh swap.
3. Large pieces separate along the hit direction, with spread.
4. Small debris is particles, not Rigidbodies.
5. Unsupported parts fall 0.05-0.25 s later, staggered.
6. Settled debris freezes, then fades or sinks.
7. Dust lingers; a scar remains.

### B5.3 Support graph

- Nodes are chunks, edges are contacts, ground chunks are anchors.
- On damage remove edges, then find chunks with no path to an anchor. Those fall as one body per connected group.
- Do **not** hold a building together with hundreds of physics joints. They stretch and wobble.
- Update only when damaged, never each frame.

Reference: [Rainbow Six Siege talk](https://gameindustrylibrary.com/documents/the-art-of-destruction-in-rainbow-six-siege).

### B5.4 Assets and budgets

- Chunks need interior faces with their own material: concrete core, rebar, insulation.
- Smaller chunks near the impact, larger ones farther away.
- Pool everything. When the pool is empty, recycle the oldest piece behind a dust puff.
- Start limits [DEFAULT]: 60-100 active debris bodies, 8-30 chunks per prop, 100-250 per hero structure.
- Tool: [OpenFracture](https://github.com/dgreenheck/OpenFracture) (MIT) can pre-fracture in the editor. Its last commit was February 2024. It needs closed meshes, does not localise cracks at the impact and does not transfer joints. Test on 6.7 in a copy.

### B5.5 Vehicle damage states

| State | Visual | Gameplay hook |
|---|---|---|
| 100-70% | Scratches, dust, chips | Shader parameter |
| 70-40% | Bent plate mesh, loose parts, thin smoke | Part swap |
| 40-15% | Missing armour, exposed frame, sparks, oil | Detached parts |
| Under 15% | Fire, dark smoke, uneven engine | Emissive, effects, sound |
| Destroyed | Burnt shell, separated wheels or turret | Pooled wreck |

---

## B6. Visual effects

### B6.1 Explosion timeline [DEFAULT]

| Time | Layer |
|---|---|
| 0-0.05 s | White-hot flash, point light, first shockwave frame |
| 0.03-0.4 s | Fireball expands fast, then slows |
| 0-0.6 s | Sparks and fast debris with gravity |
| 0.05-0.8 s | Ground dust ring following terrain |
| 0.2-4 s | Smoke rises, cools from orange to dark |
| 1-10 s | Thin haze, embers, scorch decal, small fires |

No linear curves. Mix fast and slow elements. Vary scale, rotation, start frame and delay.

### B6.2 Smoke that belongs to the scene

- Use **six-way lighting** so smoke reacts to sun and fire. VFX Graph supports it in URP ([docs](https://docs.unity3d.com/Packages/com.unity.visualeffectgraph%4017.4/manual/six-way-lighting.html)).
- Channel map: A = right, top, back, alpha. B = left, bottom, front, emission.
- Motion vectors in flipbooks give smooth playback with fewer frames.
- Soft particles avoid hard lines at the ground.
- VFX Graph needs compute shaders. Use the Particle System for the WebGL 2 tier.
- Volumetric fog option: [Unity-URP-Volumetric-Light](https://github.com/CristianQiu/Unity-URP-Volumetric-Light) (MIT). Check 6.7 support.

### B6.3 Cost control

The main cost is **overdraw**: transparent layers over the same pixels. Prefer few large good sprites to many weak ones, crop empty texture area, limit full-screen smoke near the camera, and review ten explosions at once, not one.

### B6.4 Impact matrix

Build one data table: surface x weapon class. Each cell defines particles, decal, sound, light, debris, camera impulse. Minimum surfaces: metal, concrete, sand, glass, rubber.

---

## B7. Weight, camera and feedback

### B7.1 Impact recipe

One value, **impact energy 0-1**, scales every layer together: light, particles, recoil, camera, sound, controller vibration. This keeps small hits small.

### B7.2 Camera shake

From [Squirrel Eiserloh's GDC talk](http://www.mathforgameprogrammers.com/gdc2016/GDC2016_Eiserloh_Squirrel_JuicingYourCameras.pdf):

- Keep `trauma` in 0-1. Events add to it; it decays linearly.
- Shake = trauma² or trauma³. Trauma 0.3 / 0.6 / 0.9 gives 9 / 36 / 81% with the square.
- Use smooth noise, not random values.
- In 3D prefer rotation. Strong translation can push the camera through geometry.

Add a direction: kick the camera away from the hit first, then shake. Always provide a strength slider and an off option.

### B7.3 Hit stop

Short local freeze of attacker and target sells heavy contact. A study of action games found it in almost all titles it covered, and cites 7-10 frames in one fighting game ([paper](https://arxiv.org/pdf/2208.06155)). For vehicles start at 30-70 ms [DEFAULT], visual only. **Never stop global time in multiplayer or during physics-critical moments.**

### B7.4 Vehicle camera

- Follow with slight lag in position, less lag in rotation.
- FOV grows 5-10° with speed.
- Lower camera makes the vehicle larger.
- Look slightly ahead in the travel direction.
- Collision: pull in fast, release slowly.
- Aim must stay stable while the chassis moves.

### B7.5 Motion that shows mass

Large things start slowly, overshoot and settle. Offset the timing of body, turret, antenna, chains and driver. If all move together, the vehicle feels like one plastic piece.

---

## B8. Animation and audio

### B8.1 Animation

- Vehicles: drive suspension arms, springs and steering from simulation values, not from clips.
- Humans: reuse a proven skeleton and motion library. Current agents are weak at organic animation (A4).
- Match clip speed to movement speed or feet slide.
- Short blends for interrupts, longer for posture.
- Test extreme poses before final materials.

### B8.2 Audio carries half the weight

**Engine:**

- Loop method: steady recordings about every 500 RPM, cross-faded over roughly 250 RPM.
- Separate exhaust, engine and intake layers. Intake disappears off-throttle.
- Different sound for load and coasting ([BOOM Library guide](https://www.boomlibrary.com/blog/the-car-engine-sound-primer-mike-caviezel/)).

**Heavy shot or impact, layered:** low thump, body, high transient, mechanical detail, debris, tail for the space.

- Do not pitch-shift the low layer much.
- 3-6 variations per frequent sound; never repeat the same one twice.
- Distance: filter highs, delay very far explosions by `distance / 343` seconds.
- Limit voices by importance. Lower other sounds briefly for a major hit.
- Same frame for visual and sound.

---

## B9. Performance

### B9.1 Method

1. Measure a **build**, not the editor.
2. Name the limit: CPU main thread, CPU render thread, GPU, memory.
3. Fix the largest item only. Measure again.
4. Keep before/after numbers in `docs/perf.md`.

If the CPU is the limit, lowering texture size does nothing. If the GPU is the limit, fewer scripts do nothing.

### B9.2 Frame budget at 60 fps (16.7 ms) [DEFAULT]

| GPU | ms | CPU | ms |
|---|---|---|---|
| Geometry and materials | 5 | Gameplay | 3 |
| Shadows | 2.5 | Physics | 3 |
| Indirect light, AO, reflections | 3 | Animation, effects, audio | 2 |
| Effects and transparency | 2 | Render submission | 4 |
| Post and upscaling | 2 | Reserve | 4.7 |
| Reserve | 2.2 | | |

Budget the worst scene: two vehicles, a collapse and several explosions.

### B9.3 Highest-value fixes

| Problem | Fix |
|---|---|
| Too many draw calls | Shared materials, SRP Batcher, GPU Resident Drawer with Forward+ |
| Heavy shadows | Shorter distance, no shadows on clutter, proxies |
| Dense far meshes | LODs; aim for no more than about one triangle per pixel |
| Smoke kills FPS | Fewer layers, smaller screen area, half resolution |
| Random spikes | Pool objects, zero garbage per gameplay frame |
| First-shot stutter | Warm up shaders during loading |
| Memory | Texture sizes, streaming, unique 4K sets |
| GPU limit after all this | Render scale 0.67-0.77 with a good upscaler |

### B9.4 Quality tiers

One set of assets, three tiers:

| | High PC/Mac | Medium | Web |
|---|---|---|---|
| Indirect light | Real-time or APV | APV | Baked |
| Reflections | Probes + SSR | Probes | Probes |
| AO | Full | Half resolution | Baked |
| Shadows | 3-4 cascades | 2-3 | 1-2 |
| Debris bodies | 100% | 50% | 25% |
| Textures | Full | One mip lower | One or two lower |

Gameplay, collision and visibility must stay identical across tiers.

---

# Part C. Skill map

Install source: [scenario-labs/skills](https://github.com/scenario-labs/skills) unless noted.

| Topic | Skill |
|---|---|
| Light, shadows, exposure, tiers | `scenario-unity-rendering-lighting` |
| Shaders and passes | `scenario-unity-shaders` |
| Effects | `scenario-unity-vfx` |
| Performance | `scenario-unity-performance` |
| Animation, cameras | `scenario-unity-animation` |
| Levels, terrain | `scenario-unity-world-building` |
| Textures | `scenario-blender-texturing-shading`, [loom](https://github.com/uilianks/loom) |
| Baking | `scenario-blender-uv-baking` or `blender-texture-baking` ([EL4CTEO](https://github.com/EL4CTEO/blender-skills)) |
| Technique availability per Unity version | [URP catalogue](https://github.com/phytrisha/blender-unity-game-studio/blob/main/.claude/skills/render-setup/references/techniques.md) |
| Vehicle physics | No good dedicated skill found. Use B4 and create one after G-T04 |
| Destruction | No good dedicated Unity skill found. Use B5 |

---

# Part D. Ready prompts

### D1. Topic audit

```text
Topic: [shadows | lighting | textures | physics | destruction | effects | performance].
Read chapter [B#] of docs/graphics/TECH_REFERENCE.md and the current project.
Read-only. For every rule in the chapter write: OK, VIOLATED or CANNOT CHECK,
with file, setting, value and one capture or measurement.
Rank violations by visible gain per hour of work. Propose the top three fixes.
Do not implement anything.
```

### D2. One-variable experiment

```text
Change exactly one thing: [setting]. Test three values: [a], [b], [c].
Same cameras, same time, same build. Record frame time and captures.
Shuffle the images and ask a fresh critic agent to rank them without values.
Keep the winner only if it beats the current version. Otherwise revert.
Limit: two attempts. Then propose a different method.
```

### D3. Handling tuning

```text
The owner says: "[too light | tips over | turns late | floats after a jump]".
Do not guess. Run Gym_Physics and record all metrics.
Name the metric that matches the complaint, and one parameter that drives it.
Change it, rerun all tests, and list what became better and worse.
Build two variants, A and B, for the owner to drive blind.
```

### D4. Overnight run

```text
Get a rough version working end to end first, then improve what looks worst.
Rules: one ticket, listed files only, commit after each passed gate.
Play the same route after every change. Check clipping, popping, floating, errors.
A fresh critic sees only captures and the target. New version stays only if it wins.
Two failed attempts on one problem: switch method. Do not spend paid credits.
At the end report: what improved with numbers, what is still weak,
what you could not check, and three captures for the owner.
```

---

# Part E. Tickets

| ID | Task | Done when |
|---|---|---|
| G-T01 | Build Gym_Shadows, Gym_Materials, Gym_Lighting, Gym_Physics | One command captures or tests each |
| G-T02 | Audit all chapters with D1 | Ranked list with evidence |
| G-T03 | Shadow and contact pass | B2.3 artefacts gone in six cameras |
| G-T04 | Vehicle physics baseline and tests | B4.8 table filled for the current vehicle |
| G-T05 | Surface table: grip, sound, dust, decal, impact | Five surfaces work from one asset |
| G-T06 | One wall, level 3 destruction | Under 2 ms average during collapse [DEFAULT] |
| G-T07 | One hero explosion | Readable with ten copies, inside budget |
| G-T08 | Impact feedback system | One energy value drives all layers |
| G-T09 | Engine and heavy-shot audio | Load and coast differ; no audible repetition |
| G-T10 | Tier validation | Same gameplay on all tiers |

Start with G-T01, G-T02 and G-T04. They change no game content and show where work pays off.

---

# Not verified

- Behaviour and frame rate on the owner's Mac and in the project itself.
- Claims, costs and token counts in social posts.
- Third-party packages on Unity 6.7.
- Values marked [DEFAULT]. They are starting points only.
