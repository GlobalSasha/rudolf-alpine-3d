import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.rudolfalpine.game',
  appName: 'Альпы Рудольфа',
  webDir: 'dist',
  backgroundColor: '#0b111b',
  server: {
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#0b111b',
  },
};

export default config;
