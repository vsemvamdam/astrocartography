/* Timezone Boundary Builder / © OpenStreetMap contributors. Polygon DB: ODbL 1.0.
   Offline-capable map data; present-day boundaries point to IANA historical rules. */
(function (root) {
  'use strict';
  const VERSION = '2026d';
  const SCALE = 100000;
  const TILE = 30;
  // Simplification uses 8 integer units, quantization <1; stay farther away
  // from real edges when choosing a timezone. Tile edges have 100-unit padding.
  const EDGE = 12;
  const CACHE_SIZE = 8;
  const script = typeof document === 'object' && document.currentScript;
  const dir = script && script.src
    ? new URL(`../assets/tz-polygons-${VERSION}/`, script.src).href
    : `assets/tz-polygons-${VERSION}/`;
  let manifest;
  const cache = new Map();

  async function getJSON(file) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timeout = ctl && setTimeout(() => ctl.abort(), 12000);
    try {
      const r = await fetch(dir + file, ctl ? { signal: ctl.signal } : undefined);
      if (!r.ok) throw new Error(`Timezone polygons: ${file} (HTTP ${r.status})`);
      return await r.json();
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  function index() {
    if (!manifest) {
      manifest = getJSON('manifest.json').then(data => {
        if (data.version !== VERSION || data.scale !== SCALE || data.tileDegrees !== TILE ||
            !Array.isArray(data.tiles) || data.tiles.some(id => !/^\d{1,2}-\d$/.test(id))) {
          throw new Error('Unsupported timezone polygon manifest');
        }
        return new Set(data.tiles);
      }).catch(e => { manifest = undefined; throw e; });
    }
    return manifest;
  }

  async function getTile(id) {
    if (!(await index()).has(id)) return [];
    let request = cache.get(id);
    if (request) cache.delete(id);
    else {
      request = getJSON(id + '.json').then(data => {
        if (!Array.isArray(data)) throw new Error('Invalid timezone polygon tile');
        return data;
      }).catch(e => { if (cache.get(id) === request) cache.delete(id); throw e; });
    }
    cache.set(id, request);
    if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
    return request;
  }

  const coordinates = new WeakMap();
  function decode(ring) {
    if (coordinates.has(ring)) return coordinates.get(ring);
    const bytes = atob(ring[4]);
    const pts = [];
    let val = 0, shift = 0, x = 0, y = 0, isX = true;
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes.charCodeAt(i);
      if (shift > 28) throw new Error('Invalid timezone polygon integer');
      val += (b & 127) * 2 ** shift;
      if (b & 128) { shift += 7; continue; }
      const signed = val % 2 ? -(val + 1) / 2 : val / 2;
      if (isX) { x += signed; pts.push(x); }
      else { y += signed; pts.push(y); }
      isX = !isX;
      val = shift = 0;
    }
    if (shift || !isX || pts.length < 6) throw new Error('Invalid timezone polygon ring');
    const result = Int32Array.from(pts);
    coordinates.set(ring, result);
    return result;
  }

  function inBounds(ring, x, y) {
    return x >= ring[0] - EDGE && x <= ring[2] + EDGE &&
      y >= ring[1] - EDGE && y <= ring[3] + EDGE;
  }

  // -1 outside, 0 too close to the estimated edge, 1 strictly inside.
  function hitRing(ring, x, y) {
    if (!inBounds(ring, x, y)) return -1;
    const points = decode(ring);
    let inside = false;
    for (let i = 0, j = points.length - 2; i < points.length; j = i, i += 2) {
      const ax = points[j], ay = points[j + 1], bx = points[i], by = points[i + 1];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
      if (y < Math.min(ay, by) - EDGE || y > Math.max(ay, by) + EDGE ||
          x < Math.min(ax, bx) - EDGE || x > Math.max(ax, bx) + EDGE) continue;
      const dx = bx - ax, dy = by - ay, lengthSq = dx * dx + dy * dy;
      const a = lengthSq ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lengthSq)) : 0;
      const rx = x - ax - a * dx, ry = y - ay - a * dy;
      if (rx * rx + ry * ry <= EDGE * EDGE) return 0;
    }
    return inside ? 1 : -1;
  }

  async function locate(lat, lon) {
    const col = Math.min(11, Math.floor((lon + 180) / TILE));
    const row = Math.min(5, Math.floor((lat + 90) / TILE));
    const tile = await getTile(`${col}-${row}`);
    const x = lon * SCALE, y = lat * SCALE;
    let matched = null;
    for (const [zone, polys] of tile) {
      for (const [outer, ...holes] of polys) {
        const h = hitRing(outer, x, y);
        if (h === 0) return null;
        if (h < 0) continue;
        let insideHole = false;
        for (const hole of holes) {
          const holeHit = hitRing(hole, x, y);
          if (holeHit === 0) return null;
          if (holeHit === 1) { insideHole = true; break; }
        }
        if (insideHole) continue;
        if (matched && matched !== zone) return null;
        matched = zone;
      }
    }
    return matched;
  }

  async function lookup(lat, lon) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) >= 90 || Math.abs(lon) > 180) return null;
    if (180 - Math.abs(lon) <= EDGE / SCALE) {
      // The data partitions the geometry at 180°. Avoid falsely classifying
      // the partition as a physical edge, accepting only agreement either side.
      const west = await locate(lat, 180 - 2 * EDGE / SCALE);
      const east = await locate(lat, -180 + 2 * EDGE / SCALE);
      return west === east ? west : null;
    }
    const zone = await locate(lat, lon);
    // A few civil settlements use a different clock from their enclosing
    // polygon. Match the exact catalogue point only, never a nearby point,
    // a missing zone, an ambiguous border, or a changed upstream polygon.
    for (const [y, x, from, to] of root.ACG_DATA?.cityZoneExceptions || []) {
      if (zone === from && Math.abs(lat - y / 100) < 1e-10 && Math.abs(lon - x / 100) < 1e-10) return to;
    }
    return zone;
  }

  root.TzPolygons = Object.freeze({ lookup, version: VERSION });
})(typeof window !== 'undefined' ? window : globalThis);
