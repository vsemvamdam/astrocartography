/* Astrocartography core: ephemeris → angular lines, time zones, distances.
   Depends on global Astronomy (astronomy-engine 2.1.19). */
(function (root) {
  'use strict';
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const LAT_LIMIT = 85;      // lines are drawn between ±85° (projection bounds)
  const EARTH_KM = 6371.0;

  const BODIES = [
    { id: 'Sun',     ru: 'Солнце',   glyph: '☉', color: '#F6C445', kw: 'признание, жизненная сила, самовыражение' },
    { id: 'Moon',    ru: 'Луна',     glyph: '☽', color: '#DCE3EE', kw: 'дом, эмоции, семья, комфорт' },
    { id: 'Mercury', ru: 'Меркурий', glyph: '☿', color: '#9BE07A', kw: 'общение, учёба, торговля, поездки' },
    { id: 'Venus',   ru: 'Венера',   glyph: '♀', color: '#FF8FC8', kw: 'любовь, красота, удовольствие, деньги' },
    { id: 'Mars',    ru: 'Марс',     glyph: '♂', color: '#FF5A4E', kw: 'энергия, спорт, амбиции, конфликты' },
    { id: 'Jupiter', ru: 'Юпитер',   glyph: '♃', color: '#FFA94D', kw: 'удача, рост, щедрость, обучение' },
    { id: 'Saturn',  ru: 'Сатурн',   glyph: '♄', color: '#C9B07A', kw: 'дисциплина, ответственность, испытания' },
    { id: 'Uranus',  ru: 'Уран',     glyph: '♅', color: '#4FE3E0', kw: 'перемены, свобода, неожиданности' },
    { id: 'Neptune', ru: 'Нептун',   glyph: '♆', color: '#6A9BFF', kw: 'вдохновение, духовность, иллюзии' },
    { id: 'Pluto',   ru: 'Плутон',   glyph: '♇', color: '#C07BFF', kw: 'трансформация, власть, глубина' },
    { id: 'Node',    ru: 'Сев. узел', glyph: '☊', color: '#A7B4C8', kw: 'путь развития, судьбоносные встречи', optional: true },
    { id: 'Chiron',  ru: 'Хирон',    glyph: '⚷', color: '#8FD6B4', kw: 'исцеление, уязвимость, наставничество', optional: true },
    { id: 'Ceres',   ru: 'Церера',   glyph: '⚳', color: '#B6D97A', kw: 'забота, питание, материнство, утрата и возвращение', optional: true, asteroid: true },
    { id: 'Pallas',  ru: 'Паллада',  glyph: '⚴', color: '#7FB2E5', kw: 'мудрость, стратегия, творческий ум, справедливость', optional: true, asteroid: true },
    { id: 'Juno',    ru: 'Юнона',    glyph: '⚵', color: '#E58FB3', kw: 'брак, партнёрство на равных, верность, ревность', optional: true, asteroid: true },
    { id: 'Vesta',   ru: 'Веста',    glyph: '⚶', color: '#F2A65A', kw: 'служение, преданность делу, сосредоточенность, святость', optional: true, asteroid: true },
    { id: 'Eros',    ru: 'Эрос',     glyph: 'Эр', color: '#F07A8C', kw: 'страсть, влечение, искра, эротика', optional: true, asteroid: true, minorAst: true, short: true },
    { id: 'Psyche',  ru: 'Психея',   glyph: 'Пс', color: '#C9A3F0', kw: 'родство душ, психологическая близость, уязвимость', optional: true, asteroid: true, minorAst: true, short: true },
    { id: 'Amor',    ru: 'Амор',     glyph: 'Ам', color: '#F5B8C8', kw: 'безусловная, платоническая любовь, нежность без подтекста', optional: true, asteroid: true, minorAst: true, short: true },
    { id: 'Hygiea',  ru: 'Гигея',    glyph: 'Ги', color: '#8FD6C0', kw: 'здоровье, гигиена, очищение, целительство', optional: true, asteroid: true, minorAst: true, short: true },
    { id: 'Proserpina', ru: 'Прозерпина', glyph: 'Пр', color: '#B08FD0', kw: 'глубокая трансформация, регенерация, переход на новый уровень', optional: true, asteroid: true, minorAst: true, short: true },
  ];

  const ANGLES = {
    MC:  { ru: 'MC',  name: 'Середина неба',   kw: 'карьера, репутация, статус' },
    IC:  { ru: 'IC',  name: 'Глубина неба',    kw: 'дом, корни, частная жизнь' },
    ASC: { ru: 'ASC', name: 'Асцендент',       kw: 'личность, внешность, самочувствие' },
    DSC: { ru: 'DSC', name: 'Десцендент',      kw: 'партнёрство, отношения, союзы' },
  };

  const SIGNS = [
    ['♈', 'Овен'], ['♉', 'Телец'], ['♊', 'Близнецы'], ['♋', 'Рак'], ['♌', 'Лев'], ['♍', 'Дева'],
    ['♎', 'Весы'], ['♏', 'Скорпион'], ['♐', 'Стрелец'], ['♑', 'Козерог'], ['♒', 'Водолей'], ['♓', 'Рыбы'],
  ];

  const norm360 = (x) => ((x % 360) + 360) % 360;
  const norm180 = (x) => { const y = norm360(x); return y > 180 ? y - 360 : y; };

  /* ---------- civil time: pinned IANA transitions, including historical seconds ---------- */
  // The browser loads tz-history.js ahead of the engine. Let CommonJS CLI tools load it as well;
  // never use the browser/Node ICU version for civil-time interpretation.
  if (!root.TZ_HISTORY && typeof module === 'object' && module.exports && typeof require === 'function') {
    require('./tz-history.js');
  }
  const TZH = () => root.TZ_HISTORY;
  const MAX_OFFSET_SECONDS = 86400;
  const decodedSegments = new Map(), decodedZones = new Map();
  function decodeSegment(tzdata, index, start) {
    if (decodedSegments.has(index)) {
      const byEpoch = decodedSegments.get(index);
      if (byEpoch.has(start)) return byEpoch.get(start);
    } else decodedSegments.set(index, new Map());
    const bin = atob(tzdata.segments[index]), result = [];
    let pos = 0, at = start;
    const uint = () => {
      let value = 0, factor = 1, n;
      do {
        n = bin.charCodeAt(pos++);
        value += (n % 128) * factor;
        factor *= 128;
      } while (n >= 128 && pos < bin.length);
      return value;
    };
    while (pos < bin.length) {
      at += uint();
      const raw = uint(), signAndMagnitude = Math.floor(raw / 2);
      result.push([at, signAndMagnitude % 2 ? -(signAndMagnitude + 1) / 2 : signAndMagnitude / 2, raw % 2]);
    }
    decodedSegments.get(index).set(start, result);
    return result;
  }
  function timePeriods(zone) {
    if (decodedZones.has(zone)) return decodedZones.get(zone);
    const H = TZH();
    if (!H || !H.zones || typeof zone !== 'string' || !Object.prototype.hasOwnProperty.call(H.zones, zone)) return null;
    const [head, tail] = H.zones[zone];
    const periods = decodeSegment(H, head, H.from).concat(decodeSegment(H, tail, H.split));
    decodedZones.set(zone, periods);
    return periods;
  }
  function activePeriod(periods, sec) {
    let a = 0, b = periods.length - 1;
    while (a < b) {
      const m = (a + b + 1) >> 1;
      if (periods[m][0] <= sec) a = m;
      else b = m - 1;
    }
    return a;
  }
  function timeZoneVersion() { return TZH()?.v || null; }
  function isTimeZone(zone) {
    const H = TZH();
    return !!(H?.zones && typeof zone === 'string' && Object.prototype.hasOwnProperty.call(H.zones, zone));
  }
  /** Offset at an exact UTC instant, east positive, including historical seconds. */
  function tzOffsetSeconds(zone, utcMs) {
    const H = TZH(), periods = timePeriods(zone), sec = Math.floor(utcMs / 1000);
    if (!periods) throw new RangeError('Unresolved IANA time zone: ' + zone);
    if (!Number.isFinite(sec) || sec < H.from || sec >= H.until) throw new RangeError('UTC instant outside pinned tzdata');
    return periods[activePeriod(periods, sec)][1];
  }
  function tzOffsetMin(zone, utcMs) { return tzOffsetSeconds(zone, utcMs) / 60; }

  /** Resolve one wall-clock value. A gap has NO matching UTC instant and an overlap has all matches.
      Offset overrides are exact integer seconds (east positive); optional longitude preserves coordinate
      local mean time for specifically marked pre-standard periods, rather than altering standard offsets.
      Gap options deliberately shift the wall time and never appear as candidates. */
  function resolveLocalTime(input, options = {}) {
    const { year, month, day, hour, minute, second = 0, zone, offsetSeconds, longitude } = input || {};
    const minYear = options.internalBuffer ? 1799 : 1800, maxYear = options.internalBuffer ? 2101 : 2100;
    const result = { status: 'invalid', zone: typeof zone === 'string' && zone ? zone : null, version: timeZoneVersion(), candidates: [] };
    const fields = [year, month, day, hour, minute, second];
    if (!fields.every(Number.isInteger) || year < minYear || year > maxYear ||
        month < 1 || month > 12 || day < 1 || day > 31 || hour < 0 || hour > 23 ||
        minute < 0 || minute > 59 || second < 0 || second > 59) {
      return { ...result, reason: 'invalid_wall_time' };
    }
    const local = Date.UTC(year, month - 1, day, hour, minute, second) / 1000;
    if (new Date(local * 1000).getUTCDate() !== day) return { ...result, reason: 'invalid_wall_time' };
    const candidate = (sec, offsetSeconds, source) => ({ utc: sec * 1000, offsetSeconds, offset: offsetSeconds / 60, source });
    if (offsetSeconds != null) {
      if (!Number.isInteger(offsetSeconds) || Math.abs(offsetSeconds) > MAX_OFFSET_SECONDS) {
        return { ...result, reason: 'invalid_manual_offset' };
      }
      return { ...result, status: 'ok', candidates: [candidate(local - offsetSeconds, offsetSeconds || 0, 'manual')] };
    }
    if (!TZH()?.zones) return { ...result, status: 'unresolved', reason: 'tzdata_unavailable' };
    const periods = timePeriods(zone);
    if (!periods) return { ...result, status: 'unresolved', reason: 'unknown_zone' };
    const H = TZH();
    // Exact UTC matches must lie within one maximum offset of the wall-clock timestamp.
    const minUtc = local - MAX_OFFSET_SECONDS, maxUtc = local + MAX_OFFSET_SECONDS;
    if (minUtc < H.from || maxUtc >= H.until) return { ...result, status: 'unresolved', reason: 'tzdata_out_of_range' };

    const localMean = Number.isFinite(longitude) ? Math.round((longitude === 180 ? 180 : norm180(longitude)) * 240) : null;
    const offsetOf = (p) => p[2] && localMean != null ? localMean : p[1];
    const sourceOf = (p) => p[2] && localMean != null ? 'lmt' : 'tz';
    const cand = [];
    let gap = null;
    const first = activePeriod(periods, minUtc), last = activePeriod(periods, maxUtc);
    for (let i = first; i <= last; i++) {
      const p = periods[i], end = periods[i + 1]?.[0] ?? H.until;
      const offset = offsetOf(p), utc = local - offset;
      if (p[0] <= utc && utc < end) cand.push(candidate(utc, offset, sourceOf(p)));
      if (i <= first) continue;
      const prev = periods[i - 1], before = offsetOf(prev), after = offset, at = p[0];
      if (after > before && local >= at + before && local < at + after) {
        const earlierUtc = local - after, laterUtc = local - before;
        const earlierP = periods[activePeriod(periods, earlierUtc)], laterP = periods[activePeriod(periods, laterUtc)];
        gap = { seconds: after - before, before, after,
          earlier: { ...candidate(earlierUtc, offsetOf(earlierP), sourceOf(earlierP)), shiftSeconds: offsetOf(earlierP) - after },
          later: { ...candidate(laterUtc, offsetOf(laterP), sourceOf(laterP)), shiftSeconds: offsetOf(laterP) - before } };
      }
    }
    if (cand.length) return { ...result, status: cand.length === 1 ? 'ok' : 'ambiguous', candidates: cand.sort((a, b) => a.utc - b.utc) };
    if (gap) return { ...result, status: 'gap', gap };
    return { ...result, status: 'unresolved', reason: 'no_matching_period' };
  }

  /** Legacy compatible conversion for secondary date-boundary features (not the birth form).
      Select first in an overlap, shift forward in a gap. Unknown zones NEVER fall back to UTC.
      Existing minute-offset callers remain supported; seconds is optional. */
  function localToUtc(y, mo, d, hh, mi, zone, offsetOverrideMin, longitude, second = 0) {
    const offsetSeconds = offsetOverrideMin == null ? null : offsetOverrideMin * 60;
    const r = resolveLocalTime({ year: y, month: mo, day: d, hour: hh, minute: mi, second, zone,
      offsetSeconds: offsetSeconds == null ? null : (Math.abs(offsetSeconds - Math.round(offsetSeconds)) < 1e-8 ? Math.round(offsetSeconds) : NaN),
      longitude }, { internalBuffer: true });
    if (r.status === 'gap') return { ...r.gap.later, offsetSeconds: r.gap.before, offset: r.gap.before / 60, gap: true };
    if (r.candidates.length) return { ...r.candidates[0], ...(r.candidates[0].source === 'manual' ? {} : { ambiguous: r.status === 'ambiguous' }) };
    throw new RangeError('Cannot resolve local time: ' + (r.reason || r.status) + ' (' + zone + ')');
  }

  /* ---------------------------- ephemeris ---------------------------- */
  // TT − UT1 in seconds. USNO monthly observations through 2026-10-01,
  // then quarterly predictions through 2033 Q4. Pairs are MJD and seconds.
  // https://maia.usno.navy.mil/ser7/{deltat.data,deltat.preds}
  // Use one time scale for chart bodies, lunar returns and event searches.
  const DELTA_T = [
    41714, 43.4724, 41742, 43.5648, 41773, 43.6737, 41803, 43.7782, 41834, 43.8763, 41864, 43.9562,
    41895, 44.0315, 41926, 44.1132, 41956, 44.1982, 41987, 44.2952, 42017, 44.3936, 42048, 44.4841,
    42079, 44.5646, 42107, 44.6425, 42138, 44.7386, 42168, 44.837, 42199, 44.9302, 42229, 44.9986,
    42260, 45.0584, 42291, 45.1284, 42321, 45.2064, 42352, 45.298, 42382, 45.3897, 42413, 45.4761,
    42444, 45.5632, 42472, 45.645, 42503, 45.7375, 42533, 45.8284, 42564, 45.9133, 42594, 45.982,
    42625, 46.0407, 42656, 46.1067, 42686, 46.1825, 42717, 46.2789, 42747, 46.3713, 42778, 46.4567,
    42809, 46.5445, 42838, 46.6311, 42869, 46.7302, 42899, 46.8284, 42930, 46.9247, 42960, 46.997,
    42991, 47.0709, 43022, 47.1451, 43052, 47.2362, 43083, 47.3413, 43113, 47.4319, 43144, 47.5214,
    43175, 47.6049, 43203, 47.6837, 43234, 47.7781, 43264, 47.8771, 43295, 47.9687, 43325, 48.0348,
    43356, 48.0942, 43387, 48.1608, 43417, 48.246, 43448, 48.3439, 43478, 48.4355, 43509, 48.5344,
    43540, 48.6325, 43568, 48.7294, 43599, 48.8365, 43629, 48.9353, 43660, 49.0319, 43690, 49.1013,
    43721, 49.1591, 43752, 49.2286, 43782, 49.307, 43813, 49.4018, 43843, 49.4945, 43874, 49.5861,
    43905, 49.6805, 43933, 49.7602, 43964, 49.8556, 43994, 49.9489, 44025, 50.0347, 44055, 50.1019,
    44086, 50.1622, 44117, 50.226, 44147, 50.2968, 44178, 50.3831, 44208, 50.4599, 44239, 50.5387,
    44270, 50.616, 44299, 50.6866, 44330, 50.7658, 44360, 50.8454, 44391, 50.9187, 44421, 50.9761,
    44452, 51.0278, 44483, 51.0843, 44513, 51.1538, 44544, 51.2319, 44574, 51.3063, 44605, 51.3808,
    44636, 51.4526, 44664, 51.516, 44695, 51.5985, 44725, 51.6809, 44756, 51.7573, 44786, 51.8133,
    44817, 51.8532, 44848, 51.9014, 44878, 51.9603, 44909, 52.0328, 44939, 52.0985, 44970, 52.1668,
    45001, 52.2316, 45029, 52.2938, 45060, 52.368, 45090, 52.4465, 45121, 52.518, 45151, 52.5751,
    45182, 52.6178, 45213, 52.6668, 45243, 52.734, 45274, 52.8056, 45304, 52.8792, 45335, 52.9565,
    45366, 53.0445, 45394, 53.1268, 45425, 53.2197, 45455, 53.3024, 45486, 53.3747, 45516, 53.4335,
    45547, 53.4778, 45578, 53.53, 45608, 53.5845, 45639, 53.6523, 45669, 53.7256, 45700, 53.7882,
    45731, 53.8367, 45760, 53.883, 45791, 53.9443, 45821, 54.0042, 45852, 54.0536, 45882, 54.0856,
    45913, 54.1084, 45944, 54.1463, 45974, 54.1914, 46005, 54.2452, 46035, 54.2958, 46066, 54.3427,
    46097, 54.3911, 46125, 54.432, 46156, 54.4898, 46186, 54.5456, 46217, 54.5977, 46247, 54.6355,
    46278, 54.6532, 46309, 54.6776, 46339, 54.7174, 46370, 54.7741, 46400, 54.8253, 46431, 54.8713,
    46462, 54.9161, 46490, 54.9581, 46521, 54.9997, 46551, 55.0476, 46582, 55.0912, 46612, 55.1132,
    46643, 55.1328, 46674, 55.1532, 46704, 55.1898, 46735, 55.2416, 46765, 55.2838, 46796, 55.3222,
    46827, 55.3613, 46855, 55.4063, 46886, 55.4629, 46916, 55.5111, 46947, 55.5524, 46977, 55.5812,
    47008, 55.6004, 47039, 55.6262, 47069, 55.6656, 47100, 55.7168, 47130, 55.7698, 47161, 55.8197,
    47192, 55.8615, 47221, 55.913, 47252, 55.9663, 47282, 56.022, 47313, 56.07, 47343, 56.0939,
    47374, 56.1105, 47405, 56.1314, 47435, 56.1611, 47466, 56.2068, 47496, 56.2583, 47527, 56.3,
    47558, 56.3399, 47586, 56.379, 47617, 56.4283, 47647, 56.4804, 47678, 56.5352, 47708, 56.5697,
    47739, 56.5983, 47770, 56.6328, 47800, 56.6739, 47831, 56.7332, 47861, 56.7972, 47892, 56.8553,
    47923, 56.9111, 47951, 56.9755, 47982, 57.0471, 48012, 57.1136, 48043, 57.1738, 48073, 57.2226,
    48104, 57.2597, 48135, 57.3073, 48165, 57.3643, 48196, 57.4334, 48226, 57.5016, 48257, 57.5653,
    48288, 57.6333, 48316, 57.6973, 48347, 57.7711, 48377, 57.8407, 48408, 57.9058, 48438, 57.9576,
    48469, 57.9975, 48500, 58.0426, 48530, 58.1043, 48561, 58.1679, 48591, 58.2389, 48622, 58.3092,
    48653, 58.3833, 48682, 58.4537, 48713, 58.5401, 48743, 58.6228, 48774, 58.6917, 48804, 58.741,
    48835, 58.7836, 48866, 58.8406, 48896, 58.8986, 48927, 58.9714, 48957, 59.0438, 48988, 59.1218,
    49019, 59.2003, 49047, 59.2747, 49078, 59.3574, 49108, 59.4434, 49139, 59.5242, 49169, 59.585,
    49200, 59.6343, 49231, 59.6928, 49261, 59.7588, 49292, 59.8386, 49322, 59.9111, 49353, 59.9845,
    49384, 60.0564, 49412, 60.1231, 49443, 60.2042, 49473, 60.2804, 49504, 60.353, 49534, 60.4012,
    49565, 60.444, 49596, 60.49, 49626, 60.5578, 49657, 60.6324, 49687, 60.7059, 49718, 60.7853,
    49749, 60.8664, 49777, 60.9387, 49808, 61.0277, 49838, 61.1103, 49869, 61.187, 49899, 61.2454,
    49930, 61.2881, 49961, 61.3378, 49991, 61.4036, 50022, 61.476, 50052, 61.5525, 50083, 61.6287,
    50114, 61.6846, 50143, 61.7433, 50174, 61.8132, 50204, 61.8823, 50235, 61.9497, 50265, 61.9969,
    50296, 62.0343, 50327, 62.0714, 50357, 62.1202, 50388, 62.181, 50418, 62.2382, 50449, 62.295,
    50480, 62.3506, 50508, 62.3995, 50539, 62.4754, 50569, 62.5463, 50600, 62.6136, 50630, 62.6571,
    50661, 62.6942, 50692, 62.7383, 50722, 62.7926, 50753, 62.8567, 50783, 62.9146, 50814, 62.9659,
    50845, 63.0217, 50873, 63.0807, 50904, 63.1462, 50934, 63.2053, 50965, 63.2599, 50995, 63.2844,
    51026, 63.2961, 51057, 63.3126, 51087, 63.3422, 51118, 63.3871, 51148, 63.4339, 51179, 63.4673,
    51210, 63.4979, 51238, 63.5319, 51269, 63.5679, 51299, 63.6104, 51330, 63.6444, 51360, 63.6642,
    51391, 63.6739, 51422, 63.6926, 51452, 63.7147, 51483, 63.7518, 51513, 63.7927, 51544, 63.8285,
    51575, 63.8557, 51604, 63.8804, 51635, 63.9075, 51665, 63.9393, 51696, 63.9691, 51726, 63.9799,
    51757, 63.9833, 51788, 63.9938, 51818, 64.0093, 51849, 64.04, 51879, 64.067, 51910, 64.0908,
    51941, 64.1068, 51969, 64.1282, 52000, 64.1584, 52030, 64.1833, 52061, 64.2094, 52091, 64.2117,
    52122, 64.2073, 52153, 64.2116, 52183, 64.2223, 52214, 64.25, 52244, 64.2761, 52275, 64.2998,
    52306, 64.3192, 52334, 64.345, 52365, 64.3735, 52395, 64.3943, 52426, 64.4151, 52456, 64.4132,
    52487, 64.4118, 52518, 64.4097, 52548, 64.4168, 52579, 64.4329, 52609, 64.4511, 52640, 64.4734,
    52671, 64.4893, 52699, 64.5053, 52730, 64.5269, 52760, 64.5471, 52791, 64.5597, 52821, 64.5512,
    52852, 64.5371, 52883, 64.5359, 52913, 64.5415, 52944, 64.5544, 52974, 64.5654, 53005, 64.5736,
    53036, 64.5891, 53065, 64.6015, 53096, 64.6176, 53126, 64.6374, 53157, 64.6549, 53187, 64.653,
    53218, 64.6379, 53249, 64.6372, 53279, 64.64, 53310, 64.6543, 53340, 64.6723, 53371, 64.6876,
    53402, 64.7052, 53430, 64.7313, 53461, 64.7575, 53491, 64.7811, 53522, 64.8001, 53552, 64.7995,
    53583, 64.7876, 53614, 64.7831, 53644, 64.7921, 53675, 64.8096, 53705, 64.8311, 53736, 64.8452,
    53767, 64.8597, 53795, 64.885, 53826, 64.9175, 53856, 64.948, 53887, 64.9794, 53917, 64.9895,
    53948, 65.0028, 53979, 65.0138, 54009, 65.0371, 54040, 65.0773, 54070, 65.1122, 54101, 65.1464,
    54132, 65.1833, 54160, 65.2145, 54191, 65.2494, 54221, 65.2921, 54252, 65.3279, 54282, 65.3413,
    54313, 65.3452, 54344, 65.3496, 54374, 65.3711, 54405, 65.3972, 54435, 65.4296, 54466, 65.4573,
    54497, 65.4868, 54526, 65.5152, 54557, 65.545, 54587, 65.5781, 54618, 65.6127, 54648, 65.6288,
    54679, 65.637, 54710, 65.6493, 54740, 65.676, 54771, 65.7097, 54801, 65.7461, 54832, 65.7768,
    54863, 65.8025, 54891, 65.8237, 54922, 65.8595, 54952, 65.8973, 54983, 65.9323, 55013, 65.9509,
    55044, 65.9534, 55075, 65.9628, 55105, 65.9839, 55136, 66.0147, 55166, 66.042, 55197, 66.0699,
    55228, 66.0961, 55256, 66.131, 55287, 66.1683, 55317, 66.2072, 55348, 66.2356, 55378, 66.2409,
    55409, 66.2335, 55440, 66.2349, 55470, 66.2441, 55501, 66.2751, 55531, 66.3054, 55562, 66.3246,
    55593, 66.3406, 55621, 66.3624, 55652, 66.3957, 55682, 66.4289, 55713, 66.4619, 55743, 66.4749,
    55774, 66.4751, 55805, 66.4829, 55835, 66.5056, 55866, 66.5383, 55896, 66.5706, 55927, 66.603,
    55958, 66.634, 55987, 66.6569, 56018, 66.6925, 56048, 66.7289, 56079, 66.7579, 56109, 66.7708,
    56140, 66.774, 56171, 66.7846, 56201, 66.8103, 56232, 66.84, 56262, 66.8779, 56293, 66.9069,
    56324, 66.9443, 56352, 66.9763, 56383, 67.0258, 56413, 67.0716, 56444, 67.11, 56474, 67.1266,
    56505, 67.1331, 56536, 67.1458, 56566, 67.1717, 56597, 67.2091, 56627, 67.246, 56658, 67.281,
    56689, 67.3136, 56717, 67.3457, 56748, 67.389, 56778, 67.4318, 56809, 67.4666, 56839, 67.4858,
    56870, 67.4989, 56901, 67.5111, 56931, 67.5353, 56962, 67.5711, 56992, 67.607, 57023, 67.6439,
    57054, 67.6765, 57082, 67.7117, 57113, 67.7591, 57143, 67.8012, 57174, 67.8402, 57204, 67.8606,
    57235, 67.8822, 57266, 67.912, 57296, 67.9546, 57327, 68.0055, 57357, 68.0514, 57388, 68.1024,
    57419, 68.1577, 57448, 68.2044, 57479, 68.2665, 57509, 68.3188, 57540, 68.3704, 57570, 68.3964,
    57601, 68.4094, 57632, 68.4305, 57662, 68.463, 57693, 68.5078, 57723, 68.5537, 57754, 68.5927,
    57785, 68.6298, 57813, 68.6671, 57844, 68.7135, 57874, 68.7623, 57905, 68.8033, 57935, 68.8245,
    57966, 68.8373, 57997, 68.8477, 58027, 68.8689, 58058, 68.9006, 58088, 68.9355, 58119, 68.9676,
    58150, 68.9875, 58178, 69.0176, 58209, 69.0499, 58239, 69.0823, 58270, 69.107, 58300, 69.1134,
    58331, 69.1142, 58362, 69.1207, 58392, 69.1356, 58423, 69.1646, 58453, 69.1964, 58484, 69.2202,
    58515, 69.2452, 58543, 69.2733, 58574, 69.3032, 58604, 69.3326, 58635, 69.3541, 58665, 69.3582,
    58696, 69.3442, 58727, 69.3376, 58757, 69.3377, 58788, 69.3432, 58818, 69.354, 58849, 69.3612,
    58880, 69.3752, 58909, 69.389, 58940, 69.4092, 58970, 69.4265, 59001, 69.4386, 59031, 69.4241,
    59062, 69.3921, 59093, 69.3693, 59123, 69.3575, 59154, 69.3593, 59184, 69.363, 59215, 69.3594,
    59246, 69.351, 59274, 69.3538, 59305, 69.3582, 59335, 69.3673, 59366, 69.3679, 59396, 69.3514,
    59427, 69.3273, 59458, 69.3033, 59488, 69.2892, 59519, 69.2881, 59549, 69.2908, 59580, 69.2945,
    59611, 69.2914, 59639, 69.2861, 59670, 69.2835, 59700, 69.2816, 59731, 69.2799, 59761, 69.2527,
    59792, 69.2213, 59823, 69.1975, 59853, 69.1891, 59884, 69.1942, 59914, 69.2036, 59945, 69.2039,
    59976, 69.1986, 60004, 69.1993, 60035, 69.2084, 60065, 69.2183, 60096, 69.23, 60126, 69.2201,
    60157, 69.1988, 60188, 69.1814, 60218, 69.1723, 60249, 69.1727, 60279, 69.1724, 60310, 69.1752,
    60341, 69.1797, 60370, 69.1874, 60401, 69.1983, 60431, 69.2018, 60462, 69.2044, 60492, 69.1879,
    60523, 69.1588, 60554, 69.1322, 60584, 69.125, 60615, 69.1304, 60645, 69.1345, 60676, 69.1377,
    60707, 69.1366, 60735, 69.1384, 60766, 69.1471, 60796, 69.1542, 60827, 69.155, 60857, 69.1406,
    60888, 69.1219, 60919, 69.0994, 60949, 69.0909, 60980, 69.0909, 61010, 69.1042, 61041, 69.1099,
    61072, 69.1133, 61100, 69.1168, 61131, 69.133, 61161, 69.1511, 61192, 69.1662, 61222, 69.1695,
    61253, 69.1713, 61284, 69.1816, 61314, 69.2065, 61406, 69.14, 61497, 69.21, 61588, 69.26,
    61680, 69.26, 61771, 69.34, 61862, 69.44, 61954, 69.51, 62045, 69.54, 62136, 69.63,
    62228, 69.75, 62319, 69.83, 62410, 69.87, 62502, 69.97, 62593, 70.08, 62684, 70.17,
    62775, 70.21, 62867, 70.32, 62958, 70.42, 63049, 70.51, 63141, 70.53, 63232, 70.62,
    63323, 70.72, 63415, 70.82, 63506, 70.86, 63597, 70.98, 63689, 71.1, 63780, 71.2,
    63871, 71.25,
  ];
  function deltaTSeconds(ut) {
    const mjd = ut + 51544.5, last = DELTA_T.length / 2 - 1;
    if (mjd < DELTA_T[0]) {
      // Join the historical model continuously over the preceding year.
      const prior = root.Astronomy.DeltaT_EspenakMeeus;
      const weight = Math.max(0, 1 + (mjd - DELTA_T[0]) / 365.25);
      return prior(ut) + weight * (DELTA_T[1] - prior(DELTA_T[0] - 51544.5));
    }
    if (mjd >= DELTA_T[2 * last]) {
      // Outside the forecast use the change in the EclipseWise (2014)
      // extrapolation, anchored to the last USNO value to avoid a step.
      // https://www.eclipsewise.com/help/deltatpoly2014.html
      const trend = (t) => t * (0.3645 + 0.0039755 * t);
      const years = (mjd - DELTA_T[2 * last]) / 365.2425;
      return DELTA_T[2 * last + 1] + trend(18.75 + years) - trend(18.75);
    }
    let lo = 0, hi = last;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (DELTA_T[2 * mid] <= mjd) lo = mid;
      else hi = mid;
    }
    const i = 2 * lo, fraction = (mjd - DELTA_T[i]) / (DELTA_T[i + 2] - DELTA_T[i]);
    return DELTA_T[i + 1] + fraction * (DELTA_T[i + 3] - DELTA_T[i + 1]);
  }
  if (root.Astronomy?.SetDeltaTFunction) root.Astronomy.SetDeltaTFunction(deltaTSeconds);

  function meanNodeLon(time) {
    const T = time.tt / 36525;
    return norm360(125.04452 - 1934.136261 * T + 0.0020708 * T * T + T * T * T / 450000);
  }

  /* True node: osculating ascending node of the Moon's geocentric orbit on the ecliptic of date. */
  function trueNodeLon(time) {
    const A = root.Astronomy, dt = 1 / 1440;
    const ecl = (t) => { const v = A.RotateVector(A.Rotation_EQJ_ECT(t), A.GeoMoon(t)); return [v.x, v.y, v.z]; };
    const p = ecl(time), a = ecl(time.AddDays(dt)), b = ecl(time.AddDays(-dt));
    const v = [(a[0] - b[0]) / (2 * dt), (a[1] - b[1]) / (2 * dt), (a[2] - b[2]) / (2 * dt)];
    const h = [p[1] * v[2] - p[2] * v[1], p[2] * v[0] - p[0] * v[2], p[0] * v[1] - p[1] * v[0]];
    return norm360(Math.atan2(h[0], -h[1]) * R2D);
  }
  // the mean node is on the mean equinox of date; nutation in longitude puts it on the true equinox, as the planets are
  const nodeLon = (time, mode) => (mode === 'mean' ? norm360(meanNodeLon(time) + root.Astronomy.e_tilt(time).dpsi / 3600) : trueNodeLon(time));

  /* (2060) Chiron from a precomputed heliocentric table (tools/build_chiron.js), 1800–2100. */
  let CH = null;
  function chironTable() {
    if (CH !== null) return CH;
    const src = root.ACG_CHIRON;
    if (!src) return (CH = false);
    const bin = atob(src.data), u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return (CH = { t0: src.t0, step: src.step, n: src.n, xyz: new Int32Array(u8.buffer) });
  }
  function chironHelio(tt) {
    const T = chironTable();
    if (!T) return null;
    const f = (tt - T.t0) / T.step, k = Math.floor(f) - 1;
    if (k < 0 || k + 3 >= T.n) return null;
    const u = f - (k + 1);                      // 4-point Lagrange on k … k+3, u ∈ [0,1) between k+1 and k+2
    const w = [-u * (u - 1) * (u - 2) / 6, (u + 1) * (u - 1) * (u - 2) / 2, -(u + 1) * u * (u - 2) / 2, (u + 1) * u * (u - 1) / 6];
    const r = [0, 0, 0];
    for (let j = 0; j < 4; j++) for (let c = 0; c < 3; c++) r[c] += w[j] * T.xyz[(k + j) * 3 + c] * 1e-8;
    return r;
  }
  /* asteroids: the same kind of table (tools/build_tables.js), 1800–2100; a body may have its own grid
     ({t0, step, n, data}) — the near-Earth Eros and Amor need a finer one */
  const AST = {};
  function asteroidHelio(id, tt) {
    const src = root.ACG_ASTEROIDS;
    if (!src || !src.data[id]) return null;
    if (!AST[id]) {
      const d = src.data[id], meta = typeof d === 'string' ? { t0: src.t0, step: src.step, n: src.n, data: d } : d;
      const bin = atob(meta.data), u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      AST[id] = { t0: meta.t0, step: meta.step, n: meta.n, xyz: new Int32Array(u8.buffer) };
    }
    const T = AST[id], f = (tt - T.t0) / T.step, k = Math.floor(f) - 1;
    if (k < 0 || k + 3 >= T.n) return null;
    const u = f - (k + 1);
    const w = [-u * (u - 1) * (u - 2) / 6, (u + 1) * (u - 1) * (u - 2) / 2, -(u + 1) * u * (u - 2) / 2, (u + 1) * u * (u - 1) / 6];
    const r = [0, 0, 0];
    for (let j = 0; j < 4; j++) for (let c = 0; c < 3; c++) r[c] += w[j] * T.xyz[(k + j) * 3 + c] * 1e-8;
    return r;
  }
  const TABLE_BODIES = { Chiron: (tt) => chironHelio(tt) };
  for (const id of ['Ceres', 'Pallas', 'Juno', 'Vesta', 'Eros', 'Psyche', 'Amor', 'Hygiea', 'Proserpina']) TABLE_BODIES[id] = (tt) => asteroidHelio(id, tt);
  // apparent geocentric vector of a table body: its place at t−τ seen from the Earth at t−τ (light time and annual aberration)
  function tableGeo(id, time) {
    const A = root.Astronomy, helio = TABLE_BODIES[id];
    let tau = 0, v = null;
    for (let i = 0; i < 3; i++) {
      const t = time.AddDays(-tau), c = helio(t.tt);
      if (!c) return null;
      const e = A.HelioVector(A.Body.Earth, t);
      v = new A.Vector(c[0] - e.x, c[1] - e.y, c[2] - e.z, time);
      tau = v.Length() * 0.0057755183;
    }
    return v;
  }
  const chironGeo = (time) => tableGeo('Chiron', time);

  // Same TT as Astronomy Engine. DE440 samples correct apparent longitude
  // only. Four-point Lagrange interpolation has no jump at a daily knot.
  if (!root.ACG_MOON && typeof module !== 'undefined' && module.exports) require('./moon-data.js');
  const moonTable = root.ACG_MOON;
  const moonBytes = moonTable && root.atob(moonTable.data);
  function moonLongitude(time) {
    const lon = root.Astronomy.EclipticGeoMoon(time).lon;
    if (!moonBytes) return lon;
    const x = time.tt - moonTable.start, i = Math.floor(x), u = x - i;
    if (i < 1 || i + 2 >= moonBytes.length) return lon;
    const a = moonBytes.charCodeAt(i - 1), b = moonBytes.charCodeAt(i);
    const c = moonBytes.charCodeAt(i + 1), d = moonBytes.charCodeAt(i + 2);
    const sample = (1 - u) * b + u * c - u * (1 - u) *
      ((2 - u) * (a - 2 * b + c) + (1 + u) * (b - 2 * c + d)) / 6;
    return norm360(lon + (sample / 14 - 13) / 3600);
  }

  function bodyPosition(id, time, rot, opts, eps) {
    const A = root.Astronomy;
    if (id === 'Moon') {
      const elon = moonLongitude(time), elat = A.EclipticGeoMoon(time).lat;
      return { elon, elat, ...eclToEq(elon, elat, eps) };
    }
    if (id === 'Node') {
      const lam = nodeLon(time, opts && opts.node) * D2R;
      const eps = A.e_tilt(time).tobl * D2R;
      const ra = norm360(Math.atan2(Math.sin(lam) * Math.cos(eps), Math.cos(lam)) * R2D);
      const dec = Math.asin(Math.sin(eps) * Math.sin(lam)) * R2D;
      return { ra, dec, elon: lam * R2D, elat: 0 };
    }
    const vec = TABLE_BODIES[id] ? tableGeo(id, time) : A.GeoVector(A.Body[id], time, true);
    if (!vec) return null;
    const eq = A.EquatorFromVector(A.RotateVector(rot, vec));
    const ecl = A.Ecliptic(vec);
    return { ra: eq.ra * 15, dec: eq.dec, elon: ecl.elon, elat: ecl.elat };
  }

  function eclAt(id, time, opts) {
    const A = root.Astronomy;
    if (id === 'Node') return { elon: nodeLon(time, opts && opts.node), elat: 0 };
    const vec = TABLE_BODIES[id] ? tableGeo(id, time) : A.GeoVector(A.Body[id], time, true);
    return vec ? A.Ecliptic(vec) : null;
  }
  function speedAt(id, time, opts) {
    if (id === 'Moon') return norm180(moonLongitude(time.AddDays(0.5)) - moonLongitude(time.AddDays(-0.5)));
    const a = eclAt(id, time.AddDays(-0.5), opts), b = eclAt(id, time.AddDays(0.5), opts);
    return a && b ? norm180(b.elon - a.elon) : 0;
  }

  /* ------------------------------ lines ------------------------------ */
  /* MC: λ = α − GAST.  ASC/DSC: λ = α − GAST ∓ H₀, cos H₀ = −tan φ · tan δ
     (geometric horizon, geocentric, no refraction). Longitudes are left
     unwrapped so curves stay continuous; the renderer repeats the world. */
  function computeLines(ra, dec, gast) {
    const mc = norm180(ra - gast);
    const ic = norm180(mc + 180);
    const tanD = Math.tan(dec * D2R);
    const pts = [];
    for (let phi = -LAT_LIMIT; phi <= LAT_LIMIT + 1e-9; phi += 0.25) {
      const c = -Math.tan(phi * D2R) * tanD;
      if (c >= -1 && c <= 1) pts.push([phi, Math.acos(c) * R2D]);
    }
    if (Math.abs(tanD) > 1e-12) {
      for (let h = 0; h <= 180 + 1e-9; h += 0.5) {
        const phi = Math.atan(-Math.cos(h * D2R) / tanD) * R2D;
        if (Math.abs(phi) <= LAT_LIMIT) pts.push([phi, h]);
      }
    }
    pts.sort((a, b) => a[0] - b[0]);
    const clean = [];
    for (const p of pts) {
      const q = clean[clean.length - 1];
      if (!q || Math.abs(p[0] - q[0]) > 1e-6 || Math.abs(p[1] - q[1]) > 1e-6) clean.push(p);
    }
    const asc = new Float64Array(clean.length * 2), dsc = new Float64Array(clean.length * 2);
    clean.forEach(([phi, h], i) => {
      asc[2 * i] = mc - h; asc[2 * i + 1] = phi;
      dsc[2 * i] = mc + h; dsc[2 * i + 1] = phi;
    });
    return { mc, ic, asc, dsc };
  }

  // The bundled Astronomy Engine retains the five largest IAU 2000B
  // terms. A fraction of an arcsecond can exchange ASC/DSC at grazing.
  // Complete its series for true obliquity and apparent sidereal time.
  // Coefficients 6–77 from ERFA v2.0.1 src/nut00b.c (NumFOCUS Foundation,
  // see vendor/ERFA-LICENSE). Columns: l,l',F,D,Ω, ψs,ψt,ψc, εc,εt,εs.
  const NUTATION_TAIL = [
    [0, 1, 2, -2, 2, -516821, 1226, -524, 224386, -677, -174],
    [1, 0, 0, 0, 0, 711159, 73, -872, -6750, 0, 358],
    [0, 0, 2, 0, 1, -387298, -367, 380, 200728, 18, 318],
    [1, 0, 2, 0, 2, -301461, -36, 816, 129025, -63, 367],
    [0, -1, 2, -2, 2, 215829, -494, 111, -95929, 299, 132],
    [0, 0, 2, -2, 1, 128227, 137, 181, -68982, -9, 39],
    [-1, 0, 2, 0, 2, 123457, 11, 19, -53311, 32, -4],
    [-1, 0, 0, 2, 0, 156994, 10, -168, -1235, 0, 82],
    [1, 0, 0, 0, 1, 63110, 63, 27, -33228, 0, -9],
    [-1, 0, 0, 0, 1, -57976, -63, -189, 31429, 0, -75],
    [-1, 0, 2, 2, 2, -59641, -11, 149, 25543, -11, 66],
    [1, 0, 2, 0, 1, -51613, -42, 129, 26366, 0, 78],
    [-2, 0, 2, 0, 1, 45893, 50, 31, -24236, -10, 20],
    [0, 0, 0, 2, 0, 63384, 11, -150, -1220, 0, 29],
    [0, 0, 2, 2, 2, -38571, -1, 158, 16452, -11, 68],
    [0, -2, 2, -2, 2, 32481, 0, 0, -13870, 0, 0],
    [-2, 0, 0, 2, 0, -47722, 0, -18, 477, 0, -25],
    [2, 0, 2, 0, 2, -31046, -1, 131, 13238, -11, 59],
    [1, 0, 2, -2, 2, 28593, 0, -1, -12338, 10, -3],
    [-1, 0, 2, 0, 1, 20441, 21, 10, -10758, 0, -3],
    [2, 0, 0, 0, 0, 29243, 0, -74, -609, 0, 13],
    [0, 0, 2, 0, 0, 25887, 0, -66, -550, 0, 11],
    [0, 1, 0, 0, 1, -14053, -25, 79, 8551, -2, -45],
    [-1, 0, 0, 2, 1, 15164, 10, 11, -8001, 0, -1],
    [0, 2, 2, -2, 2, -15794, 72, -16, 6850, -42, -5],
    [0, 0, -2, 2, 0, 21783, 0, 13, -167, 0, 13],
    [1, 0, 0, -2, 1, -12873, -10, -37, 6953, 0, -14],
    [0, -1, 0, 0, 1, -12654, 11, 63, 6415, 0, 26],
    [-1, 0, 2, 2, 1, -10204, 0, 25, 5222, 0, 15],
    [0, 2, 0, 0, 0, 16707, -85, -10, 168, -1, 10],
    [1, 0, 2, 2, 2, -7691, 0, 44, 3268, 0, 19],
    [-2, 0, 2, 0, 0, -11024, 0, -14, 104, 0, 2],
    [0, 1, 2, 0, 2, 7566, -21, -11, -3250, 0, -5],
    [0, 0, 2, 2, 1, -6637, -11, 25, 3353, 0, 14],
    [0, -1, 2, 0, 2, -7141, 21, 8, 3070, 0, 4],
    [0, 0, 0, 2, 1, -6302, -11, 2, 3272, 0, 4],
    [1, 0, 2, -2, 1, 5800, 10, 2, -3045, 0, -1],
    [2, 0, 2, -2, 2, 6443, 0, -7, -2768, 0, -4],
    [-2, 0, 0, 2, 1, -5774, -11, -15, 3041, 0, -5],
    [2, 0, 2, 0, 1, -5350, 0, 21, 2695, 0, 12],
    [0, -1, 2, -2, 1, -4752, -11, -3, 2719, 0, -3],
    [0, 0, 0, -2, 1, -4940, -11, -21, 2720, 0, -9],
    [-1, -1, 0, 2, 0, 7350, 0, -8, -51, 0, 4],
    [2, 0, 0, -2, 1, 4065, 0, 6, -2206, 0, 1],
    [1, 0, 0, 2, 0, 6579, 0, -24, -199, 0, 2],
    [0, 1, 2, -2, 1, 3579, 0, 5, -1900, 0, 1],
    [1, -1, 0, 0, 0, 4725, 0, -6, -41, 0, 3],
    [-2, 0, 2, 0, 2, -3075, 0, -2, 1313, 0, -1],
    [3, 0, 2, 0, 2, -2904, 0, 15, 1233, 0, 7],
    [0, -1, 0, 2, 0, 4348, 0, -10, -81, 0, 2],
    [1, -1, 2, 0, 2, -2878, 0, 8, 1232, 0, 4],
    [0, 0, 0, 1, 0, -4230, 0, 5, -20, 0, -2],
    [-1, -1, 2, 2, 2, -2819, 0, 7, 1207, 0, 3],
    [-1, 0, 2, 0, 0, -4056, 0, 5, 40, 0, -2],
    [0, -1, 2, 2, 2, -2647, 0, 11, 1129, 0, 5],
    [-2, 0, 0, 0, 1, -2294, 0, -10, 1266, 0, -4],
    [1, 1, 2, 0, 2, 2481, 0, -7, -1062, 0, -3],
    [2, 0, 0, 0, 1, 2179, 0, -2, -1129, 0, -2],
    [-1, 1, 0, 1, 0, 3276, 0, 1, -9, 0, 0],
    [1, 1, 0, 0, 0, -3389, 0, 5, 35, 0, -2],
    [1, 0, 2, 0, 0, 3339, 0, -13, -107, 0, 1],
    [-1, 0, 2, -2, 1, -1987, 0, -6, 1073, 0, -2],
    [1, 0, 0, 0, 2, -1981, 0, 0, 854, 0, 0],
    [-1, 0, 0, 1, 0, 4026, 0, -353, -553, 0, -139],
    [0, 0, 2, 1, 2, 1660, 0, -5, -710, 0, -2],
    [-1, 0, 2, 4, 2, -1521, 0, 9, 647, 0, 4],
    [-1, 1, 0, 1, 1, 1314, 0, 0, -700, 0, 0],
    [0, -2, 2, -2, 1, -1283, 0, 0, 672, 0, 0],
    [1, 0, 2, 2, 1, -1331, 0, 8, 663, 0, 4],
    [-2, 0, 2, 2, 2, 1383, 0, -2, -594, 0, -2],
    [-1, 0, 0, 0, 2, 1405, 0, 4, -610, 0, 2],
    [1, 1, 2, -2, 2, 1290, 0, 0, -556, 0, 0],
  ];
  function chartOrientation(time) {
    const A = root.Astronomy, base = A.e_tilt(time), t = time.tt / 36525;
    const rad = (arcsec) => (arcsec % 1296000) * (D2R / 3600);
    const l = rad(485868.249036 + 1717915923.2178 * t);
    const lp = rad(1287104.79305 + 129596581.0481 * t);
    const f = rad(335779.526232 + 1739527262.8478 * t);
    const d = rad(1072260.70369 + 1602961601.2090 * t);
    const om = rad(450160.398036 - 6962890.5431 * t);
    let dp = 0, de = 0;
    for (const [a, b, c, e, k, ps, pt, pc, ec, et, es] of NUTATION_TAIL) {
      const arg = a * l + b * lp + c * f + e * d + k * om;
      const s = Math.sin(arg), co = Math.cos(arg);
      dp += (ps + pt * t) * s + pc * co;
      de += (ec + et * t) * co + es * s;
    }
    // Coefficients are in 0.1 microarcseconds. Add the two dominant
    // complementary terms of the equation of the equinoxes in arcseconds.
    const extra = 0.00264 * Math.sin(om) + 0.000063 * Math.sin(2 * om);
    const delta = dp * 1e-7 * Math.cos(base.mobl * D2R) + extra;
    return { gast: norm360(A.SiderealTime(time) * 15 + delta / 3600), eps: base.tobl + de * 1e-7 / 3600 };
  }

  function computeChart(utcMs, opts) {
    const A = root.Astronomy;
    opts = opts || {};
    const time = A.MakeTime(new Date(utcMs));
    const { gast, eps } = chartOrientation(time);
    const rot = A.Rotation_EQJ_EQD(time);
    const out = { utcMs, gast, eps, nodeMode: opts.node === 'mean' ? 'mean' : 'true', bodies: [] };
    for (const b of BODIES) {
      const pos = bodyPosition(b.id, time, rot, opts, eps);
      if (!pos) continue;                                  // table bodies outside 1800–2100
      const speed = speedAt(b.id, time, opts);             // deg/day
      out.bodies.push(Object.assign({}, b, pos, { speed, retro: speed < 0 && !(b.id === 'Node' && out.nodeMode === 'mean') }, computeLines(pos.ra, pos.dec, gast)));
    }
    return out;
  }

  /* ------------------------- aspect lines ---------------------------- */
  const ASPECTS = [
    { a: 60,  glyph: '⚹', ru: 'Секстиль', gen: 'секстиля', tone: 'мягкая поддержка: возможности приходят, если ими пользоваться' },
    { a: 90,  glyph: '□', ru: 'Квадрат',  gen: 'квадрата', tone: 'напряжение и вызов, которые подталкивают к действию' },
    { a: 120, glyph: '△', ru: 'Трин',     gen: 'трина',    tone: 'лёгкость и удача: тема планеты раскрывается без усилий' },
  ];
  function eclToEq(lam, beta, eps) {
    const l = lam * D2R, b = beta * D2R, e = eps * D2R;
    const dec = Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l)) * R2D;
    const ra = norm360(Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l)) * R2D);
    return { ra, dec };
  }
  /* A planet at ecliptic longitude λ aspects the MC where the culminating degree
     is λ ± A, and the Ascendant where the rising degree is λ ± A. Those are the
     MC and ASC lines of the ecliptic points λ ± A (zodiacal, latitude 0). */
  function computeAspectLines(chart, aspectOn, bodyOn) {
    const out = [];
    for (const b of chart.bodies) {
      if (b.id === 'Node' || (bodyOn && !bodyOn(b.id))) continue;
      for (const asp of ASPECTS) {
        if (!aspectOn[asp.a]) continue;
        for (const sgn of [1, -1]) {
          const point = norm360(b.elon + sgn * asp.a);
          const q = eclToEq(point, 0, chart.eps);
          const ln = computeLines(q.ra, q.dec, chart.gast);
          out.push({ body: b, aspect: asp, sgn, point, mc: ln.mc, asc: ln.asc });
        }
      }
    }
    return out;
  }

  /* ------------------------------ parans ------------------------------ */
  /* Latitudes where, during the day of birth, one planet is on an angle at the same
     moment another planet is on an angle. Rising/setting depend on latitude, so a
     root of LST_a(φ) − LST_b(φ) is found by scanning φ and bisecting. */
  function eventLst(b, ev, phi) {
    if (ev === 'MC') return b.ra;
    if (ev === 'IC') return b.ra + 180;
    const c = -Math.tan(phi * D2R) * Math.tan(b.dec * D2R);
    if (c < -1 || c > 1) return null;
    const h = Math.acos(c) * R2D;
    return ev === 'ASC' ? b.ra - h : b.ra + h;
  }
  function computeParans(chart, bodyOn, evOn) {
    const EV = ['MC', 'IC', 'ASC', 'DSC'];
    const bodies = chart.bodies.filter((b) => !bodyOn || bodyOn(b.id));
    const out = [];
    const f = (A, ea, B, eb, phi) => {
      const la = eventLst(A, ea, phi), lb = eventLst(B, eb, phi);
      return la == null || lb == null ? null : norm180(la - lb);
    };
    for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
      const A = bodies[i], B = bodies[j];
      for (const ea of EV) for (const eb of EV) {
        if ((ea === 'MC' || ea === 'IC') && (eb === 'MC' || eb === 'IC')) continue;
        if (evOn && (!evOn[ea] || !evOn[eb])) continue;
        const cross = (a, b) => (a < 0 && b >= 0) || (a > 0 && b <= 0);
        const root = (lo, hi, flo) => {
          for (let k = 0; k < 40; k++) {
            const mid = (lo + hi) / 2, fm = f(A, ea, B, eb, mid);
            if (fm == null) break;
            if (cross(flo, fm)) hi = mid; else { lo = mid; flo = fm; }
          }
          out.push({ A, ea, B, eb, lat: (lo + hi) / 2 });
        };
        // the latitude where a rising or setting starts or stops happening (the planet becomes circumpolar)
        const edge = (good, bad) => { for (let k = 0; k < 50; k++) { const m = (good + bad) / 2; if (f(A, ea, B, eb, m) == null) bad = m; else good = m; } return good; };
        let p0 = null, f0 = null, pp = null, vp = null;
        for (let phi = -LAT_LIMIT; phi <= LAT_LIMIT + 1e-9; phi += 0.25) {
          const v = f(A, ea, B, eb, phi);
          // a root can lie between the last sample with the event and that latitude: check the edge as a sample too
          if (pp != null && (vp == null) !== (v == null)) {
            const e = edge(v != null ? phi : pp, v != null ? pp : phi), fe = f(A, ea, B, eb, e);
            if (v == null && f0 != null && fe != null && cross(f0, fe) && Math.abs(fe - f0) < 90) root(p0, e, f0);
            if (v != null && fe != null && cross(fe, v) && Math.abs(v - fe) < 90) root(e, phi, fe);
          }
          if (v == null) f0 = null;
          else {
            if (f0 != null && cross(f0, v) && Math.abs(v - f0) < 90) root(p0, phi, f0);
            p0 = phi; f0 = v;
          }
          pp = phi; vp = v;
        }
      }
    }
    return out.sort((x, y) => y.lat - x.lat);
  }

  /* ----------------------------- dynamics ----------------------------- */
  /* Transits and secondary progressions drawn on the natal frame (as in
     Cyclo*Carto*Graphy): tropical positions of the target moment are placed
     on the natal sidereal time and obliquity. Progressions: one day after
     birth for each year of life. */
  function computeDynamic(natal, mode, targetUtcMs) {
    const A = root.Astronomy;
    const t = mode === 'prog' ? natal.utcMs + (targetUtcMs - natal.utcMs) / 365.2422 : targetUtcMs;
    const time = A.MakeTime(new Date(t));
    const out = { mode, utcMs: t, targetUtcMs, bodies: [] };
    const opts = { node: natal.nodeMode };
    for (const b of BODIES) {
      const e = eclAt(b.id, time, opts);
      if (!e) continue;
      const q = eclToEq(e.elon, e.elat, natal.eps);
      const speed = speedAt(b.id, time, opts);
      out.bodies.push(Object.assign({}, b, { elon: e.elon, ra: q.ra, dec: q.dec, retro: speed < 0 && !(b.id === 'Node' && natal.nodeMode === 'mean') }, computeLines(q.ra, q.dec, natal.gast)));
    }
    return out;
  }

  /* ---------------------------- distances ---------------------------- */
  function hav(lat1, lon1, lat2, lon2) {
    const a = Math.sin((lat2 - lat1) * D2R / 2) ** 2 +
      Math.cos(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.sin((lon2 - lon1) * D2R / 2) ** 2;
    return 2 * Math.asin(Math.min(1, Math.sqrt(a))) * EARTH_KM;
  }
  function distToMeridianKm(lat, lon, mlon) {
    const dl = norm180(lon - mlon) * D2R;
    if (Math.cos(dl) >= 0) return Math.asin(Math.min(1, Math.cos(lat * D2R) * Math.abs(Math.sin(dl)))) * EARTH_KM;
    return (90 - Math.abs(lat)) * D2R * EARTH_KM;
  }
  function distToCurveKm(lat, lon, arr) {
    let best = Infinity;
    for (let i = 0; i < arr.length; i += 2) {
      const d = hav(lat, lon, arr[i + 1], arr[i]);
      if (d < best) best = d;
    }
    return best;
  }
  /** All lines within maxKm of a point, nearest first. */
  function linesNear(chart, lat, lon, maxKm, enabled) {
    const res = [];
    for (const b of chart.bodies) {
      if (enabled && !enabled(b.id)) continue;
      const cand = [
        ['MC', distToMeridianKm(lat, lon, b.mc)],
        ['IC', distToMeridianKm(lat, lon, b.ic)],
        ['ASC', b.asc.length ? distToCurveKm(lat, lon, b.asc) : Infinity],
        ['DSC', b.dsc.length ? distToCurveKm(lat, lon, b.dsc) : Infinity],
      ];
      for (const [angle, km] of cand) if (km <= maxKm) res.push({ body: b, angle, km });
    }
    return res.sort((a, b) => a.km - b.km);
  }

  /* ---------------------------- formatting --------------------------- */
  // Snap only machine-scale noise at an exact sign boundary, then cut
  // consistently for sign labels, whole-sign houses and displayed degrees.
  function zodiacPosition(elon) {
    let L = elon >= 0 && elon < 360 ? elon : norm360(elon);
    const boundary = 30 * Math.round(L / 30);
    if (Math.abs(boundary - L) <= 1e-10) L = boundary % 360;
    const sign = Math.floor(L / 30), within = L - 30 * sign;
    const total = Math.min(107999, Math.floor(within * 3600 + 1e-8));
    return { lon: L, sign, deg: Math.floor(total / 3600),
      min: Math.floor(total / 60) % 60, sec: total % 60,
      glyph: SIGNS[sign][0], name: SIGNS[sign][1] };
  }
  function formatZodiac(elon) {
    const { deg, min, glyph, name } = zodiacPosition(elon);
    return { deg, min, glyph, name };
  }

  root.ACG = {
    BODIES, ANGLES, SIGNS, ASPECTS, LAT_LIMIT, norm180, norm360, eclToEq,
    tzOffsetMin, tzOffsetSeconds, localToUtc, resolveLocalTime, timeZoneVersion, isTimeZone, computeChart, computeLines, linesNear, hav, formatZodiac, zodiacPosition,
    computeAspectLines, computeParans, computeDynamic, distToMeridianKm, distToCurveKm,
    meanNodeLon, trueNodeLon, chironGeo, tableGeo, moonLongitude,
  };
})(typeof window !== 'undefined' ? window : globalThis);
