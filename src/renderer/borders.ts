export type Side = 'top' | 'right' | 'bottom' | 'left';
export type Choice = Side | 'all' | 'outer' | 'inner' | 'none';
const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

/** The table as a grid, with merged cells filling every position they cover. */
export function grid(table: HTMLTableElement): HTMLTableCellElement[][] {
  const g: HTMLTableCellElement[][] = [];
  [...table.rows].forEach((row, r) => {
    let c = 0;
    g[r] ??= [];
    for (const cell of row.cells) {
      while (g[r]![c]) c++;
      for (let y = 0; y < Math.min(cell.rowSpan || 1, table.rows.length - r); y++) for (let x = 0; x < cell.colSpan; x++) (g[r + y] ??= [])[c + x] = cell;
      c += cell.colSpan;
    }
  });
  return g;
}

/**
 * Set borders on some cells. An edge shared with a neighbour is written on both cells,
 * so the result is the same in every mail app.
 */
export function setBorders(table: HTMLTableElement, cells: Set<HTMLTableCellElement>, choice: Choice, css: string, set: (el: HTMLElement, prop: string, value: string) => void): void {
  const g = grid(table);
  const shared = getComputedStyle(table).borderCollapse === 'collapse';
  const wanted = (side: Side, outer: boolean) => choice === 'all' || choice === 'none' || choice === side && outer || choice === 'outer' && outer || choice === 'inner' && !outer;
  const value = choice === 'none' ? 'none' : css;
  const at = (r: number, c: number) => g[r]?.[c];
  g.forEach((row, r) => row.forEach((cell, c) => {
    if (!cells.has(cell)) return;
    const around: [Side, HTMLTableCellElement | undefined][] = [['top', at(r - 1, c)], ['bottom', at(r + 1, c)], ['left', at(r, c - 1)], ['right', at(r, c + 1)]];
    for (const [side, other] of around) {
      if (other === cell) continue;
      const outer = !other || !cells.has(other);
      if (!wanted(side, outer)) continue;
      set(cell, `border-${side}`, value);
      if (other && (shared || !outer)) set(other, `border-${OPPOSITE[side]}`, shared || choice === 'none' ? value : css);
    }
  }));
}
