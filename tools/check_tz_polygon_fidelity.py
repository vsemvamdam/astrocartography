#!/usr/bin/env python3
"""Compare packed browser lookup with the checksummed upstream polygon source."""
import argparse
import hashlib
import io
import json
import pathlib
import random
import subprocess
import zipfile

from shapely import Point, STRtree, make_valid
from shapely.geometry import shape

from build_tz_polygons import ARCHIVE_SHA256, features


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=pathlib.Path)
    args = parser.parse_args()
    with args.archive.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != ARCHIVE_SHA256:
            raise ValueError("unexpected upstream archive hash")
    zones, geom = [], []
    with zipfile.ZipFile(args.archive) as zipped, zipped.open("combined.json") as entry:
        for record in features(io.TextIOWrapper(entry, encoding="utf-8")):
            zones.append(record["properties"]["tzid"])
            original = shape(record["geometry"])
            geom.append(original if original.is_valid else make_valid(original))
    tree = STRtree(geom)
    randomizer = random.Random(13765)
    samples = [("representative", geometry.representative_point()) for geometry in geom]
    samples.extend(("random", Point(randomizer.uniform(-180, 180), randomizer.uniform(-89.5, 89.5))) for _ in range(2500))
    expected = []
    for group, point in samples:
        if not point.is_empty:
            candidates = sorted({zones[i] for i in tree.query(point, predicate="within")})
            expected.append([group, point.y, point.x, candidates])
    script = r"""
    const fs = require('node:fs/promises');
    global.fetch = async u => ({ok:true, json:async()=>JSON.parse(await fs.readFile(u))});
    require('./js/tz-polygons');
    async function main() {
      const chunks = [];
      for await (const chunk of process.stdin) chunks.push(chunk);
      const cases = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const stats = {};
      let mismatches = 0;
      for (const [group, lat, lon, names] of cases) {
        const observed = await TzPolygons.lookup(lat, lon);
        const row = stats[group] ??= {match:0, edgeAbstention:0, wrong:0};
        if (observed === (names.length === 1 ? names[0] : null)) row.match++;
        else if (observed === null) row.edgeAbstention++;
        else { row.wrong++; mismatches++; console.error({group,lat,lon,names,observed}); }
      }
      console.log(JSON.stringify(stats, null, 2));
      if (mismatches) process.exitCode = 1;
    }
    main().catch(e=>{console.error(e);process.exitCode=1;});
    """
    repo = pathlib.Path(__file__).resolve().parents[1]
    subprocess.run(["node", "-e", script], input=json.dumps(expected), encoding="utf-8", cwd=repo, check=True)


if __name__ == "__main__":
    main()
