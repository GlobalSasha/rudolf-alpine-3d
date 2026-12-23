import { expect, it, vi } from 'vitest';
import { Scene, Vector3 } from 'three';
import { WeatherSystem, WEATHER_PRESETS } from '../../src/render/WeatherSystem';

it('keeps twilight across weather switches and restores the daylight preset on exit', () => {
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  const scene = new Scene();
  const weather = new WeatherSystem(scene, 'snow');
  try {
    const focus = new Vector3();
    weather.update(1 / 60, focus);
    const daylight = weather.hemiLight.groundColor.clone();
    const lights = scene.children.slice();
    weather.setTwilight(true);
    weather.update(1 / 60, focus);
    const night = weather.getState().skyTopHex;
    expect(night).not.toBe(WEATHER_PRESETS.snow.skyTopHex);
    expect(weather.hemiLight.groundColor.equals(daylight)).toBe(false);
    weather.setWeather('sun', true);
    expect(weather.getState().skyTopHex).toBe(night);
    expect(weather.getState().snowfall).toBe(0);
    weather.setWeather('snow', true);
    weather.setTwilight(false);
    weather.update(1 / 60, focus);
    expect(weather.getState()).toEqual(WEATHER_PRESETS.snow);
    expect(weather.hemiLight.groundColor.equals(daylight)).toBe(true);
    expect(scene.children).toEqual(lights);
  } finally {
    weather.dispose();
    vi.unstubAllGlobals();
  }
});
