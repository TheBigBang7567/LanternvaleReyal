import { Vector3 } from '@babylonjs/core';
import { Dungeon, ARENA_ROOM } from './Dungeon';

/**
 * Authored positions for the dungeon encounter. Pure data derived from the
 * dungeon grid - no Babylon nodes - so it can be validated headlessly.
 */
export interface EncounterLayout {
  /** Guard-hall sentries, in a ring so they flank the hall rather than stack. */
  guards: Vector3[];
  /** Where the Orc Brute walks in. */
  boss: Vector3;
  /** Treasure chest at the far end of the arena. */
  chest: Vector3;
  /** Portcullis line between the corridor (row 20) and the arena (row 21). */
  gate: {
    x0: number;
    x1: number;
    z: number;
    minY: number;
    maxY: number;
    /** World positions of the three portcullis bars. */
    bars: Vector3[];
  };
}

/** Guard-hall anchor cells - deliberately spread around the room's edges. */
const GUARD_CELLS: Array<[number, number]> = [
  [7, 13],
  [13, 13],
  [7, 16],
  [13, 16],
  [10, 14],
  [10, 16],
  [8, 15],
  [12, 15],
  [10, 12],
  [10, 17],
];

export const MAX_GUARDS = GUARD_CELLS.length;

/**
 * `wave` adds extra sentries (up to MAX_GUARDS) and nudges the boss spawn
 * slightly deeper into the arena so repeat fights don't feel identical.
 */
export function encounterLayout(dungeon: Dungeon, wave = 0): EncounterLayout {
  const guardCount = Math.min(MAX_GUARDS, 4 + wave * 2);
  const guards: Vector3[] = [];
  for (let i = 0; i < guardCount; i++) {
    const [col, row] = GUARD_CELLS[i % GUARD_CELLS.length];
    guards.push(dungeon.cellPoint(col, row));
  }

  const centreCol = Math.floor((ARENA_ROOM.c0 + ARENA_ROOM.c1) / 2);
  const bossRow = ARENA_ROOM.r0 + 5 + Math.min(3, wave);
  const boss = dungeon.cellPoint(centreCol, bossRow);
  const chest = dungeon.cellPoint(centreCol, ARENA_ROOM.r1 - 2);

  // Portcullis spans the full corridor mouth between rows 20 and 21.
  const bars: Vector3[] = [];
  const gateRows = [20, 21];
  const z = dungeon.rowBoundaryZ(gateRows[0]);
  const x0 = dungeon.cellPoint(9, 20).x - 0.5;
  const x1 = dungeon.cellPoint(11, 20).x + 0.5;
  for (let i = 0; i < 3; i++) bars.push(new Vector3(x0 + 0.5 + i, dungeon.floorY, z));

  return {
    guards,
    boss,
    chest,
    gate: { x0, x1, z, minY: dungeon.floorY, maxY: dungeon.ceilingY, bars },
  };
}

export { GUARD_CELLS };

/** Cells that must be walkable for the encounter to work (used by tests). */
export const ENCOUNTER_CELLS: Array<{ col: number; row: number; label: string }> = [
  ...GUARD_CELLS.map(([col, row]) => ({ col, row, label: `guard@${col},${row}` })),
  { col: 10, row: 20, label: 'corridor before the gate' },
  { col: 10, row: 21, label: 'arena mouth' },
];
