# HeatDial

[![CI](https://github.com/xatang/HeatDial/actions/workflows/ci.yml/badge.svg)](https://github.com/xatang/HeatDial/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/xatang/HeatDial)](https://github.com/xatang/HeatDial/releases/latest)

[Русский](README.ru.md)

HeatDial recommends when to adjust a manually operated boiler. It tracks room temperatures, outdoor weather, and your recorded boiler dial position (including intermediate values such as `2.5` and `0` for pilot/off), then suggests holding, raising, or lowering the dial.

## Installation

In Home Assistant, go to **Settings → Marketplace → Add from link**, enter `xatang/HeatDial`, and install the integration. Restart Home Assistant if prompted, then add **HeatDial** under **Settings → Devices & services**. Requires Home Assistant 2026.11 or later.

## Setup

- HeatDial includes a built-in dial control (`number.heatdial_dial`) right on the Overview page and as a native Home Assistant entity — no separate `input_number` helper is required. You can still select an external numeric helper in **Settings** if you prefer.
- Enter whole marks (`1`, `2`, `3`, …), intermediate positions (e.g. `2.5`), or `0` (off / pilot). Choose your preferred **Dial step size** (default `0.5`) to control the `+`/`−` increment and advice step.
- Select a local outdoor thermometer and, if available, a weather entity with an hourly forecast.
- Add room sensors in the **Settings** tab. A weight of 1 gives the standard response, values below 1 need longer cooling, and values above 1 respond sooner. A weight of 0 displays the room and excludes it from decisions.
- Set the day and night comfort limits, reduction hours, and evening check hours. Each row in the dial scale defines an integer mark; intermediate positions interpolate water temperature automatically.
- Leave **Shadow mode** enabled while comparing advice with observed temperatures. The default is on.

Place room thermometers at comparable heights, away from radiators, direct sunlight, and drafts.

## What a recommendation means

HeatDial watches for persistent room cooling, rapid daytime cooling toward the lower limit, and sustained overheating (skipping reductions if the warmest room is already cooling down). By default a step must remain indicated for 20 minutes, and after a recorded dial change HeatDial waits three hours for the rooms to respond. A sharp isolated room drop pauses advice to allow for ventilation. Brief sensor dropouts (up to 30 minutes by default) hold the last valid reading so temporary Wi-Fi glitches do not break trends.

During the evening check, outdoor cooling and sustained forecast conditions can trigger a recommendation ahead of overnight room cooling. HeatDial anchors near-term forecast temperatures to the outdoor thermometer and uses multiple hourly values to discount isolated spikes.

HeatDial reads up to five hours of existing Recorder history at setup, including for newly selected sensors, and refreshes immediately as sensors recover after a restart.

## HeatDial page

Open **HeatDial** from the Home Assistant sidebar or from **Settings → Devices & services → Integrations → HeatDial**. The page ships with the integration and uses your Home Assistant profile language (English or Russian).

- **Overview** includes the interactive boiler dial control (`−`, direct decimal input, `+`, quick mark buttons, and a one-click apply button for active advice), room comfort cards with 2-hour trends, and local vs. forecast weather comparison.
- **History** shows room temperatures (with comfort band shading), outdoor temperature, whole/fractional dial positions, and advice transitions with reasons for 24 hours, three days, or seven days.
- **Settings** changes the comfort range, schedule, dial source, dial step, rooms, boiler scale, and shadow mode. **Advanced settings** exposes all tuning thresholds with a one-click reset to defaults.

You can also add these entities to any dashboard:

- `number.heatdial_dial` — built-in boiler dial position control (`0` = off/pilot, supports intermediate values).
- `sensor.heatdial_recommendation` — action and evidence attributes (temperatures, 2h room deltas, interpolated water temperatures, local vs. provider weather, settling end time).
- `sensor.heatdial_recommended_dial` — position to keep or move to.
- `sensor.heatdial_reason` — translated reason for the current advice.

To send phone notifications, use the **Event received** trigger for `event.heatdial_adjustment` and add your mobile app notification action. The event data includes `event_type`, `from_dial`, `to_dial`, `reason`, `room`, and when available `from_water_c`, `to_water_c`, `room_temperature_c`, `outdoor_temperature_c`, and `forecast_sustained_low_c`. Disable Shadow mode to enable event delivery.

## Development & Releases

Run all unit, manifest, translation, JS syntax, and packaging checks (zero external dependencies; runs without Home Assistant):

```bash
python -B -m unittest discover -s tests -v
```

Build a local release archive and `SHA256SUMS.txt` into `dist/`:

```bash
python -B scripts/pack.py
```

To cut a release:
1. Update `version` in `custom_components/heatdial/manifest.json` and the `?v=` asset query strings in `custom_components/heatdial/panel.js` via a Pull Request to `main`.
2. After CI passes and the PR is merged, push a matching tag `vX.Y.Z` (`git tag vX.Y.Z && git push origin vX.Y.Z`).
3. GitHub Actions verifies the tag against `manifest.json`, runs all tests, packs `heatdial-vX.Y.Z.zip` + `SHA256SUMS.txt`, and publishes a GitHub Release automatically.
