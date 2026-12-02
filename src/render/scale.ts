// How big buildings and colonists are drawn. One tile is 2 world units (TILE in world.ts).
// Kept free of Babylon imports so the HUD and tests can read it too.

/**
 * Building models are drawn this much bigger than they're modelled: they fill more of their plot
 * and stand a third taller, so a colonist fits through the doors.
 */
export const BUILDING_SCALE = { xz: 1.12, y: 1.35 } as const;

/** Colonists are modelled about 1.27 units tall. At this scale they stand about 1.4, two-thirds of a tile. */
export const COLONIST_SCALE = 1.1;
