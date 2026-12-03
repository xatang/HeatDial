import { styles } from "./panel-style.js?v=0.4.3";
import { text } from "./panel-text.js?v=0.4.3";

const INTEGRATION = "/config/integrations/integration/heatdial";
const OPTIONS = "config/config_entries/options/flow";
const HOUR_MS = 3600000;
const MAX_ROOM_AGE = 90 * 60000;
const HISTORY_HOURS = [24, 72, 168];
const COMFORT_FIELDS = ["day_min", "day_max", "night_min"];
const SCHEDULE_FIELDS = ["day_start", "day_end", "lower_from", "lower_until", "evening_from", "evening_until"];
const FIELDS = [...COMFORT_FIELDS, ...SCHEDULE_FIELDS, "dial_step"];
const DIAL_STEP_PRESETS = [0.25, 0.5, 1];
const TUNING_GROUPS = {
  tuningRoom: [
    "cold_minutes", "deep_cold_minutes", "deep_cold_degrees", "secondary_margin_degrees",
    "rapid_drop_degrees", "rapid_drop_margin_degrees", "hot_cooling_degrees",
  ],
  tuningAiring: ["airing_drop_degrees", "airing_peer_degrees", "airing_minutes"],
  tuningWeather: [
    "forecast_hours", "forecast_low_hours", "outdoor_cooling_degrees",
    "strong_cooling_degrees", "evening_room_drop_degrees", "rebound_degrees",
  ],
  tuningTiming: ["confirmation_minutes", "settling_minutes", "dropout_hold_minutes"],
};
const CHART_COLORS = ["--primary-color", "--warning-color", "--success-color", "--info-color", "--accent-color"];
const KNOB_SVG = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><line x1="12" y1="7" x2="12" y2="12"/></svg>`;

function escape(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function numeric(value) {
  if (value == null || value === "") return null;
  const normalized = typeof value === "string" ? value.trim().replace(",", ".") : value;
  return normalized !== "" && Number.isFinite(Number(normalized)) ? Number(normalized) : null;
}

function toCelsius(value, unit) {
  if (value === null) return null;
  if (unit === "°F") return (value - 32) * 5 / 9;
  if (unit === "K") return value - 273.15;
  return value;
}

function normalizeScale(raw) {
  if (!Array.isArray(raw) || !raw.length) return [[1, null]];
  if (Array.isArray(raw[0])) {
    return raw.map(([mark, temp]) => [Number(mark), temp == null ? null : Number(temp)])
      .filter(([mark]) => Number.isFinite(mark))
      .sort((a, b) => a[0] - b[0]);
  }
  return raw.map((temp, index) => [index + 1, temp == null ? null : Number(temp)]);
}

function scaleMaxMark(scale) {
  const rows = normalizeScale(scale);
  return Math.max(1, Math.round(rows.at(-1)?.[0] ?? 1));
}

function interpolateWater(rawScale, dial) {
  const scale = normalizeScale(rawScale);
  if (dial == null || !scale.length || dial < 1 || dial > scale.at(-1)[0] + 1e-6) return null;
  for (const [mark, temp] of scale) {
    if (Math.abs(mark - dial) < 1e-6) return temp;
  }
  for (let i = 0; i < scale.length - 1; i += 1) {
    const [m1, t1] = scale[i];
    const [m2, t2] = scale[i + 1];
    if (m1 <= dial && dial <= m2) {
      if (t1 == null || t2 == null || m2 === m1) return null;
      return Math.round((t1 + (t2 - t1) * (dial - m1) / (m2 - m1)) * 10) / 10;
    }
  }
  return null;
}

function resampleScale(rawScale, step, targetMax = null) {
  const base = normalizeScale(rawScale);
  const cleanStep = Math.max(0.1, Math.min(1, Number(step) || 0.5));
  const maxMark = Math.max(1, Math.min(24, Math.round(targetMax ?? scaleMaxMark(base))));
  const marks = [];
  let cur = 1;
  while (cur < maxMark - 1e-6) {
    marks.push(Math.round(cur * 100) / 100);
    cur = Math.round((cur + cleanStep) * 10000) / 10000;
  }
  marks.push(maxMark);
  return marks.map((mark) => [mark, interpolateWater(base, mark)]);
}

function serializeScale(rows) {
  const plainIntegers = rows.every(([mark], index) => Math.abs(mark - (index + 1)) < 1e-6);
  return rows.map(([mark, temp]) => {
    const t = temp == null ? "-" : String(temp);
    return plainIntegers ? t : `${mark}=${t}`;
  }).join(";");
}

class HeatDialPanel extends HTMLElement {
  #hass;
  #config;
  #tab = "overview";
  #signature;
  #history = null;
  #plots = [];
  #request = 0;
  #dialBusy = false;

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.observer = new ResizeObserver(() => this.#drawPlots());
  }

  connectedCallback() {
    this.observer.observe(this);
    this.#update();
  }

  disconnectedCallback() {
    this.observer.disconnect();
    this.#request += 1;
  }

  set hass(value) {
    this.#hass = value;
    this.#update();
  }

  set panel(value) {
    this.#config = value.config;
    this.#signature = undefined;
    this.#update();
  }

  get #locale() {
    return this.#hass.language?.toLowerCase().startsWith("ru") ? "ru" : "en";
  }

  get #t() {
    return text[this.#locale];
  }

  get #state() {
    return this.#hass.states[this.#config.entities.recommendation];
  }

  get #dialState() {
    return this.#hass.states[this.#config.dial];
  }

  #num(value, maxDigits = 2) {
    return value == null ? "—" : new Intl.NumberFormat(this.#locale, { maximumFractionDigits: maxDigits }).format(value);
  }

  #temp(value) {
    return value == null ? "—" : `${this.#num(value, 1)} °C`;
  }

  #tempFixed(value) {
    if (value == null) return "—";
    return `${new Intl.NumberFormat(this.#locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value)} °C`;
  }

  #name(id) {
    if (!id) return "—";
    const state = this.#hass.states[id];
    return state ? (this.#hass.formatEntityName?.(state) || state.attributes.friendly_name || id) : id;
  }

  #roomName(id) {
    const raw = this.#name(id);
    if (!raw || raw === "—") return raw;
    let short = raw
      .replace(/^(?:датчик\s+температуры|термометр|temperature\s+sensor)\s+/i, "")
      .replace(/\s+(?:температура|temperature)$/i, "")
      .trim();
    if (!short) short = raw;
    return short.charAt(0).toLocaleUpperCase(this.#locale) + short.slice(1);
  }

  #time(timestamp) {
    return new Intl.DateTimeFormat(this.#locale, {
      hour: "2-digit", minute: "2-digit", timeZone: this.#hass.config?.time_zone,
    }).format(timestamp);
  }

  #localTime() {
    const parts = new Intl.DateTimeFormat("en-GB", {
      hour: "numeric", minute: "numeric", hourCycle: "h23", timeZone: this.#hass.config?.time_zone,
    }).formatToParts(new Date());
    return {
      hour: Number(parts.find((p) => p.type === "hour")?.value ?? 0),
      minute: Number(parts.find((p) => p.type === "minute")?.value ?? 0),
    };
  }

  #localHour() {
    return this.#localTime().hour;
  }

  #isDay() {
    const hour = this.#localHour();
    const { day_start, day_end } = this.#config.settings;
    return day_start <= hour && hour < day_end;
  }

  #update() {
    if (!this.isConnected || !this.#config || !this.#hass) return;
    const current = this.#state;
    const dialState = this.#dialState;
    const weatherState = this.#config.weather ? this.#hass.states[this.#config.weather] : null;
    const roomStates = Object.keys(this.#config.room_weights).map((key) => this.#hass.states[key]);
    const signature = [this.#locale, current, dialState, weatherState, this.#config, this.#isDay(), ...roomStates];
    const old = this.#signature;
    const rebuild = !old || signature[0] !== old[0] || signature[4] !== old[4];
    if (rebuild) this.#renderFrame();
    const editingDial = this.shadowRoot.activeElement?.matches?.("[data-dial-input]");
    if (rebuild || (this.#tab === "overview" && !editingDial && signature.some((value, index) => value !== old[index]))) {
      this.#renderTab();
    }
    if (this.#tab === "settings") this.#updateDialPreview();
    this.#signature = signature;
  }

  #renderFrame() {
    const t = this.#t;
    this.shadowRoot.innerHTML = `<style>${styles}</style>
      <main class="wrap">
        <header>
          <div class="brand"><span class="brand-icon" aria-hidden="true">${KNOB_SVG}</span><h1>HeatDial</h1></div>
          <a href="${INTEGRATION}">${t.back}</a>
        </header>
        <nav aria-label="HeatDial">${["overview", "history", "settings"].map((key) =>
          `<button data-tab="${key}" type="button" aria-pressed="${this.#tab === key}">${t[key]}</button>`
        ).join("")}</nav>
        <div id="page"></div>
      </main>`;
    this.shadowRoot.querySelector("nav").addEventListener("click", (event) => {
      const tab = event.target.dataset.tab;
      if (!tab || tab === this.#tab) return;
      this.#tab = tab;
      for (const button of this.shadowRoot.querySelectorAll("nav button")) {
        button.setAttribute("aria-pressed", String(button.dataset.tab === tab));
      }
      this.#renderTab();
    });
  }

  #renderTab() {
    this.#plots = [];
    const page = this.shadowRoot.getElementById("page");
    if (this.#tab === "overview") this.#overview(page);
    if (this.#tab === "history") this.#historyTab(page);
    if (this.#tab === "settings") this.#settings(page);
  }

  #overview(page) {
    const config = this.#config;
    const t = this.#t;
    const state = this.#state;
    const attrs = state?.attributes ?? {};
    const rec = numeric(attrs.recommended_dial);
    const liveDial = numeric(this.#dialState?.state);
    const current = liveDial ?? numeric(attrs.current_dial);
    const maxDial = config.settings.max_dial ?? scaleMaxMark(config.dial_scale);
    const dialStep = config.settings.dial_step ?? 0.5;
    const action = rec != null && ["hold", "raise", "lower"].includes(state?.state) ? state.state : "wait";
    const headline = attrs.reason === "boiler_off" && action === "hold"
      ? t.boilerOffHeadline
      : t[action].replace("{dial}", this.#num(rec));
    const reason = t.reasons[attrs.reason];
    const reasonChange = attrs.reason_room_change_2h_c ?? attrs.reason_room_change_4h_c;
    const detail = attrs.reason_room
      ? `${this.#roomName(attrs.reason_room)} · ${this.#tempFixed(attrs.reason_room_temperature_c)}${
        reasonChange != null ? ` (${reasonChange > 0 ? "+" : ""}${this.#temp(reasonChange)})` : ""
      }`
      : "";
    const waterNow = interpolateWater(config.dial_scale, current);
    const waterRec = interpolateWater(config.dial_scale, rec);
    const currentSub = current === 0 ? t.dialOff : waterNow != null ? `≈ ${this.#temp(waterNow)}` : "";
    const recSub = rec === 0 ? t.dialOff : waterRec != null ? `≈ ${this.#temp(waterRec)}` : "";
    const canWrite = Boolean(config.dial_writable);
    const showApply = canWrite && (action === "raise" || action === "lower") && rec != null && rec !== current;

    const marks = [];
    if (dialStep === 0.5 && maxDial <= 6) {
      marks.push(0);
      for (let m = 1; m <= maxDial; m = Math.round((m + 0.5) * 10) / 10) marks.push(m);
    } else if (maxDial <= 10) {
      for (let m = 0; m <= maxDial; m += 1) marks.push(m);
    }

    const rooms = Object.entries(config.room_weights);
    const deltas = attrs.room_changes_2h_c ?? {};
    const day = this.#isDay();
    const { day_min, day_max, night_min } = config.settings;
    const minimum = day ? day_min : night_min;
    const settlingPill = attrs.settling_until
      ? `<span>${t.settlingUntil.replace("{time}", this.#time(new Date(attrs.settling_until)))}</span>`
      : "";

    page.innerHTML = `<div class="layout overview">
      <section class="block main" data-advice="${action}">
        <div class="main-head">
          <p class="label">${t.decision}</p>
          <div class="mode">
            <span class="${config.shadow_mode ? "" : "pill-live"}">${config.shadow_mode ? t.shadow : t.notices}</span>
            ${attrs.would_notify ? `<span class="pill-accent">${t.wouldNotify}</span>` : ""}
            ${settlingPill}
            ${state?.last_updated ? `<span>${t.updated} ${this.#time(new Date(state.last_updated))}</span>` : ""}
          </div>
        </div>
        <h2 class="headline">${escape(headline)}</h2>
        ${reason ? `<p class="reason-line">${escape(reason)}</p>` : ""}
        ${detail ? `<p class="detail-chip">${escape(detail)}</p>` : ""}
        ${showApply ? `<button type="button" class="apply-cta" data-apply-dial="${rec}">✓ ${escape(t.applyAdvice.replace("{dial}", this.#num(rec)))}${waterRec != null ? ` (≈ ${this.#temp(waterRec)})` : ""}</button>` : ""}

        <div class="dial-widget">
          <div class="dial-widget-head">
            <div class="dial-widget-title">
              <span class="dial-knob-badge" aria-hidden="true">${KNOB_SVG}</span>
              <div>
                <strong>${t.current}</strong>
                <small>${escape(currentSub || (canWrite ? "" : t.dialReadOnly))}</small>
              </div>
            </div>
            <div class="dial-rec-pill">
              <span>${t.recommended}</span>
              <strong>${this.#num(rec)}${recSub ? ` <small>${escape(recSub)}</small>` : ""}</strong>
            </div>
          </div>

          <div class="dial-bar">
            <button type="button" data-dial-delta="-${dialStep}" aria-label="${escape(`${t.decrease} · ${t.current}`)}" ${!canWrite || (current != null && current <= 0) ? "disabled" : ""}>−</button>
            <input type="text" inputmode="decimal" data-dial-input aria-label="${escape(t.current)}"
              value="${current != null ? escape(String(current)) : ""}" placeholder="—" ${canWrite ? "" : "readonly"}>
            <button type="button" data-dial-delta="${dialStep}" aria-label="${escape(`${t.increase} · ${t.current}`)}" ${!canWrite || (current != null && current >= maxDial) ? "disabled" : ""}>+</button>
          </div>

          ${marks.length && canWrite ? `<div class="dial-marks" role="group" aria-label="${escape(t.current)}">${marks.map((mark) =>
            `<button type="button" class="${Number.isInteger(mark) ? "" : "sub-mark"}" data-dial-set="${mark}" data-active="${current != null && Math.abs(current - mark) < 1e-6}" data-recommended="${rec != null && Math.abs(rec - mark) < 1e-6}">${mark === 0 ? t.dialOffShort : this.#num(mark)}</button>`
          ).join("")}</div>` : ""}

          <div class="dial-foot">
            <span>${escape(canWrite ? t.dialHint : t.dialReadOnly)}</span>
            <span data-dial-status role="status"></span>
          </div>
        </div>
      </section>

      ${this.#weatherCard(attrs)}

      <section class="rooms">
        <div class="room-heading">
          <h2>${t.rooms}</h2>
          <p class="description">${day ? t.day : t.nightComfort}: ${this.#temp(minimum)} – ${this.#temp(day_max)}</p>
        </div>
        <div class="room-list">${rooms.map(([id, weight]) =>
          this.#roomCard(id, weight, this.#liveRoomTemperature(id), deltas[id] ?? null, minimum, day_max, attrs.reason_room === id)
        ).join("")}</div>
      </section>
    </div>`;

    if (canWrite) this.#bindDialControls(page, maxDial);
  }

  #weatherCard(attrs) {
    const t = this.#t;
    const config = this.#config;
    const tuning = config.tuning ?? {};
    const weatherEntity = config.weather ? this.#hass.states[config.weather] : null;
    const wAttrs = weatherEntity?.attributes ?? {};
    const condCode = weatherEntity?.state;
    const condLabel = condCode ? (t.conditions?.[condCode] ?? null) : null;
    const { hour, minute } = this.#localTime();
    const { day_start, evening_from, day_end } = config.settings;
    const fHours = tuning.forecast_hours ?? 8;
    const isDayWindow = day_start <= hour && hour < evening_from && (hour * 60 + minute + fHours * 60 < day_end * 60);
    const windowLabel = isDayWindow
      ? t.windowHours.replace("{hours}", String(fHours))
      : t.windowUntil.replace("{hour}", String(day_start).padStart(2, "0"));

    const outdoor = numeric(attrs.outdoor_temperature_c);
    const provider = numeric(attrs.weather_provider_temperature_c);
    const trend4h = numeric(attrs.outdoor_change_4h_c);
    const low = numeric(attrs.forecast_sustained_low_c);
    const end = numeric(attrs.forecast_end_c);
    const offset = outdoor != null && provider != null ? Math.round((outdoor - provider) * 10) / 10 : null;
    const coolingLimit = tuning.outdoor_cooling_degrees ?? 2;
    const strongLimit = tuning.strong_cooling_degrees ?? 6;

    let trendBadge = "";
    if (trend4h != null) {
      const dir = trend4h >= 0.3 ? "up" : trend4h <= -0.3 ? "down" : "flat";
      const arrow = dir === "up" ? "↗" : dir === "down" ? "↘" : "→";
      const sign = trend4h > 0 ? "+" : "";
      trendBadge = `<span class="room-trend" data-dir="${dir}">${arrow} ${sign}${this.#num(trend4h, 1)}° / ${t.trend4h}</span>`;
    }

    const deltaChip = (target) => {
      if (outdoor == null || target == null) return "";
      const diff = Math.round((target - outdoor) * 10) / 10;
      if (Math.abs(diff) < 0.2) return "";
      const tone = diff <= -coolingLimit ? "cool" : diff >= 1 ? "warm" : "flat";
      return `<span class="weather-delta" data-tone="${tone}">${diff > 0 ? "+" : ""}${this.#num(diff, 1)}°</span>`;
    };

    const rows = [];
    if (low != null) rows.push([t.low, `${this.#temp(low)}${deltaChip(low)}`]);
    if (end != null) rows.push([t.end, `${this.#temp(end)}${deltaChip(end)}`]);
    const wind = numeric(wAttrs.wind_speed);
    if (wind != null) {
      const unit = wAttrs.wind_speed_unit ?? "";
      rows.push([t.wind, `${this.#num(wind, 1)}${unit ? ` ${escape(unit)}` : ""}`]);
    }
    const humidity = numeric(wAttrs.humidity);
    if (humidity != null) rows.push([t.humidity, `${this.#num(humidity, 0)}%`]);

    const drop = outdoor != null && low != null ? Math.round((outdoor - low) * 10) / 10 : null;
    let verdictTone = "flat";
    let verdictText = t.weatherStable;
    if (low == null) {
      verdictText = t.noForecast;
    } else if (drop != null && drop >= strongLimit) {
      verdictTone = "strong";
      verdictText = t.weatherStrongCold.replace("{drop}", `−${this.#temp(drop)}`);
    } else if ((drop != null && drop >= coolingLimit) || (trend4h != null && trend4h <= -coolingLimit)) {
      verdictTone = "cool";
      const worst = Math.max(drop ?? 0, trend4h != null ? -trend4h : 0);
      verdictText = t.weatherCooling.replace("{drop}", `−${this.#temp(worst)}`);
    } else if (trend4h != null && trend4h >= 1.5) {
      verdictTone = "warm";
      verdictText = t.weatherWarming.replace("{trend}", `+${this.#temp(trend4h)}`);
    }

    return `<section class="block weather">
      <div class="weather-head">
        <p class="label">${t.outside}</p>
        <div class="weather-badges">
          ${condLabel ? `<span>${escape(condLabel)}</span>` : ""}
          <span>${escape(windowLabel)}</span>
        </div>
      </div>
      <div class="weather-hero">
        <div class="weather-now">
          <div>
            <strong>${this.#temp(outdoor)}</strong>
            <p class="description">${t.outdoor}</p>
          </div>
          ${trendBadge}
        </div>
        ${provider != null ? `<div class="weather-compare">
          <span>${t.providerNow}: <b>${this.#temp(provider)}</b></span>
          ${offset != null && Math.abs(offset) >= 0.1
            ? `<span class="weather-offset">${t.biasLabel}: ${offset > 0 ? "+" : ""}${this.#temp(offset)}</span>`
            : ""}
        </div>` : ""}
      </div>
      ${rows.length ? `<dl class="weather-rows">${rows.map(([label, value]) =>
        `<div><dt>${escape(label)}</dt><dd>${value}</dd></div>`
      ).join("")}</dl>` : ""}
      <div class="weather-verdict" data-tone="${verdictTone}">${escape(verdictText)}</div>
    </section>`;
  }

  #bindDialControls(page, maxDial) {
    const input = page.querySelector("[data-dial-input]");
    const status = page.querySelector("[data-dial-status]");
    const commit = async (targetValue) => {
      if (this.#dialBusy) return;
      const parsed = numeric(targetValue);
      if (parsed == null) return;
      const clamped = Math.round(Math.max(0, Math.min(maxDial, parsed)) * 100) / 100;
      input.value = String(clamped);
      this.#dialBusy = true;
      if (status) {
        status.classList.remove("error");
        status.textContent = this.#t.dialSaving;
      }
      const entityId = this.#config.dial;
      const domain = entityId.split(".")[0];
      try {
        await this.#hass.callService(domain, "set_value", { entity_id: entityId, value: clamped });
        if (status) status.textContent = "";
      } catch {
        if (status) {
          status.classList.add("error");
          status.textContent = this.#t.dialError;
        }
      } finally {
        this.#dialBusy = false;
      }
    };

    for (const button of page.querySelectorAll("[data-dial-delta]")) {
      button.addEventListener("click", () => {
        const base = numeric(input.value) ?? numeric(this.#dialState?.state) ?? 0;
        const delta = Number(button.dataset.dialDelta);
        commit(base + delta);
      });
    }
    for (const button of page.querySelectorAll("[data-dial-set]")) {
      button.addEventListener("click", () => commit(Number(button.dataset.dialSet)));
    }
    const applyBtn = page.querySelector("[data-apply-dial]");
    if (applyBtn) {
      applyBtn.addEventListener("click", () => commit(Number(applyBtn.dataset.applyDial)));
    }
    input?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        input.blur();
      }
    });
    input?.addEventListener("change", () => {
      const parsed = numeric(input.value);
      if (parsed != null) commit(parsed);
    });
  }

  #liveRoomTemperature(id) {
    const state = this.#hass.states[id];
    if (!state) return null;
    const stamp = Date.parse(state.last_reported ?? state.last_updated);
    if (Number.isFinite(stamp) && Date.now() - stamp > MAX_ROOM_AGE) return null;
    return toCelsius(numeric(state.state), state.attributes.unit_of_measurement);
  }

  #roomCard(id, weight, value, delta, minimum, maximum, highlight) {
    const t = this.#t;
    const status = value === null ? "missing" : value < minimum ? "cool" : value > maximum ? "warm" : "comfort";
    const span = maximum - minimum + 4;
    const edge = 200 / span;
    const position = value === null ? 0 : Math.max(0, Math.min(100, (value - minimum + 2) / span * 100));
    const quality = status === "cool" ? t.belowComfort : status === "warm" ? t.aboveComfort
      : status === "comfort" ? t.inComfort : t.noRoomReading;
    const weightLabel = weight === 0 ? t.roomMonitor
      : `${t.weight} ${new Intl.NumberFormat(this.#locale).format(weight)}`;
    let trendHtml = "";
    if (delta != null && Number.isFinite(delta)) {
      const dir = delta >= 0.15 ? "up" : delta <= -0.15 ? "down" : "flat";
      const arrow = dir === "up" ? "↗" : dir === "down" ? "↘" : "→";
      const sign = delta > 0 ? "+" : "";
      const formatted = new Intl.NumberFormat(this.#locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(delta);
      trendHtml = `<span class="room-trend" data-dir="${dir}" title="${escape(t.trend2h)}">${arrow} ${sign}${formatted}° / ${t.trend2h}</span>`;
    }
    const fullName = this.#name(id);
    const shortName = this.#roomName(id);
    return `<article class="block room-card" data-comfort="${status}" data-monitor="${weight === 0}" data-highlight="${highlight}">
      <div class="room-card-title">
        <h3 title="${escape(fullName)}">${escape(shortName)}</h3>
        <small>${weightLabel}</small>
      </div>
      <div class="room-body">
        <div class="room-reading">
          <div class="temperature">${this.#tempFixed(value)}</div>
          ${trendHtml}
        </div>
        <div class="comfort-track" style="--edge:${edge}%;--position:${position}%" aria-hidden="true">
          ${value === null ? "" : "<i></i>"}
        </div>
        <p class="room-status">${quality}</p>
      </div>
    </article>`;
  }

  #historyTab(page) {
    const t = this.#t;
    let hours = this.#history?.hours ?? 24;
    page.innerHTML = `<div class="tools history-tools">
      <div class="history-period" role="group" aria-label="${t.period}">
        ${HISTORY_HOURS.map((value) => `<button type="button" data-hours="${value}" aria-pressed="${hours === value}">${t[`last${value}`]}</button>`).join("")}
      </div>
      <button type="button" data-refresh>${t.refresh}</button>
    </div><div class="plots" aria-live="polite"></div>`;
    const load = () => this.#loadHistory(hours, page.querySelector(".plots"));
    const choices = page.querySelectorAll("[data-hours]");
    for (const button of choices) button.addEventListener("click", () => {
      hours = Number(button.dataset.hours);
      for (const option of choices) option.setAttribute("aria-pressed", String(option === button));
      load();
    });
    page.querySelector("[data-refresh]").addEventListener("click", load);
    load();
  }

  async #loadHistory(hours, plots) {
    const request = ++this.#request;
    this.#plots = [];
    plots.textContent = this.#t.loading;
    const { room_weights, dial, outdoor, entities, settings } = this.#config;
    const rooms = Object.keys(room_weights);
    const ids = [...new Set([
      ...rooms, dial, outdoor, entities.recommended_dial, entities.recommendation, entities.reason,
    ].filter(Boolean))];
    const end = Date.now();
    const start = end - hours * HOUR_MS;
    try {
      const data = await this.#hass.callWS({
        type: "history/history_during_period", start_time: new Date(start).toISOString(),
        end_time: new Date(end).toISOString(), entity_ids: ids,
        minimal_response: true, no_attributes: true,
      });
      if (request !== this.#request || !plots.isConnected) return;
      this.#history = { hours };
      const t = this.#t;
      const series = (id, label, isTemperature) => ({
        label, data: (data[id] ?? []).map((row) => {
          const ts = (row.lc ?? row.lu) * 1000;
          const value = numeric(row.s);
          return [ts, isTemperature ? toCelsius(value, this.#hass.states[id]?.attributes.unit_of_measurement) : value];
        }).filter(([ts]) => Number.isFinite(ts)),
      });
      const charts = [
        {
          label: t.roomChart, lines: rooms.map((id) => series(id, this.#name(id), true)),
          step: false, unit: "°C", band: [settings.day_min, settings.day_max],
        },
        { label: t.outdoor, lines: [series(outdoor, t.outdoor, true)], step: false, unit: "°C" },
        {
          label: t.dialChart, lines: [
            series(dial, t.current, false), series(entities.recommended_dial, t.recommended, false),
          ], step: true, unit: "",
        },
      ];
      plots.innerHTML = charts.map(({ label, lines, unit }, index) => {
        const hasValues = lines.some(({ data: points }) => points.some(([, value]) => value !== null));
        return `<section class="block history-card"><h2>${label}</h2>
          ${hasValues && unit ? `<small class="plot-unit">${unit}</small>` : ""}
          ${hasValues ? `<canvas data-plot="${index}" role="img" aria-label="${label}"></canvas><ul class="legend">${lines.map((line, i) =>
            `<li><i style="--series:var(${CHART_COLORS[i % CHART_COLORS.length]});border-top-style:${i % 2 ? "dashed" : "solid"}"></i>${escape(line.label)}${line.data.at(-1)?.[1] != null ? ` <strong>${unit === "°C" ? this.#temp(line.data.at(-1)[1]) : this.#num(line.data.at(-1)[1])}</strong>` : ""}</li>`
          ).join("")}</ul>` : `<p class="description">${t.noHistory}</p>`}
        </section>`;
      }).join("") + this.#decisionHistory(data[entities.recommendation] ?? [], data[entities.reason] ?? [], start, end);
      this.#plots = Array.from(plots.querySelectorAll("canvas"), (canvas) => ({
        canvas, start, end, ...charts[Number(canvas.dataset.plot)],
      }));
      this.#drawPlots();
    } catch {
      if (request === this.#request && plots.isConnected) plots.textContent = this.#t.historyError;
    }
  }

  #decisionHistory(actionRows, reasonRows, start, end) {
    const t = this.#t;
    const changes = actionRows.map((row) => ({ at: (row.lc ?? row.lu) * 1000, action: row.s }))
      .filter(({ at }) => Number.isFinite(at) && at < end);
    const reasons = reasonRows.map((row) => ({ at: (row.lc ?? row.lu) * 1000, reason: row.s }))
      .filter(({ at }) => Number.isFinite(at) && at < end);
    const reasonAt = (ts) => {
      let match = null;
      for (const item of reasons) {
        if (item.at <= ts + 2000) match = item.reason;
        else break;
      }
      return match;
    };
    const last = changes.slice(-12).reverse();
    const spans = changes.map(({ at, action }, index) => {
      const width = 100 * (Math.min(end, changes[index + 1]?.at ?? end) - Math.max(start, at)) / (end - start);
      return width > 0 ? `<i data-action="${["hold", "raise", "lower", "wait"].includes(action) ? action : "missing"}" style="width:${width}%"></i>` : "";
    }).join("");
    return `<section class="block history-card"><h2>${t.decisions}</h2>
      ${last.length ? `<div class="decision-track" aria-hidden="true">${spans}</div>
        <ol class="decision-list">${last.map(({ at, action }) => {
          const reasonCode = reasonAt(at);
          const reasonText = reasonCode ? (t.reasons[reasonCode] ?? reasonCode) : "";
          return `<li>
            <time datetime="${new Date(at).toISOString()}">${this.#historyDateTime(at, end - start)}</time>
            <span class="decision-badge" data-action="${escape(action)}">${t.actions[action] ?? t.noRoomReading}</span>
            <span class="decision-reason">${escape(reasonText)}</span>
          </li>`;
        }).join("")}</ol>`
        : `<p class="description">${t.noHistory}</p>`}</section>`;
  }

  #historyDate(ts, span) {
    if (span <= 24 * HOUR_MS) return this.#time(ts);
    return new Intl.DateTimeFormat(this.#locale, {
      day: "numeric", month: "short", timeZone: this.#hass.config?.time_zone,
    }).format(ts);
  }

  #historyDateTime(ts, span) {
    if (span <= 24 * HOUR_MS) return this.#time(ts);
    return new Intl.DateTimeFormat(this.#locale, {
      day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: this.#hass.config?.time_zone,
    }).format(ts);
  }

  #drawPlots() {
    for (const { canvas, lines, start, end, step, band } of this.#plots) {
      const width = canvas.clientWidth;
      if (!width || !canvas.isConnected) continue;
      const height = canvas.clientHeight;
      const scale = window.devicePixelRatio || 1;
      canvas.width = width * scale;
      canvas.height = height * scale;
      const ctx = canvas.getContext("2d");
      ctx.scale(scale, scale);
      ctx.font = "12px system-ui";
      const css = getComputedStyle(canvas);
      const x = (ts) => 39 + (width - 50) * (Math.min(end, Math.max(start, ts)) - start) / (end - start);
      let low = Infinity, high = -Infinity;
      let hasFractional = false;
      for (const { data } of lines) for (const [, value] of data) {
        if (value === null) continue;
        low = Math.min(low, value);
        high = Math.max(high, value);
        if (!Number.isInteger(value)) hasFractional = true;
      }
      if (band) {
        low = Math.min(low, band[0]);
        high = Math.max(high, band[1]);
      }
      const bottom = step ? 0 : Math.floor(low);
      const top = step ? Math.max(3, Math.ceil(high)) : Math.max(bottom + 1, Math.ceil(high));
      const y = (v) => 12 + (height - 42) * (top - v) / (top - bottom);

      if (band) {
        ctx.fillStyle = "rgba(64, 152, 98, 0.12)";
        const yTop = y(Math.min(top, band[1]));
        const yBot = y(Math.max(bottom, band[0]));
        ctx.fillRect(x(start), yTop, x(end) - x(start), Math.max(0, yBot - yTop));
      }

      const ticks = Math.min(step ? top : 4, 6);
      ctx.strokeStyle = css.getPropertyValue("--divider-color").trim() || "#606060";
      ctx.fillStyle = css.getPropertyValue("--secondary-text-color").trim() || "#888";
      ctx.textAlign = "left";
      for (let i = 0; i <= ticks; i += 1) {
        const raw = bottom + (top - bottom) * i / ticks;
        const value = step && !hasFractional ? Math.round(raw) : raw;
        ctx.beginPath();
        ctx.moveTo(x(start), y(value));
        ctx.lineTo(x(end), y(value));
        ctx.stroke();
        ctx.fillText(step && Number.isInteger(value) ? String(value) : value.toFixed(1), 1, y(value) + 4);
      }
      ctx.textAlign = "center";
      for (let i = 1; i <= 3; i += 1) {
        const ts = start + (end - start) * i / 4;
        ctx.fillText(this.#historyDate(ts, end - start), x(ts), height - 6);
      }
      lines.forEach(({ data }, i) => {
        ctx.strokeStyle = css.getPropertyValue(CHART_COLORS[i % CHART_COLORS.length]).trim() || "#888";
        ctx.lineWidth = 2;
        ctx.setLineDash(i % 2 ? [5, 3] : []);
        ctx.beginPath();
        let previous = null;
        for (const [ts, value] of data) {
          if (value === null) {
            if (step && previous !== null) ctx.lineTo(x(ts), y(previous));
            previous = null;
          } else if (previous === null) {
            ctx.moveTo(x(ts), y(value));
            previous = value;
          } else {
            if (step) ctx.lineTo(x(ts), y(previous));
            ctx.lineTo(x(ts), y(value));
            previous = value;
          }
        }
        if (previous !== null) ctx.lineTo(x(end), y(previous));
        ctx.stroke();
      });
    }
  }

  #settings(page) {
    const t = this.#t;
    const config = this.#config;
    const states = Object.entries(this.#hass.states);
    const temperatures = states.filter(([, state]) => state.attributes.device_class === "temperature")
      .map(([id]) => id).filter((id) => id.startsWith("sensor."));
    const builtinId = config.builtin_dial_entity;
    const dialIds = states.filter(([id, state]) => id !== builtinId && (
      /^(input_number|number)\./.test(id) || (id.startsWith("sensor.") && numeric(state.state) !== null)
    )).map(([id]) => id);
    const weatherIds = Object.keys(this.#hass.states).filter((id) => id.startsWith("weather."));
    const ordered = (ids, saved) => [...new Set([...ids, ...saved].filter(Boolean))].sort(
      (left, right) => this.#name(left).localeCompare(this.#name(right), this.#locale)
    );
    const configuredDial = config.uses_builtin_dial ? "" : (config.configured_dial || config.dial || "");
    const dialSelect = `<label>${t.dialSource}
      <select name="dial">
        <option value="" ${configuredDial === "" ? "selected" : ""}>${escape(t.builtinDial)}</option>
        ${ordered(dialIds, [configuredDial]).map((id) =>
          `<option value="${escape(id)}" ${configuredDial === id ? "selected" : ""}>${escape(this.#name(id))}</option>`
        ).join("")}
      </select></label>`;
    const select = (key, label, ids, saved, optional = false) => `<label>${label}
      <select name="${key}" ${optional ? "" : "required"}>
        <option value="" ${optional ? "" : "disabled"}>—</option>
        ${ordered(ids, [saved]).map((id) =>
          `<option value="${escape(id)}" ${saved === id ? "selected" : ""}>${escape(this.#name(id))}</option>`
        ).join("")}
      </select></label>`;
    const rows = (keys, temperature) => keys.map((key) => `<div class="setting-row">
      <label for="heatdial-${key}">${t[key]}</label>
      ${this.#stepper(`<input type="number" id="heatdial-${key}" name="${key}" value="${escape(config.settings[key])}"
        min="${temperature ? 10 : 0}" max="${temperature ? 35 : 24}"
        step="${temperature ? 0.5 : 1}" required>`, t[key], temperature ? 0.5 : 1)}
    </div>`).join("");
    const currentStep = config.settings.dial_step ?? 0.5;

    page.innerHTML = `<form class="settings-grid">
      <div class="settings-column">
        <section class="block"><h2>${t.comfortTitle}</h2>${rows(COMFORT_FIELDS, true)}</section>
        <section class="block"><h2>${t.scheduleTitle}</h2>${rows(SCHEDULE_FIELDS, false)}</section>
        <section class="block"><h2>${t.modeTitle}</h2>
          <label class="checkbox"><input type="checkbox" name="shadow_mode" ${config.shadow_mode ? "checked" : ""}>${t.shadowMode}</label>
        </section>
      </div>
      <div class="settings-column">
        <section class="block"><h2>${t.inputs}</h2>
          <div class="source-fields">
            ${dialSelect}
            <div class="source-preview"><span>${t.current}</span><output data-dial-preview>—</output></div>
            ${select("outdoor", t.outdoor, temperatures, config.outdoor)}
            ${select("weather", t.weatherSource, weatherIds, config.weather, true)}
          </div>
        </section>
        <section class="block"><h2>${t.roomSettings}</h2>
          <p class="description">${t.weightHelp}</p>
          <div class="selected-rooms"></div>
          <label class="room-search">${t.addRoom}
            <input type="search" autocomplete="off" placeholder="${t.searchRoom}"></label>
          <div class="room-results" aria-live="polite"></div>
        </section>
      </div>
      <div class="settings-column">
        <section class="block"><h2>${t.scale}</h2>
          <div class="setting-row">
            <label for="heatdial-dial_step">${t.dial_step}</label>
            ${this.#stepper(`<input type="number" id="heatdial-dial_step" name="dial_step" value="${escape(currentStep)}"
              min="0.1" max="1" step="any" required>`, t.dial_step, 0.25)}
          </div>
          <div class="step-presets" role="group" aria-label="${escape(t.dial_step)}">
            ${DIAL_STEP_PRESETS.map((preset) =>
              `<button type="button" data-step-preset="${preset}" aria-pressed="${Math.abs(currentStep - preset) < 1e-6}">${this.#num(preset)}</button>`
            ).join("")}
          </div>
          <p class="description" style="margin-top:8px">${t.dialStepHelp}</p>
          <p class="description" style="margin-top:10px">${t.scaleHelp}</p>
          <table><thead><tr><th scope="col">${t.dialStep}</th><th scope="col">${t.water}</th></tr></thead>
            <tbody id="scale-rows"></tbody></table>
          <div class="tools">
            <button type="button" data-scale="add">${t.addStep}</button>
            <button type="button" data-scale="remove">${t.removeStep}</button>
          </div>
        </section>
      </div>
      ${this.#advancedSettings(config)}
      <div class="save-row"><button type="submit">${t.save}</button><span role="status"></span></div>
    </form>`;

    const form = page.querySelector("form");
    this.#editRooms(form, temperatures);
    const table = form.querySelector("#scale-rows");
    const stepInput = form.querySelector("#heatdial-dial_step");
    let scaleRows = resampleScale(config.dial_scale, currentStep);
    const readScaleRows = () => Array.from(table.querySelectorAll("input"), (input) => [
      Number(input.dataset.mark), numeric(input.value),
    ]);
    const renderScale = (rows) => {
      scaleRows = rows;
      const topMark = scaleMaxMark(rows);
      table.innerHTML = rows.map(([mark, value]) => `<tr class="${Number.isInteger(mark) ? "" : "sub-mark"}">
        <th scope="row">${this.#num(mark)}</th>
        <td><input type="number" name="scale_row" data-mark="${escape(mark)}" min="0.1" max="100" step="any"
          aria-label="${t.water}, ${t.dialStep} ${this.#num(mark)}" value="${value == null ? "" : escape(value)}"></td>
      </tr>`).join("");
      form.querySelector('[data-scale="remove"]').disabled = topMark <= 1;
      form.querySelector('[data-scale="add"]').disabled = topMark >= 24;
    };
    renderScale(scaleRows);
    for (const button of form.querySelectorAll("[data-scale]")) {
      button.addEventListener("click", () => {
        const currentRows = readScaleRows();
        const step = numeric(stepInput.value) ?? 0.5;
        const topMark = scaleMaxMark(currentRows);
        const nextMax = button.dataset.scale === "add" ? Math.min(24, topMark + 1) : Math.max(1, topMark - 1);
        renderScale(resampleScale(currentRows, step, nextMax));
      });
    }
    const syncPresets = (recalc = false) => {
      const val = numeric(stepInput.value);
      for (const btn of form.querySelectorAll("[data-step-preset]")) {
        btn.setAttribute("aria-pressed", String(val != null && Math.abs(val - Number(btn.dataset.stepPreset)) < 1e-6));
      }
      if (recalc && val != null && val >= 0.1 && val <= 1) {
        renderScale(resampleScale(readScaleRows(), val));
      }
    };
    for (const btn of form.querySelectorAll("[data-step-preset]")) {
      btn.addEventListener("click", () => {
        stepInput.value = btn.dataset.stepPreset;
        syncPresets(true);
      });
    }
    stepInput.addEventListener("input", () => syncPresets(false));
    stepInput.addEventListener("change", () => syncPresets(true));

    const resetBtn = form.querySelector("[data-reset-tuning]");
    if (resetBtn && config.tuning_defaults) {
      resetBtn.addEventListener("click", () => {
        for (const [key, value] of Object.entries(config.tuning_defaults)) {
          const input = form.querySelector(`[name="${key}"]`);
          if (input) input.value = String(value);
        }
      });
    }

    form.addEventListener("click", (event) => {
      const button = event.target.closest("[data-step]");
      if (!button) return;
      const input = button.parentElement.querySelector("input");
      const next = (numeric(input.value) ?? 0) + Number(button.dataset.step);
      input.value = Math.max(Number(input.min), Math.min(Number(input.max), Number(next.toFixed(8))));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    form.addEventListener("submit", (event) => this.#save(event));
    form.querySelector('[name="dial"]').addEventListener("change", () => this.#updateDialPreview());
    this.#updateDialPreview();
  }

  #advancedSettings(config) {
    if (!config.tuning_limits) return "";
    const t = this.#t;
    return `<details class="block advanced-settings">
      <summary>${t.advancedTitle}</summary>
      <div class="advanced-head">
        <p class="description">${t.advancedHelp}</p>
        ${config.tuning_defaults ? `<button type="button" data-reset-tuning>${t.resetDefaults}</button>` : ""}
      </div>
      <div class="advanced-grid">${Object.entries(TUNING_GROUPS).map(([group, keys]) => `
        <section><h3>${t[group]}</h3>
          ${keys.filter((key) => config.tuning_limits[key]).map((key) => {
            const [min, max, step] = config.tuning_limits[key];
            return `<div class="setting-row">
              <label for="heatdial-${key}">${t[key]}</label>
              ${this.#stepper(`<input type="number" id="heatdial-${key}" name="${key}"
                value="${escape(config.tuning[key])}" min="${min}" max="${max}"
                step="${Number.isInteger(step) ? 1 : "any"}" required>`, t[key], step)}
            </div>`;
          }).join("")}
        </section>`).join("")}</div>
    </details>`;
  }

  #stepper(input, label, step) {
    const t = this.#t;
    return `<span class="stepper">
      <button type="button" data-step="-${step}" aria-label="${escape(`${t.decrease} · ${label}`)}">−</button>
      ${input}
      <button type="button" data-step="${step}" aria-label="${escape(`${t.increase} · ${label}`)}">+</button>
    </span>`;
  }

  #updateDialPreview() {
    const source = this.shadowRoot.querySelector('[name="dial"]');
    const preview = this.shadowRoot.querySelector("[data-dial-preview]");
    if (!source || !preview) return;
    const entityId = source.value || this.#config.builtin_dial_entity;
    const value = numeric(this.#hass.states[entityId]?.state);
    const display = this.#num(value);
    if (preview.textContent !== display) preview.textContent = display;
  }

  #editRooms(form, temperatures) {
    const t = this.#t;
    const selected = form.querySelector(".selected-rooms");
    const search = form.querySelector('input[type="search"]');
    const results = form.querySelector(".room-results");
    const add = (id, weight) => {
      const row = document.createElement("div");
      row.className = "selected-room";
      const name = this.#name(id);
      const label = `${t.weight} · ${name}`;
      row.innerHTML = `<span>${escape(name)}</span>
        ${this.#stepper(`<input aria-label="${escape(label)}" type="number" min="0" max="2" step="any" required
          name="room_weight" data-room="${escape(id)}" value="${weight}">`, label, 0.1)}
        <button type="button" data-remove-room aria-label="${escape(`${t.removeRoom} · ${name}`)}">${t.removeRoom}</button>`;
      row.querySelector("[data-remove-room]").addEventListener("click", () => {
        row.remove();
        updateResults();
        search.focus();
      });
      selected.append(row);
    };
    const updateResults = () => {
      const query = search.value.toLocaleLowerCase(this.#locale).trim();
      const existing = new Set(Array.from(selected.querySelectorAll("[data-room]"), (input) => input.dataset.room));
      const available = temperatures.filter((id) => !existing.has(id)
        && id !== form.elements.outdoor.value && id !== form.elements.dial.value);
      const matches = query ? available.filter((id) =>
        `${this.#name(id)} ${id}`.toLocaleLowerCase(this.#locale).includes(query)
      ).sort((a, b) => this.#name(a).localeCompare(this.#name(b), this.#locale)).slice(0, 8) : [];
      results.replaceChildren();
      if (!query) return;
      if (!matches.length) results.textContent = t.noRoomMatches;
      for (const id of matches) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = this.#name(id);
        button.addEventListener("click", () => {
          add(id, 1);
          search.value = "";
          updateResults();
          search.focus();
        });
        results.append(button);
      }
    };
    for (const [id, weight] of Object.entries(this.#config.room_weights)) add(id, weight);
    search.addEventListener("input", updateResults);
    search.addEventListener("keydown", (event) => {
      if (event.key === "Enter") event.preventDefault();
    });
    form.elements.outdoor.addEventListener("change", updateResults);
    form.elements.dial.addEventListener("change", updateResults);
  }

  async #save(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    const status = form.querySelector("[role=status]");
    const t = this.#t;
    const config = this.#config;
    button.disabled = true;
    status.classList.remove("error");
    status.textContent = t.saving;
    const formData = new FormData(form);
    const values = Object.fromEntries(FIELDS.map((key) => [key, numeric(formData.get(key))]));
    const tuning = Object.fromEntries(Object.keys(config.tuning_limits ?? {}).map((key) => [
      key, numeric(formData.get(key)),
    ]));
    const dialScale = Array.from(form.querySelectorAll('[name="scale_row"]'), (input) => [
      Number(input.dataset.mark), numeric(input.value),
    ]);
    const weights = Object.fromEntries(Array.from(form.querySelectorAll("[data-room]"), (input) => [
      input.dataset.room, numeric(input.value) ?? 0,
    ]));
    const positiveWeights = Object.values(weights).filter((w) => w > 0);
    const threshold = positiveWeights.length ? Math.min(1, Math.max(...positiveWeights)) : 1;
    const primaryRooms = Object.keys(weights).filter((key) => weights[key] >= threshold);
    const secondaryRooms = Object.keys(weights).filter((key) => weights[key] < threshold);
    const selectedDial = String(formData.get("dial") ?? "").trim();
    const selectedWeather = String(formData.get("weather") ?? "").trim();
    const data = {
      ...values, ...tuning, shadow_mode: formData.has("shadow_mode"),
      outdoor: formData.get("outdoor"), dial_scale: serializeScale(dialScale),
      primary_rooms: primaryRooms,
      secondary_rooms: secondaryRooms,
      room_weights: JSON.stringify(weights),
    };
    if (selectedDial) data.dial = selectedDial;
    if (selectedWeather) data.weather = selectedWeather;
    try {
      const flow = await this.#hass.callApi("POST", OPTIONS, { handler: config.entry_id });
      const result = await this.#hass.callApi("POST", `${OPTIONS}/${flow.flow_id}`, data);
      if (result.type !== "create_entry") {
        status.classList.add("error");
        status.textContent = t[result.errors?.base] ?? t.saveError;
        return;
      }
      const usesBuiltin = !selectedDial || selectedDial === config.builtin_dial_entity;
      const effectiveDial = usesBuiltin ? config.builtin_dial_entity : selectedDial;
      this.#config = {
        ...config, ...data,
        uses_builtin_dial: usesBuiltin,
        configured_dial: selectedDial,
        dial: effectiveDial,
        dial_writable: usesBuiltin || /^(input_number|number)\./.test(effectiveDial),
        weather: selectedWeather || null,
        settings: { ...values, max_dial: scaleMaxMark(dialScale) },
        tuning, dial_scale: dialScale, room_weights: weights,
      };
      status.textContent = t.saved;
    } catch {
      status.classList.add("error");
      status.textContent = t.saveError;
    } finally {
      button.disabled = false;
    }
  }
}

if (!customElements.get("heatdial-panel")) {
  customElements.define("heatdial-panel", HeatDialPanel);
}
