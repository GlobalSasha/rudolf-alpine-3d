# Чек-лист релиза — «Альпы Рудольфа» (`com.rudolfalpine.game`)

Готовые материалы и параметры для публикации в **RuStore**, **Google Play** и **Huawei AppGallery** (APK без зависимости от Google Play Services).

## 1. Идентификация сборки
- **Package / Application ID:** `com.rudolfalpine.game`
- **Название (RU):** Альпы Рудольфа
- **Название (EN):** Rudolf's Alpine
- **Версия:** `1.0.0` (`versionCode 3`)
- **minSdk / targetSdk / compileSdk:** `23` / `35` / `35`
- **Требование к GPU:** OpenGL ES 3.0 (`android:glEsVersion="0x00030000"`, `required="true"`)
- **Экраны и ориентация:** `small / normal / large / xlarge`, `fullUser`, `resizeableActivity="true"`, `density|fontScale` в `configChanges` (поддержка 5"–8" смартфонов, складных Huawei Mate X / Galaxy Z Fold и 8"–13" планшетов)
- **Вырезы камеры (notch / punch-hole):** `LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS` (API 30+) / `SHORT_EDGES` (API 28–29)
- **Predictive Back (Android 14/15):** `android:enableOnBackInvokedCallback="true"`
- **HMS / Huawei:** 0 зависимостей от Google Play Services — работает на Huawei без GMS и на всех Android-устройствах.

## 2. Артефакты сборки
Команда:
```bash
pnpm android:release
```
Выход:
- **`rudolf-alpine-release.apk`** — для **RuStore**, Huawei AppGallery и прямой установки
- **`rudolf-alpine-release.aab`** — для **Google Play Console**

Проверка подписи и чистоты пакета:
```bash
apksigner verify --print-certs rudolf-alpine-release.apk
unzip -l rudolf-alpine-release.apk | grep -E '\.glb\.bin|baseColor_' || echo "CLEAN"
```

## 3. Графические материалы
- Иконка 512×512: `store-assets/icon-512.png`
- Баннер 1024×500 (Feature Graphic): `store-assets/feature-graphic-1024x500.png`
- Скриншоты: `store-assets/screenshots/`
  - `phone_portrait.png` (`390×844` @ 3×)
  - `phone_landscape.png` (`640×360` @ 2×)
  - `tablet7_foldable.png` (`768×840` @ 2×)
  - `tablet10_landscape.png` (`1180×820` @ 2×)

### Видео-трейлеры (30 с, H.264 + AAC 48 kHz stereo, русские титры)
- **`store-assets/trailer/rudolf-alpine-trailer-16x9-1080p60.mp4`** — `1920×1080`, `60 fps`, `yuv420p`, `~30.0 с`, звук `-16.3 dB mean / -1.4 dB peak` — для **RuStore**, **Google Play** (YouTube) и промо-страниц.
- **`store-assets/trailer/rudolf-alpine-trailer-9x16-1080p60.mp4`** — `1080×1920`, `60 fps`, `yuv420p`, `~30.0 с`, безопасная зона титров под **YouTube Shorts / Reels / Telegram**.
- Структура (гибрид): 3D-интро в Blender 5.2.1 EEVEE → двор шале и снежки с Груммом → Sunnegga с отрядом пингвинов → «Звёздный Альпбург» → дуэль с Груммом на закате → ледяной тоннель на санках и праздничные шахматы → финальный пэкшот с иконкой и плашками RuStore / Google Play / Web.
- *Примечание:* файлы `store-assets/trailer/*.mp4` добавлены в `.gitignore`, чтобы не раздувать репозиторий; исходники готовы для прямой загрузки в консоли магазинов.

## 4. Метаданные для карточек магазинов

### RuStore (RU)
- **Категория:** Игры → Аркады / Спортивные / Семейные
- **Возрастной рейтинг:** `0+`
- **Краткое описание (до 80 символов):**
  `Новогодняя 3D-аркада: спуски по Альпам, шале, дуэль с Груммом и шахматы.`
- **Полное описание:**
  > «Альпы Рудольфа» — уютная новогодняя 3D-игра для всей семьи. Гуляйте по тёплому шале с камином и заснеженному двору, играйте в снежки и праздничные шахматы с Груммом, выбирайте лыжи, сноуборд, санки или ледянку и спускайтесь по 16 живописным альпийским трассам — от солнечного ледника Sunnegga до сказочного вечернего «Звёздного Альпбурга».
  >
  > - 16 трасс разной сложности с прыжками, трюками и 48 звёздами
  > - 4 снаряда: лыжи, сноуборд, санки и ледянка
  > - Режим дуэли с Груммом и семейный призрак
  > - Ежедневные заезды, адвент-календарь, квесты и гардероб
  > - Праздничные шахматы с видом сверху
  > - Полностью офлайн, без рекламы, встроенных покупок и регистрации
  > - Адаптация под смартфоны 5"–8", складные экраны и планшеты (книжная и альбомная ориентации)

### Google Play (EN)
- **Category:** Games → Sports / Casual (Family-friendly)
- **Age rating:** `PEGI 3` / `Everyone`
- **Short description (up to 80 chars):**
  `Cozy 3D holiday ski adventure: 16 Alpine slopes, chalet hub, duels & chess.`

## 5. Политика конфиденциальности и Data Safety
- **URL политики (RU/EN):** `https://globalsasha.github.io/rudolf-alpine-3d/privacy.html`
- **Контакт разработчика:** `a.hvastunov@gmail.com`
- **Сбор данных (Google Play Data Safety / RuStore):** **НЕТ** (0 собираемых данных, 0 передаваемых данных, нет рекламы, аналитики, трекеров и аккаунтов).
- **Локальное хранилище:** профили семьи, рекорды, настройки и звёзды хранятся только на устройстве в `localStorage` и `IndexedDB`. Удаляются кнопкой «Очистить рейтинг», очисткой данных приложения или удалением игры.
- **Семейная политика / 152-ФЗ / COPPA / GDPR:** соблюдено, соответствует `Google Play Families Policy`.

## 6. Проверка товарных знаков
- Используются только оригинальные названия (**«Альпы Рудольфа»**, **«Грумм»**, **«Alpine ACE»**).
- Сторонних брендов нет (автоматически проверяется `tests/release/storeReadiness.test.ts`).
