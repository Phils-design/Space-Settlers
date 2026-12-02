// How big buildings and colonists are drawn.
// Kept free of Babylon imports so the sim, the HUD and tests can read it too.

/** World units to a map tile. */
export const TILE = 2;

/**
 * Building models are drawn this much bigger than they're modelled: they fill more of their plot
 * and stand a third taller, so a colonist fits through the doors.
 */
export const BUILDING_SCALE = { xz: 1.12, y: 1.35 } as const;

/** Colonists are modelled about 1.27 units tall. At this scale they stand about 1.4, two-thirds of a tile. */
export const COLONIST_SCALE = 1.1;
