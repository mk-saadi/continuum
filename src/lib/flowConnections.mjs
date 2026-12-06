// Only adjacent rows connect: skipping a row would draw through intervening cards.
export function flowConnections(rows, explicitEdges) {
  if (Array.isArray(explicitEdges)) {
    const locations = new Map();
    rows.forEach((row, r) => row.forEach((card, c) => {
      if (typeof card.id === 'string' && !locations.has(card.id)) locations.set(card.id, [r,c]);
    }));
    const seen = new Set();
    return explicitEdges.slice(0,128).flatMap(edge => {
      const from = locations.get(edge?.from), to = locations.get(edge?.to);
      if (!from || !to || to[0] !== from[0]+1) return [];
      const key = `${from}:${to}`;
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ from, to }];
    });
  }
  return rows.slice(0,-1).flatMap((row,r) => {
    const next = rows[r+1];
    if (row.length === 1) return next.map((_,c)=>({from:[r,0],to:[r+1,c]}));
    if (next.length === 1) return row.map((_,c)=>({from:[r,c],to:[r+1,0]}));
    if (row.length === next.length) return row.map((_,c)=>({from:[r,c],to:[r+1,c]}));
    return []; // Unequal multi-card rows need author-selected edges.
  });
}
export function flowCurve(source, target) {
  const mid = (source.y + target.y)/2;
  return `M ${source.x} ${source.y} C ${source.x} ${mid}, ${target.x} ${mid}, ${target.x} ${target.y}`;
}
