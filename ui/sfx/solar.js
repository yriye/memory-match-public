/**
 * 二十四节气配对音：按节气所属季节归为春/夏/秋/冬四类代表性短采样。
 * 配对命中时播放 SOLAR_SEASON_SAMPLES 对应的四季采样（CC0 录音裁切）；
 * 采样未就绪或加载/解码失败时由 audio.js 回退默认配对音（不再保留季节合成音）。
 * 节气 item key 到季节的映射见 SOLAR_SEASON_BY_ITEM（24 节气按顺序每 6 个一季）。
 */

/** @typedef {'spring' | 'summer' | 'autumn' | 'winter'} SolarSeason */

/**
 * 四季配对采样（全部 CC0 1.0 公有领域，BigSoundBank；来源/作者/处理详见 samples/LICENSES.md）：
 * spring 鸟鸣 Robin #1（Joseph SARDIN）https://bigsoundbank.com/robin-1-s1667.html
 * summer 蝉鸣 Cicada 2, short（Joseph SARDIN）https://bigsoundbank.com/cicada-2-short-s2398.html
 * autumn 草木沙沙 Miscanthus sinensis #1（Joseph SARDIN）https://bigsoundbank.com/miscanthus-sinensis-1-s1811.html
 * winter 踩雪 Footstep in the Snow #1（gamin）https://bigsoundbank.com/on-snow-s0208.html
 * 经 ffmpeg 裁切 0.75–0.85s、32kHz 单声道 16-bit WAV、首尾淡入淡出与响度归一（-16 LUFS）。
 * @type {Readonly<Record<SolarSeason, string>>}
 */
export const SOLAR_SEASON_SAMPLES = Object.freeze({
  spring: new URL('./samples/spring.wav', import.meta.url).href,
  summer: new URL('./samples/summer.wav', import.meta.url).href,
  autumn: new URL('./samples/autumn.wav', import.meta.url).href,
  winter: new URL('./samples/winter.wav', import.meta.url).href,
});

/**
 * 二十四节气 item key → 所属季节（按节气顺序每 6 个一季）。
 * @type {Readonly<Record<string, SolarSeason>>}
 */
export const SOLAR_SEASON_BY_ITEM = Object.freeze({
  // 春：立春 雨水 惊蛰 春分 清明 谷雨
  sprout: 'spring', 'heavy-rain': 'spring', 'flying-beetle': 'spring',
  flowers: 'spring', kite: 'spring', 'grain-bundle': 'spring',
  // 夏：立夏 小满 芒种 夏至 小暑 大暑
  lotus: 'summer', wheat: 'summer', sickle: 'summer',
  sun: 'summer', 'thermometer-hot': 'summer', 'heat-haze': 'summer',
  // 秋：立秋 处暑 白露 秋分 寒露 霜降
  'falling-leaf': 'autumn', 'wind-slap': 'autumn', dew: 'autumn',
  'maple-leaf': 'autumn', droplets: 'autumn', 'snowflake-1': 'autumn',
  // 冬：立冬 小雪 大雪 冬至 小寒 大寒
  'winter-hat': 'winter', snowing: 'winter', snowman: 'winter',
  dumpling: 'winter', 'winter-gloves': 'winter', 'thermometer-cold': 'winter',
});
