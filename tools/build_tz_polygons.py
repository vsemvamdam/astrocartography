#!/usr/bin/env python3
"""Build geographic timezone tile DB from a pinned, comprehensive TBB release."""
import argparse
import base64
import collections
import hashlib
import io
import json
import math
import pathlib
import zipfile

from shapely import box, make_valid
from shapely.geometry import shape

VERSION = "2026d"
ARCHIVE_SHA256 = "f72a40a0d00ef4464ad5f6dee85e0bf727e3fbe5ade360d8830f5a1db7d5f44b"
SCALE = 100_000
TILE = 30
PAD = .001
SIMPLIFY = .00008


def features(source):
    """Stream elements of the GeoJSON features array (only one feature in memory)."""
    decoder = json.JSONDecoder()
    content = source.read(65536)
    marker = '"features":'
    pos = content.index("[", content.index(marker) + len(marker)) + 1
    content = content[pos:].lstrip()
    while content and not content.startswith("]"):
        while True:
            try:
                entry, end = decoder.raw_decode(content)
                break
            except json.JSONDecodeError:
                extra = source.read(1 << 20)
                if not extra:
                    raise
                content += extra
        yield entry
        content = content[end:].lstrip()
        while not content:
            content = source.read(65536).lstrip()
            if not content:
                raise ValueError("truncated feature collection")
        if content.startswith(","):
            content = content[1:].lstrip()
            while not content:
                content = source.read(65536).lstrip()
                if not content:
                    raise ValueError("truncated feature collection")
        elif not content.startswith("]"):
            raise ValueError("invalid feature separator")


def polygons(geometry):
    if geometry.is_empty:
        return
    if geometry.geom_type == "Polygon":
        yield geometry
    elif geometry.geom_type in ("MultiPolygon", "GeometryCollection"):
        for member in geometry.geoms:
            yield from polygons(member)


def encode_sint(encoded, value):
    u = value * 2 if value >= 0 else -value * 2 - 1
    while u >= 128:
        encoded.append((u & 127) | 128)
        u >>= 7
    encoded.append(u)


def pack_ring(ring):
    points = []
    for x, y, *_ in ring.coords:
        pt = (round(x * SCALE), round(y * SCALE))
        if not points or points[-1] != pt:
            points.append(pt)
    if len(points) > 1 and points[0] == points[-1]:
        points.pop()
    if len(set(points)) < 3:
        return None
    data = bytearray()
    last_x = last_y = 0
    for x, y in points:
        encode_sint(data, x - last_x)
        encode_sint(data, y - last_y)
        last_x, last_y = x, y
    xs, ys = zip(*points)
    return [min(xs), min(ys), max(xs), max(ys), base64.b64encode(data).decode("ascii")]


def axis_tiles(low, high, origin, n):
    lo = max(0, math.floor((low - PAD - origin) / TILE))
    hi = min(n - 1, math.floor((high + PAD - origin) / TILE))
    return range(lo, hi + 1)


def build(archive, target):
    with archive.open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    if digest != ARCHIVE_SHA256:
        raise ValueError(f"Unexpected archive SHA-256 {digest}")
    target.mkdir(parents=True, exist_ok=True)
    by_tile = collections.defaultdict(lambda: collections.defaultdict(list))
    zone_ids = set()
    with zipfile.ZipFile(archive) as zipped, zipped.open("combined.json") as entry:
        for record in features(io.TextIOWrapper(entry, encoding="utf-8")):
            zone_id = record["properties"]["tzid"]
            zone_ids.add(zone_id)
            for original in polygons(shape(record["geometry"])):
                source = original if original.is_valid else make_valid(original)
                for simple in polygons(source.simplify(SIMPLIFY, preserve_topology=True)):
                    min_x, min_y, max_x, max_y = simple.bounds
                    for y in axis_tiles(min_y, max_y, -90, 6):
                        for x in axis_tiles(min_x, max_x, -180, 12):
                            x0, y0 = x * TILE - 180, y * TILE - 90
                            if x0 + PAD < min_x and max_x < x0 + TILE - PAD and y0 + PAD < min_y and max_y < y0 + TILE - PAD:
                                clipped = simple
                            else:
                                clipped = simple.intersection(box(x0 - PAD, y0 - PAD, x0 + TILE + PAD, y0 + TILE + PAD))
                            for polygon in polygons(clipped):
                                outer = pack_ring(polygon.exterior)
                                if outer is None:
                                    continue
                                holes = [part for ring in polygon.interiors if (part := pack_ring(ring))]
                                by_tile[(x, y)][zone_id].append([outer, *holes])
    known_tiles = []
    for (x, y), entries in sorted(by_tile.items()):
        file = f"{x}-{y}.json"
        data = [[zone_id, groups] for zone_id, groups in sorted(entries.items())]
        (target / file).write_text(json.dumps(data, ensure_ascii=True, separators=(",", ":")) + "\n", encoding="ascii")
        known_tiles.append(f"{x}-{y}")
    manifest = {
        "dataset": "Timezone Boundary Builder",
        "copyright": "Timezone Boundary Builder / © OpenStreetMap contributors",
        "license": "https://opendatacommons.org/licenses/odbl/1-0/",
        "source": f"https://github.com/evansiroky/timezone-boundary-builder/releases/tag/{VERSION}",
        "version": VERSION,
        "archiveSha256": ARCHIVE_SHA256,
        "scale": SCALE,
        "tileDegrees": TILE,
        "tiles": known_tiles,
        "zones": len(zone_ids),
    }
    (target / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")) + "\n", encoding="ascii")
    print(f"{len(known_tiles)} tiles; {len(zone_ids)} zones; {sum(p.stat().st_size for p in target.glob('*.json')):,} bytes")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=pathlib.Path, help=f"Timezone Boundary Builder {VERSION} timezones.geojson.zip")
    parser.add_argument("--out", type=pathlib.Path, default=pathlib.Path("assets/tz-polygons-2026d"))
    args = parser.parse_args()
    build(args.archive, args.out)


if __name__ == "__main__":
    main()
