# Timezone polygon database attribution

This directory contains a derivative of **Timezone Boundary Builder 2026d**,
comprehensive GeoJSON without ocean time zones, based on OpenStreetMap data.
Timezone Boundary Builder / © OpenStreetMap contributors.

The database in this directory is distributed under the
[Open Data Commons Open Database License (ODbL) v1.0](https://opendatacommons.org/licenses/odbl/1-0/).
[Original database and pinned release](https://github.com/evansiroky/timezone-boundary-builder/releases/tag/2026d) ·
[OpenStreetMap copyright and contributors](https://www.openstreetmap.org/copyright).

We simplified, clipped, and quantized the source polygons, then encoded tiled
rings for browser lookups. The [build procedure](../../tools/TZ-POLYGONS.md) and
[decoder](../../js/tz-polygons.js) describe the changes. The database is in this
directory as freely retrievable machine-readable JSON tiles. These polygon
files are kept separate from independent IANA transition data and application
code; this database notice does not license that other material.
