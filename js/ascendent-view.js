/* The Ascendant and Moon sign from the same birth chart used across AstroSky. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const two = (x) => String(x).padStart(2, '0');
  // Advisory thresholds, not error bounds or a claim about a person's birth-time precision.
  const ASC_MARGIN = 5, MOON_MARGIN = 2;  // arcminutes from a zodiac boundary
  let app, place, dirty = false, revision = 0, submitting = false, submittedValues = null;
  const formValues = () => JSON.stringify(['ascDate', 'ascTime', 'ascSecond', 'ascPlaceMode', 'ascPlace',
    'ascLat', 'ascLon', 'ascTzMode', 'ascOffset'].map((id) => $(id).value));

  function parseOffset(raw) {
    const m = /^([+-])(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(raw.trim().replace(/^−/, '-'));
    if (!m) return null;
    const h = +m[2], n = +m[3], s = +(m[4] || 0);
    if (h > 24 || n > 59 || s > 59 || (h === 24 && (n || s))) return null;
    const value = h * 3600 + n * 60 + s;
    return value === 0 || m[1] === '+' ? value : -value;
  }
  function offsetLabel(seconds) {
    const n = Math.abs(seconds);
    return `UTC${seconds < 0 ? '−' : '+'}${two(Math.floor(n / 3600))}:${two(Math.floor(n / 60) % 60)}${n % 60 ? ':' + two(n % 60) : ''}`;
  }
  function wallLabel(ms) {
    const d = new Date(ms);
    return `${two(d.getUTCDate())}.${two(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`;
  }
  function parseCoord(raw, bound) {
    const s = raw.trim().replace(/^−/, '-').replace(',', '.');
    if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(s)) return null;
    const x = Number(s);
    return Number.isFinite(x) && Math.abs(x) <= bound ? x : null;
  }
  function position(longitude) {
    if (!Number.isFinite(longitude)) return { name: 'Не определён', degree: '' };
    const sign = ACG.formatZodiac(longitude);
    return { name: sign.name, degree: `${sign.deg}°${two(sign.min)}′` };
  }
  function setPosition(signId, degreeId, longitude) {
    const p = position(longitude);
    $(signId).textContent = p.name;
    $(degreeId).textContent = p.degree;
  }
  function boundaryNote({ asc, moon, grazingNote }) {
    function close(n, margin) {
      if (!Number.isFinite(n)) return false;
      const deg = ACG.norm360(n) % 30;
      return Math.min(deg, 30 - deg) * 60 <= margin + 1e-8;
    }
    const names = [close(asc, ASC_MARGIN) && 'Асцендент', close(moon, MOON_MARGIN) && 'Луна'].filter(Boolean);
    const signNote = names.length ? `Около границы знака: ${names.join(', ')}. Небольшая погрешность времени или расчёта может изменить указанный знак.` : '';
    return [grazingNote, signNote].filter(Boolean).join(' ');
  }
  function resolvedPlaceNote(resolution, candidate) {
    const zone = resolution.zone || resolution.place?.tz;
    const details = [];
    if (candidate.source === 'lmt') details.push('До поясного времени: местное среднее время точки по её долготе.');
    if (candidate.shiftSeconds) details.push(`Несуществующее время заменено после подтверждения: ${wallLabel(candidate.utc + candidate.offsetSeconds * 1000)} по местному времени.`);
    if (resolution.version) details.push(`База часовых поясов: ${resolution.version}.`);
    return { zone, details };
  }
  function renderResult(resolution, candidate, computed) {
    const { zone, details } = resolvedPlaceNote(resolution, candidate);
    const p = resolution.place;
    const manual = candidate.source === 'manual' ? ' (задано вручную)' : '';
    setPosition('ascSign', 'ascDegree', computed.asc);
    setPosition('ascMoonSign', 'ascMoonDegree', computed.moon);
    $('ascNatalLink').hidden = !Number.isFinite(computed.asc);
    $('ascSave').hidden = !Number.isFinite(computed.asc);
    $('ascSaveStatus').textContent = '';
    if (!Number.isFinite(computed.asc)) details.push('На этих координатах или в этот момент Асцендент не имеет однозначного значения.');
    $('ascZone').textContent = `Часовой пояс: ${zone || 'не определён'}. Смещение на дату рождения: ${offsetLabel(candidate.offsetSeconds)}${manual}.`;
    $('ascCoordinates').textContent = `${p.lat.toFixed(5)}°, ${ACG.norm180(p.lon).toFixed(5)}°`;
    $('ascUtc').textContent = `${wallLabel(candidate.utc)} UTC`;
    $('ascZoneNote').textContent = details.join(' ');
    $('ascZoneNote').hidden = !details.length;
    const note = boundaryNote(computed);
    $('ascBoundary').textContent = note;
    $('ascBoundary').hidden = !note;
    $('ascChoice').hidden = true;
    $('ascError').hidden = true;
    $('ascResult').hidden = false;
  }
  function showError(text) {
    $('ascResult').hidden = true;
    $('ascChoice').hidden = true;
    $('ascError').textContent = text;
    $('ascError').hidden = false;
  }
  function resetResult() {
    submittedValues = null;
    revision += 1;
    dirty = true;
    $('ascBirthForm').removeAttribute('aria-busy');
    $('ascResult').hidden = true;
    $('ascChoice').hidden = true;
    $('ascError').hidden = true;
  }
  const presetMinutes = [...new Set([...Array.from({ length: 27 }, (_, i) => (i - 12) * 60),
    -630, -570, -210, 210, 270, 330, 345, 390, 525, 570, 630, 765, 825])].sort((a, b) => a - b);
  function syncOffsetPreset() {
    const seconds = parseOffset($('ascOffset').value);
    $('ascOffsetPreset').value = seconds !== null && presetMinutes.includes(seconds / 60) ? String(seconds) : '';
  }
  function syncModes() {
    const coords = $('ascPlaceMode').value === 'coords', manual = $('ascTzMode').value === 'manual';
    $('ascCityBox').hidden = coords;
    $('ascPlace').required = !coords;
    $('ascPlace').disabled = coords;
    $('ascCoordBox').hidden = !coords;
    for (const id of ['ascLat', 'ascLon']) {
      $(id).disabled = !coords;
      $(id).required = coords;
    }
    $('ascOffsetBox').hidden = !manual;
    $('ascOffset').required = manual;
    $('ascOffset').disabled = !manual;
    $('ascOffsetPreset').disabled = !manual;
    syncOffsetPreset();
    $('ascSubmit').textContent = manual ? 'Рассчитать с указанным смещением' : 'Рассчитать';
  }
  function update() {
    if (!app || $('ascendentView').hidden || dirty) return;
    if (app.state.example) { $('ascResult').hidden = true; return; }
    const birth = app.current();
    place = birth.place;
    $('ascDate').value = birth.date;
    const tm = /^(\d{2}:\d{2})(?::(\d{2}))?$/.exec(birth.time);
    $('ascTime').value = tm?.[1] || '';
    $('ascSecond').value = tm?.[2] || '';
    $('ascPlace').value = place ? app.placeLabel(place) : '';
    const isCoords = place && (place.source === 'coordinates' || place.name === 'Координаты' || !place.tz);
    $('ascPlaceMode').value = isCoords ? 'coords' : 'city';
    $('ascLat').value = Number.isFinite(place?.lat) ? String(place.lat) : '';
    $('ascLon').value = Number.isFinite(place?.lon) ? String(ACG.norm180(place.lon)) : '';
    const manual = birth.offsetSeconds ?? (birth.manualOffset == null ? null : birth.manualOffset * 60);
    $('ascTzMode').value = manual == null ? 'auto' : 'manual';
    $('ascOffset').value = manual == null ? '' : offsetLabel(manual).slice(3);
    clearValidity();
    syncModes();
    const candidate = app.conv;
    if (!app.chart || !candidate || !place) { $('ascResult').hidden = true; return; }
    try {
      const resolution = { place, zone: candidate.zone ?? place.tz, version: candidate.version };
      const computed = app.previewBirth(resolution, candidate);
      renderResult(resolution, candidate, computed);
    } catch {
      $('ascResult').hidden = true;
    }
  }
  function add(tag, text, parent) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    parent.appendChild(node);
    return node;
  }
  function showChoices(request, resolution, ticket) {
    const gap = resolution.status === 'gap';
    const list = $('ascChoices');
    list.replaceChildren();
    $('ascChoiceTitle').textContent = gap ? 'Такого местного времени не было' : 'Это время на часах было дважды';
    const zone = resolution.zone || resolution.place?.tz || 'не определён';
    $('ascChoiceNote').textContent = gap
      ? `Часовой пояс: ${zone}. Исправьте дату или время, задайте известное смещение вручную либо подтвердите один из сдвигов. До подтверждения карта не рассчитывается.`
      : `Часовой пояс: ${zone}. Сравните результаты обеих трактовок. Выберите ту, которая соответствует времени рождения, чтобы открыть полную карту.`;
    const options = gap ? [resolution.gap?.earlier, resolution.gap?.later].filter(Boolean) : resolution.candidates;
    for (const [i, candidate] of options.entries()) {
      const card = add('article', '', list);
      add('strong', gap
        ? `${candidate.shiftSeconds < 0 ? 'Раньше' : 'Позже'}: ${wallLabel(candidate.utc + candidate.offsetSeconds * 1000)}`
        : `${i === 0 ? 'Первое' : 'Второе'} смещение: ${offsetLabel(candidate.offsetSeconds)}`, card);
      add('p', `${gap ? offsetLabel(candidate.offsetSeconds) + ' · ' : ''}${wallLabel(candidate.utc)} UTC`, card);
      if (!gap) {
        try {
          const preview = app.previewBirth(resolution, candidate);
          const asc = position(preview.asc), moon = position(preview.moon);
          add('p', `Асцендент: ${asc.name} ${asc.degree} · Луна: ${moon.name} ${moon.degree}`.trim(), card);
          const note = boundaryNote(preview);
          if (note) add('p', note, card).className = 'asc-alert';
        } catch { add('p', 'Предварительный результат недоступен.', card); }
      }
      const choose = add('button', gap ? 'Подтвердить сдвиг' : 'Выбрать это время', card);
      choose.className = 'pill';
      choose.type = 'button';
      choose.setAttribute('aria-label', gap
        ? `Подтвердить сдвиг: ${card.firstChild.textContent}` : `Выбрать ${offsetLabel(candidate.offsetSeconds)}`);
      choose.addEventListener('click', () => void apply(request, resolution, candidate, ticket));
    }
    $('ascChoice').hidden = false;
    $('ascChoice').focus();
  }
  async function apply(request, resolution, candidate, ticket) {
    if (ticket !== revision || submitting) return;
    submitting = true;
    try {
      const computed = app.previewBirth(resolution, candidate);
      if (!Number.isFinite(computed.moon)) throw new Error('Moon position unavailable');
      const shared = await app.applyBirth({ ...request, place: resolution.place, candidate, isCurrent: () => ticket === revision });
      if (!shared && Number.isFinite(computed.asc)) {
        if (ticket === revision) showError('Не получилось применить расчёт. Проверьте данные рождения.');
        return;
      }
      if (ticket !== revision) return;
      // A standalone lunar result at degenerate coordinates has no shared chart to restore.
      dirty = !shared;
      renderResult(resolution, candidate, computed);
      $('ascResult').focus();
    } catch (err) {
      if (ticket === revision) showError('Не получилось рассчитать карту. Проверьте данные рождения или обновите страницу.');
      console.error(err);
    } finally { submitting = false; }
  }
  function clearValidity() {
    for (const id of ['ascPlace', 'ascLat', 'ascLon', 'ascSecond', 'ascOffset']) $(id).setCustomValidity('');
  }
  function invalidate(id, message) {
    $(id).setCustomValidity(message);
    $(id).reportValidity();
  }
  function readForm() {
    let point;
    if ($('ascPlaceMode').value === 'coords') {
      const lat = parseCoord($('ascLat').value, 90), lon = parseCoord($('ascLon').value, 180);
      if (lat === null) return invalidate('ascLat', 'Введите широту от −90° до +90°.');
      if (lon === null) return invalidate('ascLon', 'Введите долготу от −180° до +180°.');
      point = { name: 'Координаты', country: '', lat, lon, tz: null, source: 'coordinates' };
    } else {
      if (!place || $('ascPlace').value.trim() !== app.placeLabel(place)) return invalidate('ascPlace', 'Выберите место рождения из списка.');
      point = place;
    }
    const clock = /^(\d{2}:\d{2})(?::(\d{2}))?$/.exec($('ascTime').value);
    if (!clock) return showError('Укажите местное время рождения.');
    const seconds = $('ascSecond').value || clock[2] || '0';
    if (!/^\d{1,2}$/.test(seconds) || +seconds > 59) return invalidate('ascSecond', 'Введите целое число от 0 до 59.');
    const manual = $('ascTzMode').value === 'manual';
    const offsetSeconds = manual ? parseOffset($('ascOffset').value) : null;
    if (manual && offsetSeconds == null) return invalidate('ascOffset', 'Укажите знак, часы и минуты (секунды необязательны), например +04:00:00.');
    return { date: $('ascDate').value, time: `${clock[1]}:${two(+seconds)}`, place: point, offsetSeconds };
  }
  async function submit(event) {
    event.preventDefault();
    if (submitting) return;
    resetResult();
    const ticket = revision, request = readForm();
    if (!request) return;
    submittedValues = formValues();
    const form = $('ascBirthForm');
    form.setAttribute('aria-busy', 'true');
    try {
      const result = await app.resolveBirth(request);
      if (ticket !== revision) return;
      switch (result.status) {
        case 'ok': await apply(request, result, result.candidates[0], ticket); break;
        case 'ambiguous':
        case 'gap': showChoices(request, result, ticket); break;
        case 'invalid': showError('Проверьте дату, время, координаты и смещение. Поддерживаются годы с 1800 по 2100.'); break;
        default: showError('Не удалось определить часовой пояс. Проверьте место или выберите «Вручную» и укажите известное смещение.');
      }
    } catch (err) {
      if (ticket === revision) showError('Не удалось загрузить данные расчёта. Попробуйте ещё раз или укажите известное смещение вручную.');
      console.error(err);
    } finally {
      if (ticket === revision) form.removeAttribute('aria-busy');
    }
  }
  function init(api) {
    app = api;
    const form = $('ascBirthForm'), city = $('ascPlace');
    app.makePlaceSearch(city, $('ascSuggest'), () => place, (selected) => {
      place = selected;
      city.setCustomValidity('');
      resetResult();
    }, { autoPick: false });
    const preset = $('ascOffsetPreset');
    for (const minutes of presetMinutes) {
      const option = add('option', offsetLabel(minutes * 60), preset);
      option.value = String(minutes * 60);
    }
    const onEdit = (event) => {
      if (event?.target === preset) {
        if (event.type !== 'change' || preset.value === '') return;
        $('ascOffset').value = offsetLabel(Number(preset.value)).slice(3);
      }
      // WebKit can deliver change on blur after submit has already read the same value.
      if (submittedValues !== null && submittedValues === formValues()) return;
      clearValidity();
      syncModes();
      resetResult();
    };
    form.addEventListener('input', onEdit);
    form.addEventListener('change', onEdit);
    form.addEventListener('submit', (event) => void submit(event));
    $('ascSave').addEventListener('click', () => {
      if ($('ascResult').hidden || $('ascSave').hidden) return;
      if (!window.Account?.openQuickSave()) $('ascSaveStatus').textContent = 'Сохранение сейчас недоступно. Расчёт остался на экране.';
    });
    window.addEventListener('astrosky:view', (event) => {
      if (event.detail === 'ascendent') return;
      if (dirty) { dirty = false; revision += 1; }
    });
    syncModes();
    $('ascFields').disabled = false;
  }

  window.AscendentView = { init, update };
})();
