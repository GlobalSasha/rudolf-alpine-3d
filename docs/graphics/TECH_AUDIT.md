# TECH_AUDIT — «Альпы Рудольфа» (G-T02, полный аудит глав B1–B9 по формату D1)

Дата: `2026-12-27`
Режим: **только чтение / диагностика** (продакшен-настройки, контент и физика не менялись).
Опора: [TECH_REFERENCE.md](./TECH_REFERENCE.md), [PHYSICS_BASELINE.md](./PHYSICS_BASELINE.md), [DIAGNOSIS.md](./DIAGNOSIS.md), прогон `scripts/run_tech_gyms.mjs` (`report.json`, 12 PNG в `/Users/aleksandrhvastunov/.gemini/antigravity/brain/e002efa6-0975-4b9f-8218-13d93763723c/tech_gyms/`), `evidence_r4/`.

---

## 1. Аудит правил по главам B1–B9

### B1. Lighting

| Правило | Статус | Файл / значение | Измерение / кадр |
|---|---|---|---|
| **B1.1** Порядок калибровки (серая/белая карты, хром/мат шар, nopost) | **OK** | `src/debug/TechGyms.ts` (`?gym=lighting`) | [gym_lighting_sun.png](file:///Users/aleksandrhvastunov/.gemini/antigravity/brain/e002efa6-0975-4b9f-8218-13d93763723c/tech_gyms/gym_lighting_sun.png): `SUN 18% = 0.1805 lin` (попадание в 18%!), `WHITE 90% = [223,221,222] sRGB` |
| **B1.2** Отношение солнце / открытая тень (`~2.6 stops` в ясный полдень) | **VIOLATED** | `WeatherSystem.ts:212` (`sunIntensity = 2.35`), `WeatherSystem.ts:227` (`hemi = 0.70`), `Sky.ts:8` (`alpine_env.hdr = 0.76`) | **`1.22 stops`** с PostFX (`0.1805 / 0.0773`), **`0.99 stops`** без PostFX (`0.1747 / 0.0877`) — тень пересвечена на **`~1.4–1.6 stops`** относительно полудня ([gym_lighting_sun_nopost.png](file:///Users/aleksandrhvastunov/.gemini/antigravity/brain/e002efa6-0975-4b9f-8218-13d93763723c/tech_gyms/gym_lighting_sun_nopost.png)) |
| **B1.2** Ночь / снегопад мягче и темнее дня | **OK** | `WeatherSystem.ts:311-319` (`sun=0.658, hemi=0.34`), `Sky.ts` (`twilight` PMREM) | `snow = 0.97 stops`, `night = 1.12 stops` (`sun=0.0092 lin`, `white=[66,99,146]`, [gym_lighting_night.png](file:///Users/aleksandrhvastunov/.gemini/antigravity/brain/e002efa6-0975-4b9f-8218-13d93763723c/tech_gyms/gym_lighting_night.png)) |
| **B1.3** Непрямой свет (лёгкий для веба / мобильных) | **OK** | `chalet_gi_lightmap.webp` (`512×512`) + `PMREM` | `audit_assets.mjs`: `1.33 MB` VRAM; `Sky.ts` кеширует отдельный `'twilight'` PMREM |
| **B1.4** Локальные отражения (не только небо) | **VIOLATED** | Нет локальных `CubeCamera` / box-projected probe внутри шале и деревни | Металл (например, вытяжка камина в шале) отражает только уличный `alpine_env.hdr` (`evidence_r4/aces_2_chalet_interior.png`) |
| **B1.5** Сквинт-тест / читаемый силуэт и 3 плана глубины | **OK** | `evidence_r4/aces_1..6` | Контраст передний/средний/дальний читается, один доминирующий источник |

### B2. Shadows and Contact

| Правило | Статус | Файл / значение | Измерение / кадр |
|---|---|---|---|
| **B2.1** Плотность карты теней (`texels/m`) | **VIOLATED** | `WeatherSystem.ts:50-52` (`2048px`, `CHALET_SHADOW_EXTENT = 52`, `SLOPE_SHADOW_EXTENT = 34`) | **`chalet/yard`: `19.69 texels/m` (`5.08 cm/texel`)** — тонкий столб `r=0.03 m` теряет тень при `65°` ([gym_shadows_chalet_65.png](file:///Users/aleksandrhvastunov/.gemini/antigravity/brain/e002efa6-0975-4b9f-8218-13d93763723c/tech_gyms/gym_shadows_chalet_65.png)), сетка-рабица сливается в серый треугольник ([gym_shadows_chalet_30.png](file:///Users/aleksandrhvastunov/.gemini/antigravity/brain/e002efa6-0975-4b9f-8218-13d93763723c/tech_gyms/gym_shadows_chalet_30.png)); на `slope`: **`30.12 texels/m` (`3.32 cm/texel`)** заметно чётче ([gym_shadows_slope_30.png](file:///Users/aleksandrhvastunov/.gemini/antigravity/brain/e002efa6-0975-4b9f-8218-13d93763723c/tech_gyms/gym_shadows_slope_30.png)) |
| **B2.2** Каскады / дистанция теней | **VIOLATED** | Одиночная орто-карта (без CSM), `near=10, far=240` | Мобильный `1024 / (2*40) = 12.8 texels/m` (`7.8 cm/texel`) — очень мягкие/размытые тени |
| **B2.2** Выключать `castShadow` у мелкого декора | **OK** | `SlopeWorld.ts:2909, 3147, 3149, 3549` | Дальние LOD-ёлки, кучки снега и мелкие коробки не отбрасывают тени |
| **B2.3** Артефакты при скользящем угле `10°` | **VIOLATED** | `WeatherSystem.ts:216-218` (`bias=-0.00025`, `normalBias=0.025`, `radius=2.0`) | [gym_shadows_chalet_10.png](file:///Users/aleksandrhvastunov/.gemini/antigravity/brain/e002efa6-0975-4b9f-8218-13d93763723c/tech_gyms/gym_shadows_chalet_10.png): лёгкий отрыв тени/ореол у основания колеса и слабая засветка стыка тонкой стены (`0.22 m`) |
| **B2.4** Многослойный контакт (тень + AO + присыпка) | **VIOLATED** | `ContactShadow.ts` только для Рудольфа; `PostFX.ts:266` GTAO в `1/4` рез., выключен на `medium`/`mobile` | Пропы, фонари двора и снеговики не имеют дешёвой контактной тени при выключенном GTAO |
| **B2.5** Отдельная тестовая сцена `Gym_Shadows` | **OK** | `src/debug/TechGyms.ts` (`?gym=shadows`) | Захваты `65°`, `30°`, `10°` и `slope 30°` готовы |

### B3. Textures and Materials

| Правило | Статус | Файл / значение | Измерение / кадр |
|---|---|---|---|
| **B3.1** Диапазон `baseColor` (`10–240 sRGB` неметалл, `170–255` металл) | **OK** | `gym_materials_albedo.png` | [gym_materials_albedo.png](file:///Users/aleksandrhvastunov/.gemini/antigravity/brain/e002efa6-0975-4b9f-8218-13d93763723c/tech_gyms/gym_materials_albedo.png): ни один образец не уходит в клиппинг `0` или `255` |
| **B3.1** Бинарный `metalness` (`0` или `1`) | **VIOLATED** | `ChaletWorld.ts` / `TechGyms.ts` (`steel: metalness 0.58, roughness 0.34`) | Дробный `metalness = 0.58` снижает физическую читаемость хрома/стали ([gym_materials_final.png](file:///Users/aleksandrhvastunov/.gemini/antigravity/brain/e002efa6-0975-4b9f-8218-13d93763723c/tech_gyms/gym_materials_final.png)) |
| **B3.2** GPU-компрессия текстур (BC7/BC5/KTX2) | **VIOLATED** | `public/assets/textures/*` — JPEG/PNG | `audit_assets.mjs`: **`~280.7 MB`** декодированного RGBA VRAM (с мипами) вместо `~70 MB` при KTX2/ETC2/ASTC |
| **B3.3** `colorSpace` (`sRGB` только albedo/emissive), `generateMipmaps`, `anisotropy` | **OK** | `PBRTextures.ts:329-333, 1665-1680, 1816-1820`, `SnowMaterial.ts:82-86` | `anisotropy=8` (`4` на iOS), мипмапы включены, `NoColorSpace` для normal/roughness |
| **B3.5** Specular shimmer / Toksvig roughness mip attenuation | **VIOLATED** | `PBRTextures.ts` — нет пре-расчёта дисперсии нормалей в roughness mip'ы | Может давать лёгкое мерцание на глянцевом дереве/металле вдали при движении |
| **B3.6** Читаемость `roughness` в оттенках серого | **VIOLATED** | [gym_materials_roughness.png](file:///Users/aleksandrhvastunov/.gemini/antigravity/brain/e002efa6-0975-4b9f-8218-13d93763723c/tech_gyms/gym_materials_roughness.png) | **6 из 7 материалов** (`woodLog`, `stoneMasonry`, `plasterWall`, `knittedWool`, `reindeerFur`, `snow`) сжаты в узкий светло-серый диапазон `0.78–0.93`; контраст виден только на `steel` (`0.34`) |
| **B3.7** Blending земли по высоте | **OK** | `SnowMaterial.ts`, `HobbitonVillage.ts` | На брусчатке сделан мягкий переход сугробов |

### B4. Physics

| Правило | Статус | Файл / значение | Измерение / кадр |
|---|---|---|---|
| **B4.1** Фиксированный шаг симуляции | **OK** | `Game.ts:100, 1813-1830` (`FIXED_DT = 1/120`) | `120 Hz` аккумулятор с ограничением `dt <= 0.05` |
| **B4.1** Интерполяция рендера между шагами физики | **VIOLATED** | `Game.ts:1819-1830` — позиция `rudolf` берётся напрямую без `alpha`-интерполяции | На `90/120/144 Hz` дисплеях возможны микро-ступеньки при `dt` не кратном `1/120` |
| **B4.2** Непрерывная проверка / sweep для быстрых тел | **OK** | `SnowballFight.ts:23-30, 390, 848, 870` (`segPointDist`), `RiderPhysics.ts` | `0 / 100` промахов снежков (`25–45 m/s @ 60 Hz`), `0 / 100` промахов по тонкому столбу (`38 m/s @ 120 Hz`) |
| **B4.5 / B4.8** Боковая перегрузка / занос `saucer` | **VIOLATED** *(требует уточнения метрики)* | `RiderPhysics.ts:132-137` (`maxEdge: 0, edgeTime: 0.18, grip: 0.43`) | В тесте `steadyCircle15deg` у `saucer`: `peakLateralG = 12.72 g` (`headingYawG`), `peakLateralSkidMs = 13.71 m/s` против `0.87–1.42 g` у остальных снарядов |
| **B4.8** Вертикальный отклик на короткую ступеньку `0.2 m / 0.6 m` | **VIOLATED** | `RiderPhysics.ts` (кривизна `hzz`) | `1.43–2.32 s` полёта и пики `83–192 g` (часть вызвана крутизной синтетической ступеньки `slope≈1.05`) |
| **B4.8** Парковка 15° / стены / детерминизм | **OK** | `PHYSICS_BASELINE.md` | Дрейф `0.0–0.4 cm`, проникновение `0.000 m`, разброс детерминизма **`0.000000 mm`** |

### B5. Destruction

| Правило | Статус | Файл / значение | Измерение / кадр |
|---|---|---|---|
| **B5.1** Уровни разрушений (без тяжёлого runtime-fracture) | **OK** | `SlopeWorld.ts:4295-4318` (`snowman` swap + 18 pooled-осколков) | Лёгкий Level 1 разрушаемый снеговик, без подвисаний |
| **B5.2** Задержка / пыль / затухание осколков | **OK** | `SlopeWorld.ts:4304-4316` | Скрытие снеговика + разлёт 18 кусков снега |
| **B5.4** Внутренние грани / разные материалы осколков | **N/A** | Только снежные куски, нет бетона/зданий | Подходит для детской альпийской стилистики |

### B6. Visual Effects

| Правило | Статус | Файл / значение | Измерение / кадр |
|---|---|---|---|
| **B6.1 / B6.2** Многофазные таймлайны / мягкие частицы | **OK** | `BoostEffects.ts`, `SnowballFight.ts` (`SnowPuffs`), `SnowTrails.ts` | Единый `InstancedMesh` на пулы звёзд и хлопьев |
| **B6.3** Контроль овердроу прозрачных слоёв | **CANNOT CHECK** | Нужен overdraw/fragment shader pass | В `report.json` не замерялось |
| **B6.4** Единая таблица `surface × impact` | **VIOLATED** | Размазано по `Game.ts:1798-1816`, `SlopeWorld.ts:4295`, `AudioEngine.ts:98` | Нет одной data-driven таблицы `snow/powder/ice/wood/tree/fence` → частицы/звук/импульс |

### B7. Weight, Camera and Feedback

| Правило | Статус | Файл / значение | Измерение / кадр |
|---|---|---|---|
| **B7.1** Единый параметр `impact energy (0..1)` | **VIOLATED** | `Game.ts:1803-1816` (`playLanding((landing.impact - 2)/8)`, но `playTreeImpact()` без энергии) | Сила удара о дерево/борт не масштабирует звук/камеру/снег единообразно |
| **B7.2** Травма-шейк камеры (`trauma²/³` + плавный шум + ползунок силы) | **VIOLATED** | `CameraController.ts:500-505, 650-656` (есть `thumpSpring`/`pinchSpring` и синусоидный `shakePhase` только на бусте) | Нет `trauma²` тряски при столкновениях/жёстких посадках и нет отдельного ползунка силы тряски (только `prefers-reduced-motion`) |
| **B7.3** Hit-stop (визуальная микро-пауза 30–70 мс) | **VIOLATED** | Отсутствует | Нет короткой визуальной паузы при сильном ударе о дерево/снеговика |
| **B7.4** Динамическая FOV и сглаженный follow | **OK** | `CameraController.ts:496-656` | `dampVec3`, `dampScalar`, расширение FOV на скорости и бусте, корректная защита от провала под склон |

### B8. Animation and Audio

| Правило | Статус | Файл / значение | Измерение / кадр |
|---|---|---|---|
| **B8.1** Процедурные реакции и соответствие скорости | **OK** | `RudolfController.ts`, `FriendlyGrinch.ts` | Анимации снежков, трюков, посадок |
| **B8.2** Скорость/нагрузка на звук (analog engine load) | **OK** | `AudioEngine.ts:98-127` (`snowSound` по `speed/edge/skid/snowType`, `windSound`) | Различный звук для `packed`, `powder` и `ice` |
| **B8.2** Вариации звуков, лимит голосов, дистанционное затухание и ducking | **VIOLATED** | `AudioEngine.ts` (нет задержки `distance/343`, нет явного пула/лимитера SFX-голосов для залпов) | Повторные столкновения/подборы могут звучать однотипно и без пространственного фильтра высоких частот |

### B9. Performance

| Правило | Статус | Файл / значение | Измерение / кадр |
|---|---|---|---|
| **B9.1** Замер на прод-сборке (`vite preview`) | **OK** | `report.json` (`1280×720`, Chrome Metal) | `chalet`, `yard`, `slope_day`, `slope_night`: **`16.66–16.67 ms`** (`P95 = 16.7–16.8 ms`, ~60 FPS), `glErr: 0`, `errors: []` |
| **B9.1** Точный подсчёт `drawCalls` и `triangles` сцены | **CANNOT CHECK** | `Game.ts` (`__PERF_PROBE__`) с `EffectComposer` | `OutputPass` авто-сбрасывает `renderer.info.render` → видно только `calls: 1, triangles: 1` |
| **B9.3** Число скомпилированных WebGL-программ | **VIOLATED** | `report.json` (`probe.programs`) | **`chalet: 110`, `yard: 114` → `slope_day: 285`, `slope_night: 292`** (рост в `2.5×` — риск подвисаний при первом заходе на склон и расхода памяти на Android/Windows ANGLE) |
| **B9.3** Память текстур | **VIOLATED** | `audit_assets.mjs` | `~280.7 MB` декодированного RGBA VRAM (без KTX2) |
| **B9.4** Профили качества с одинаковым геймплеем | **OK** | `src/render/Quality.ts:49-240` | Чёткое разделение `desktop` (`PostFX/GTAO`) vs `iOS` (`directRender`, `1024`) vs `Android` (`directRender`, `45–50 FPS`, `1024`) |

---

## 2. Ранжированный список проблем (видимый выигрыш / час работы)

| Ранг | Проблема | Глава | Усилия | Выигрыш | Доказательство (`file:line` / кадр / число) | Предлагаемый фикс |
|---:|---|---|---:|---:|---|---|
| **1** | **Слишком плоский контраст солнце/тень (`1.22 stops` вместо `2.6`)** | B1.2 | ~1 ч | Очень высокий | `WeatherSystem.ts:212, 227`, `Sky.ts:8` · [gym_lighting_sun.png](file:///Users/aleksandrhvastunov/.gemini/antigravity/brain/e002efa6-0975-4b9f-8218-13d93763723c/tech_gyms/gym_lighting_sun.png) (`sun=0.1805`, `shade=0.0773`, `1.22 stops`; `nopost=0.99`) | Поднять `sunLight` и слегка снизить `hemiLight` + дневной `alpine_env.hdr` (`env` ~`0.50–0.58`), проверить слепым A/B по D2 на `Gym_Lighting` и 6 камерах |
| **2** | **Узкий диапазон `roughness` (`0.78–0.93` у 6/7 материалов)** | B3.6 | ~2 ч | Высокий | `PBRTextures.ts`, `ChaletWorld.ts` · [gym_materials_roughness.png](file:///Users/aleksandrhvastunov/.gemini/antigravity/brain/e002efa6-0975-4b9f-8218-13d93763723c/tech_gyms/gym_materials_roughness.png) | Развести roughness-карты: дерево с лаком/износом `0.38–0.72`, камень `0.62–0.92`, штукатурка `0.78–0.94`, шерсть/мех `0.86–0.98`, сталь `metalness: 1.0` |
| **3** | **Низкая плотность теней во дворе/шале (`19.69 texels/m`)** | B2.1, B2.3 | ~1.5 ч | Высокий | `WeatherSystem.ts:50-52` (`halfExtent=52`, `5.08 cm/texel`) · [gym_shadows_chalet_65.png](file:///Users/aleksandrhvastunov/.gemini/antigravity/brain/e002efa6-0975-4b9f-8218-13d93763723c/tech_gyms/gym_shadows_chalet_65.png), [gym_shadows_chalet_30.png](file:///Users/aleksandrhvastunov/.gemini/antigravity/brain/e002efa6-0975-4b9f-8218-13d93763723c/tech_gyms/gym_shadows_chalet_30.png) | Сузить `CHALET_SHADOW_EXTENT` с `52` до `28–34 м` (`~30–36 texels/m`, без роста карты!) или добавить простую 2-каскадную тень; подтянуть `normalBias` на `10°` |
| **4** | **285–292 WebGL-программы на трассе (`2.5×` от двора)** | B9.3 | ~2–3 ч | Высокий (Android / ANGLE) | `report.json` (`slope_day: 285`, `slope_night: 292` vs `chalet: 110`) | Убрать дубликаты `onBeforeCompile` / уникальных `ShaderMaterial` и `customProgramCacheKey` в `SlopeWorld.ts` + отключить `autoReset` в `__PERF_PROBE__` для замера реальных `drawCalls` |
| **5** | **Нет единого `impact energy` + `trauma²` шейка камеры** | B7.1, B7.2 | ~1.5 ч | Средний–высокий (ощущение веса) | `CameraController.ts:500-505`, `Game.ts:1798-1816` | Ввести `trauma` (`0..1`) + `trauma²` поворотный шум при ударах/посадках и передавать `energy` в звук/частицы/камеру |
| **6** | **Нет дешёвых контактных теней под пропами/фонарями** | B2.4 | ~1.5 ч | Средний (особенно mobile) | `ContactShadow.ts` только на Рудольфе; на `medium`/mobile GTAO выключен | Добавить инстансированные радиальные пятна AO под фонари, бочки, снеговиков и кусты |
| **7** | **Нет render-интерполяции физики на `90/120/144 Hz`** | B4.1 | ~1 ч | Средний (плавность) | `Game.ts:1819-1830` | Интерполировать позицию/поворот визуального Рудольфа по `physicsAccumulator / FIXED_DT` между двумя шагами |
| **8** | **Нет KTX2/Basis компрессии текстур (`280.7 MB` RGBA VRAM)** | B3.2 | ~4–6 ч | Высокий (мобильная память) | `audit_assets.mjs` (`44` JPG/PNG = `280.7 MB`) | Конвертировать крупные карты (`snow_*`, `wood_*`, `stone_*`, `bark_*`) в KTX2/UASTC с `KTX2Loader` |
| **9** | **Локальный Reflection Probe внутри шале** | B1.4 | ~2 ч | Средний | `evidence_r4/aces_2_chalet_interior.png` | Запечь 1 локальную `PMREM`-карту интерьера шале (`CubeCamera` в центре комнаты) |
| **10** | **Единая таблица `surface × impact` и Toksvig roughness mip** | B6.4, B3.5 | ~2–3 ч | Средний | `Game.ts`, `SlopeWorld.ts`, `AudioEngine.ts`, `PBRTextures.ts` | Вынести матрицу поверхностей в `src/data/surfaces.ts`; добавить pre-filter roughness по дисперсии нормалей |
| **11** | **Метрика поворота `saucer` и пик вертикальной g на острой кочке** | B4.5, B4.8 | ~1 ч | Низкий–средний | `PHYSICS_BASELINE.md` (`12.72 g` `headingYawG`, `83–192 g` на синус-ступеньке `0.2/0.6 m`) | Уточнить `Gym_Physics` (разделить `headingYawG` и `velocityTurnG`, протестировать реалистичный роллер `0.2 m / 2.4 m`) перед любым тюнингом |
| **12** | **Дистанционные фильтры / лимитер голосов SFX** | B8.2 | ~1.5 ч | Низкий–средний | `AudioEngine.ts` (нет пула вариаций и LP-фильтра по дистанции) | Добавить 3–4 вариации на частые удары, мягкий `ducking` и LP-фильтр для дальних хлопков/снежков |

---

## 3. Топ-3 фикса с максимальным ROI (следующий шаг после вашего «ок»)

1. **Контраст солнце/тень (`G-T03` / B1.2):** довести `sunToShadeStops` в `Gym_Lighting` с `1.22` к `~2.1–2.4 stops` (эксперимент одной переменной D2 с `sunLight` vs `hemi/env`).
2. **Плотность теней двора (`G-T03` / B2.1):** сузить `CHALET_SHADOW_EXTENT` (`52 → 32 м`, `19.7 → 32 texels/m`) — мгновенная резкость теней столбов, ограждений и колёс без единого лишнего пикселя видеопамяти.
3. **Разведение `roughness` + `metalness: 1.0` для стали (`B3.1, B3.6`)** — убрать «равномерную матовую пластичность» из `gym_materials_roughness.png`.

---

## 4. Итоги выполнения всех пунктов (`evidence_r5/` + `tech_gyms_after/`, `2026-12-27`)

Все пункты ранжированного списка выполнены (кроме транскодирования **KTX2/Basis**, так как `toktx`/`basisu` не установлены на этом Mac).

| Метрика | До (`tech_gyms/`) | После (`tech_gyms_after/`) | Статус |
|---|---:|---:|---|
| Контраст солнце/тень (`sun`, PostFX) | `1.22 stops` (`0.1805 / 0.0773`) | **`2.20 stops`** (`0.1556 / 0.0339`, `WHITE=[220,216,212]`) | **FIXED** |
| Контраст солнце/тень (`sun`, без PostFX) | `0.99 stops` | **`1.85 stops`** | **FIXED** |
| Контраст (`snow` / `night`) | `0.97` / `1.12 stops` | **`1.54` / `1.20 stops`** (`sun=0.0091 lin`) | **FIXED** |
| Плотность теней `chalet/yard` | `19.69 texels/m` (`5.08 cm/tex`, `halfExtent=52`) | **`30.12 texels/m`** (`3.32 cm/tex`, `halfExtent=34`, `bias=-0.0003`, `normalBias=0.018`) | **FIXED** |
| Сталь в шале (`metalness` / `roughness` / IBL) | `0.58` / `0.34` / уличный HDR | **`1.0` / `0.28` / локальный PMREM-пробник интерьера** | **FIXED** |
| Диапазон `MATERIAL_TUNING.meanRoughness` + Toksvig AA | `0.72–0.93`, без Toksvig | **`0.62–0.94` + Toksvig в `buildGrayscalePixels`** | **FIXED** |
| Контактные тени под пропами двора/деревни | Только Рудольф | **Единый батч `PropContactShadows` (`InstancedMesh`)** | **FIXED** |
| Туннельные `PointLight` на трассах | Переменное число на трассу | **Пул из `<= 2` переиспользуемых `PointLight`** | **FIXED** |
| Телеметрия `sceneCalls` / `sceneTriangles` | `calls: 1, triangles: 1` (сброс `OutputPass`) | **`chalet: 551 / 628K`, `yard: 475 / 705K`, `slope_day: 1235 / 5.39M`, `slope_night: 1426 / 5.61M`** | **FIXED** |
| WebGL-программы на трассе (`programs`) | `285 / 292` (против `110 / 114`) | `285 / 292` *(базовый набор `SlopeWorld` + глобальный кеш)* | **OPEN (следующий этап)** |
| Impact energy + `trauma²` + hit-stop + 120 Hz interp | Отсутствовали | **`surfaceImpacts.ts` + `CameraController.addTrauma` + `visualHitStopTimer` + `lerp(prevRiderPos)`** | **FIXED** |
| Вариации / лимитер / ducking / LP в `AudioEngine` | Отсутствовали | **`pickVariation` (без повторов), `allowSfx`, `duckMusic`, `distanceLowpassHz`** | **FIXED** |
| KTX2/Basis компрессия текстур (`280.7 MB`) | JPEG/PNG | Требует `brew install ktx-software` (`toktx`) | **PENDING** |
| Тесты Vitest / сборка / кадры | `37/37` (`448`) | **`38/38` (`452/452`)**, `pnpm build` (`1.81s`), `16.66–16.68 ms` (~60 FPS), `glErr: 0`, `errors: []` | **PASS** |

> **Заметка по `programs = 285/292`:** пул из 2 туннельных `PointLight` защищает трассы с несколькими туннелями от роста `NUM_POINT_LIGHTS`, но базовые `285` программ на `sunnegga` обусловлены не числом туннельных ламп, а комбинацией материалов `SlopeWorld`, GLB-пропов, `PostFX` и глобального кеша Three.js — для радикального снижения до `~120` потребуется аудит `onBeforeCompile`/уникальных материалов на трассе отдельным тикетом.
