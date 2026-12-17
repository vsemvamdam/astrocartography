"""Apply the reviewed corrections to Natural Earth's rounded city records.

See CITY-ZONES.md. Fail on missing identities or changed source data so that
a new upstream city list cannot silently reassign a different town.
"""
import csv
from pathlib import Path


def apply_city_zones(data):
    with Path(__file__).with_name("city-zones.csv").open(encoding="utf-8", newline="") as f:
        fixes = list(csv.DictReader(f))

    def hundredths(number):
        return str(round(float(number) * 100))

    def index(values, value):
        if value not in values:
            values.append(value)
        return str(values.index(value))

    countries, zones = data["countries"], data["tzs"]
    patches = {(p["name"], p["country"], hundredths(p["lat"]), hundredths(p["lon"])): p
               for p in fixes}
    if len(patches) != len(fixes):
        raise ValueError("Duplicate city correction")
    rows = data["cities"].splitlines()
    migrations, exceptions = [], []
    for i, row in enumerate(rows):
        fields = row.split("|")
        name, _, country, lat, lon, tz = fields[:6]
        key = (name, countries[int(country)], lat, lon)
        patch = patches.pop(key, None)
        if not patch:
            continue
        if zones[int(tz)] not in (patch["old_zone"], patch["zone"]):
            raise ValueError(f"Review changed source zone for {key}")
        fields[2] = index(countries, patch["new_country"] or key[1])
        fields[3] = hundredths(patch["new_lat"]) if patch["new_lat"] else lat
        fields[4] = hundredths(patch["new_lon"]) if patch["new_lon"] else lon
        fields[5] = index(zones, patch["zone"])
        rows[i] = "|".join(fields)
        if row != rows[i]:
            migrations.append([i, int(country), int(lat), int(lon), int(index(zones, patch["old_zone"]))])
        if patch["polygon_exception"]:
            exceptions.append([int(fields[3]), int(fields[4]), patch["polygon_exception"], patch["zone"]])
    if patches:
        raise ValueError(f"Review missing source cities: {list(patches)}")
    data.update(cities="\n".join(rows), cityMigrations=migrations, cityZoneExceptions=exceptions)
