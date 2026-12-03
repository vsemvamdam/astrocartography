# Coordinate-to-IANA boundary data

The coordinate resolver uses current **comprehensive**, land-only polygons
from [Timezone Boundary Builder 2026d](https://github.com/evansiroky/timezone-boundary-builder/releases/tag/2026d)
(MIT generator upstream, generated data ODbL 1.0, © OpenStreetMap contributors).
We deliberately do not use the “since 1970”/“since now” files: they merge
regional IDs that can have different earlier timekeeping. The release includes
419 geographic IANA IDs. Historical offsets are calculated **separately** from
AstroSky's versioned transition rules for the resolved ID. The polygon file is
not a historical border atlas; changes of national boundary, old municipality
practice, date-line conventions, or 19th-century local mean time can require
a documented manual offset. An IANA identifier is not proof of an offset at a
precise historical rural coordinate.

## Build and test

Tested with Python 3.12 and Shapely 2.1.2 (GEOS 3.13.1), a build-only
BSD-licensed dependency. No polygon-processing dependency ships in the browser.

```sh
python -m pip install 'shapely==2.1.2'
curl -fL 'https://github.com/evansiroky/timezone-boundary-builder/releases/download/2026d/timezones.geojson.zip' -o timezones.geojson.zip
python tools/build_tz_polygons.py timezones.geojson.zip --out assets/tz-polygons-2026d
node --test tools/test-tz-polygons.js
python tools/check_tz_polygon_fidelity.py timezones.geojson.zip
```

The build refuses an archive other than SHA-256
`f72a40a0d00ef4464ad5f6dee85e0bf727e3fbe5ade360d8830f5a1db7d5f44b`.
Keep the source ZIP out of Git; the generated database is committed.
For reproducibility use the stated Shapely/GEOS toolchain. The fidelity
check compares the browser lookup to the original geometry as read by GEOS,
not to real historical boundaries: 419/419 representative points and
2,500/2,500 seeded worldwide coordinates agreed for the committed database.

## Encoding, behavior and limits

- Each 30° tile has 0.001° overlap past its nominal edge to avoid ambiguous
  geometry created by clipping. The resolver fetches only the manifest and
  the queried tile(s); it shares concurrent requests and caches up to eight
  recent tile loads. Failures are not cached indefinitely. No visitor
  coordinates are sent to any external service; paths refer to coarse static
  tiles served by AstroSky. No asset fetch occurs before a lookup.
- Source geometry is topology-preserving simplified at 0.00008°,
  quantized to 0.00001°, and delta encoded. The precision of a source
  boundary is not guaranteed by this encoding. The resolver abstains within
  0.00012° of a ring boundary (distance in coordinate degrees, not metres),
  on overlaps, at degenerate poles, and where there is no coverage. It
  tests holes and antimeridian sides. A coordinate just inside a coast may
  require the manual choice. No nearest-city fallback.
- Each tile is JSON `[[tzid, polygons], ...]`. A polygon is
  `[outerRing, ...holes]`; each ring is `[minX,minY,maxX,maxY,base64]`.
  Coordinates are longitude/latitude signed integers at scale 100,000 per
  degree. Base64 contains unsigned 7-bit varints of zigzag signed deltas
  from previous x,y (first previous is 0,0), without a repeated final vertex.
- In the browser `await TzPolygons.lookup(lat, lon)` returns a unique zone
  string or `null` for invalid, uncovered or ambiguous input. Asset failures
  reject and must also produce an unresolved state instead of assumed UTC.
- Typical asset payload varies widely. All 70 tiles total about 14.7 MB of
  JSON, about 10.3 MB if gzip compressed individually. Iberia needs ~195 KB
  raw (~137 KB gzip); the largest tile is ~1.58 MB raw (~1.12 MB gzip). These
  are stored/source estimates, not measured browser transfer or latency.

## Distribution and commercialization

Commercial use of the geographic database is possible under ODbL 1.0;
its attribution, database availability, and share-alike terms still apply.
The simplified polygon database stays downloadable under ODbL separately
from application code and IANA transition data. Keep the
[database notice](../assets/tz-polygons-2026d/LICENSE.md) and the license URI
in the distributed manifest, and keep linked attribution visible wherever
coordinate-derived timezone results are shown. Do not mix proprietary
records into the derivative database or hide the data behind a paywall
without separately offering the unrestricted ODbL copy. This documents the
technical licensing choice; keep any future commercial bundle review
separate. No Swiss Ephemeris dependency is introduced by this resolver.
