import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ChaletWorld } from '../../src/world/ChaletWorld';

const ROOT = resolve(__dirname, '../..');

describe('Store-readiness (RuStore & Google Play) Stage 1 invariants', () => {
  it('contains no third-party trademark strings in user-facing UI/gameplay copy', () => {
    const chalet = new ChaletWorld();
    const labels = chalet.getInteractables().map((i) => i.label).join(' | ');
    expect(labels).not.toMatch(/гринч/i);
    expect(labels).toMatch(/грумм/i);
    chalet.dispose();

    const uiSrc = readFileSync(resolve(ROOT, 'src/ui/UIManager.ts'), 'utf8');
    expect(uiSrc).not.toMatch(/Elan ACE|Сноуборд Burton|Гринч/i);
    expect(uiSrc).toMatch(/Alpine ACE/);
    expect(uiSrc).toMatch(/privacy\.html/);

    const snowballSrc = readFileSync(resolve(ROOT, 'src/gameplay/SnowballFight.ts'), 'utf8');
    expect(snowballSrc).not.toMatch(/Гринч/);
    expect(snowballSrc).toMatch(/Грумм/);

    const gameSrc = readFileSync(resolve(ROOT, 'src/core/Game.ts'), 'utf8');
    expect(gameSrc).not.toMatch(/Гринч/);
    expect(gameSrc).toMatch(/__rudolfHandleBack/);
  });

  it('ships bilingual privacy.html covering 152-FZ and COPPA/GDPR', () => {
    const html = readFileSync(resolve(ROOT, 'public/privacy.html'), 'utf8');
    expect(html).toMatch(/152-ФЗ/);
    expect(html).toMatch(/COPPA|Privacy Policy/i);
    expect(html).toMatch(/a\.hvastunov@gmail\.com/);
    expect(html).toMatch(/localStorage/);
  });

  it('declares android:appCategory="game", fullUser large-screen support, GLES3, IndexedDB privacy, and ignores keystores', () => {
    const manifest = readFileSync(resolve(ROOT, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
    expect(manifest).toMatch(/android:appCategory="game"/);
    expect(manifest).toMatch(/android:screenOrientation="fullUser"/);
    expect(manifest).toMatch(/android:resizeableActivity="true"/);
    expect(manifest).toMatch(/android:enableOnBackInvokedCallback="true"/);
    expect(manifest).toMatch(/android:glEsVersion="0x00030000"/);
    expect(manifest).toMatch(/<supports-screens/);

    const privacy = readFileSync(resolve(ROOT, 'public/privacy.html'), 'utf8');
    expect(privacy).toMatch(/IndexedDB/);

    const gradle = readFileSync(resolve(ROOT, 'android/app/build.gradle'), 'utf8');
    expect(gradle).toMatch(/versionName\s+"1\.0\.0"/);
    expect(gradle).toMatch(/versionCode\s+3/);
    expect(gradle).toMatch(/signingConfigs/);

    const manifestWeb = readFileSync(resolve(ROOT, 'public/manifest.webmanifest'), 'utf8');
    expect(manifestWeb).toMatch(/"orientation":\s*"any"/);
    expect(manifestWeb).toMatch(/icon-512\.png/);

    const gitignore = readFileSync(resolve(ROOT, '.gitignore'), 'utf8');
    expect(gitignore).toMatch(/\*\.jks/);
    expect(gitignore).toMatch(/keystore\.properties/);
    expect(gitignore).toMatch(/\*\.apk/);
    expect(gitignore).toMatch(/\*\.aab/);
  });
});
