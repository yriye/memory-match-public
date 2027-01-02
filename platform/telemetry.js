/**
 * TelemetryAdapter（适配器接口）：埋点上报。
 * P1 空实现：任何参数下均可安全调用、无副作用；P2 换真实上报时接口不变。
 */

/**
 * @typedef {Object} TelemetryAdapter
 * @property {(event?: unknown, payload?: unknown) => void} track
 */

/**
 * 创建 TelemetryAdapter（P1 空埋点实现）。
 * @returns {TelemetryAdapter}
 */
export function createTelemetryAdapter() {
  return Object.freeze({
    track() {},
  });
}
