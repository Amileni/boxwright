/** Physical constants used across the engine, SI units, air at 20 °C and sea level. */

/** Speed of sound in air, m/s. */
export const SPEED_OF_SOUND = 343.2;

/** Density of air, kg/m³. */
export const AIR_DENSITY = 1.204;

/** Reference sound pressure for dB SPL, Pa. */
export const P_REF = 20e-6;

/** Speed of sound in dry air for a given temperature in °C, m/s. */
export function speedOfSound(celsius: number): number {
  return 331.3 * Math.sqrt(1 + celsius / 273.15);
}

/** Density of dry air at sea level for a given temperature in °C, kg/m³. */
export function airDensity(celsius: number): number {
  return 101325 / (287.058 * (celsius + 273.15));
}
