"""Configure HeatDial using the HA UI."""

from collections.abc import Mapping
from dataclasses import asdict
from typing import Any

import probatio

from homeassistant import config_entries
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import selector

from .const import (
    BUILTIN_DIAL_ENTITY_ID, CONF_DIAL, CONF_DIAL_SCALE, CONF_DIAL_STEP, CONF_OUTDOOR,
    CONF_PRIMARY, CONF_ROOM_WEIGHTS, CONF_SECONDARY, CONF_SHADOW, CONF_WEATHER, DOMAIN,
)
from .engine import (
    TUNING_LIMITS, Settings, Tuning, dial_step_value, number, parse_scale, read_tuning,
    room_groups, room_weights, scale_max,
)

_DEFAULTS = {**asdict(Settings()), **asdict(Tuning()), CONF_DIAL: "", CONF_SECONDARY: [], CONF_SHADOW: True}
_DEFAULTS.pop("max_dial")
_TEMP = {"domain": "sensor", "device_class": "temperature"}


def _schema(current: Mapping[str, Any]) -> probatio.Schema:
    schema = {}
    for key, select, required in (
        (CONF_DIAL, selector.EntitySelector({"domain": ["input_number", "number", "sensor"]}), False),
        (CONF_OUTDOOR, selector.EntitySelector({"filter": [_TEMP]}), True),
        (CONF_WEATHER, selector.EntitySelector({"domain": "weather"}), False),
        (CONF_PRIMARY, selector.EntitySelector({"filter": [_TEMP], "multiple": True}), True),
        (CONF_SECONDARY, selector.EntitySelector({"filter": [_TEMP], "multiple": True}), False),
        (CONF_SHADOW, selector.BooleanSelector(), True),
        (CONF_DIAL_SCALE, selector.TextSelector(), False),
        (CONF_ROOM_WEIGHTS, selector.TextSelector(), False),
    ):
        marker = probatio.Required if required else probatio.Optional
        suggested = current.get(key)
        options = {"description": {"suggested_value": suggested}} if suggested not in (None, "") else {}
        schema[marker(key, **options)] = select

    for key, default in asdict(Settings()).items():
        if key == "max_dial":
            continue
        if key in ("day_min", "day_max", "night_min"):
            minimum, maximum, step = 10, 35, 0.5
        elif key == CONF_DIAL_STEP:
            minimum, maximum, step = 0.1, 1.0, 0.05
        else:
            minimum, maximum, step = 0, 24, 1
        schema[probatio.Required(key, default=current.get(key, default))] = selector.NumberSelector(
            {"min": minimum, "max": maximum, "step": step, "mode": "box"}
        )
    for key, (minimum, maximum, step) in TUNING_LIMITS.items():
        schema[probatio.Optional(key, default=current.get(key, _DEFAULTS[key]))] = selector.NumberSelector(
            {"min": minimum, "max": maximum, "step": step, "mode": "box"}
        )
    return probatio.Schema(schema)


def _normalize(hass: HomeAssistant, data: dict[str, Any]) -> tuple[dict, str | None]:
    normalized = {
        CONF_DIAL: "", CONF_WEATHER: None, CONF_PRIMARY: [], CONF_SECONDARY: [],
        CONF_DIAL_SCALE: "", CONF_ROOM_WEIGHTS: "", **data,
    }
    raw_dial = (normalized.get(CONF_DIAL) or "").strip()
    normalized[CONF_DIAL] = "" if raw_dial in ("", BUILTIN_DIAL_ENTITY_ID) else raw_dial
    defaults = asdict(Settings())
    defaults.pop("max_dial")
    for key, default in defaults.items():
        value = number(normalized.get(key, default))
        if value is None or (isinstance(default, int) and not value.is_integer()):
            return normalized, "invalid_number"
        normalized[key] = type(default)(value)
    try:
        normalized[CONF_DIAL_STEP] = dial_step_value(normalized[CONF_DIAL_STEP])
    except ValueError:
        return normalized, "invalid_number"
    settings = Settings(**{key: normalized[key] for key in defaults})
    if not (
        0 <= settings.day_start <= settings.lower_from < settings.lower_until
        <= settings.evening_from < settings.evening_until <= 24
        and settings.lower_until <= settings.day_end <= 24
    ):
        return normalized, "invalid_schedule"
    if settings.night_min > settings.day_min or settings.day_max - settings.day_min < 1:
        return normalized, "invalid_range"
    inputs = [
        normalized[CONF_OUTDOOR],
        *normalized[CONF_PRIMARY], *normalized[CONF_SECONDARY],
    ]
    if normalized[CONF_DIAL]:
        inputs.append(normalized[CONF_DIAL])
    if len(set(inputs)) != len(inputs):
        return normalized, "duplicate_sensor"
    try:
        weights = room_weights(
            normalized[CONF_ROOM_WEIGHTS], normalized[CONF_PRIMARY], normalized[CONF_SECONDARY]
        )
    except ValueError:
        return normalized, "invalid_room_weights"
    primary, _ = room_groups(weights)
    normalized[CONF_PRIMARY] = list(primary)
    normalized[CONF_SECONDARY] = [key for key in weights if key not in primary]
    try:
        normalized.update(asdict(read_tuning(normalized)))
    except ValueError:
        return normalized, "invalid_tuning"
    scale = normalized[CONF_DIAL_SCALE].strip()
    if scale:
        try:
            rows = parse_scale(scale)
        except ValueError:
            return normalized, "invalid_scale"
        if normalized[CONF_DIAL]:
            helper = hass.states.get(normalized[CONF_DIAL])
            helper_max = number(helper.attributes.get("max")) if helper else None
            if (
                helper_max is not None
                and helper_max.is_integer()
                and 1 <= helper_max <= 24
                and scale_max(rows) > int(helper_max)
            ):
                return normalized, "scale_exceeds_helper"
    return normalized, None


class HeatDialConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """Create a HeatDial advisor."""

    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None):
        self._async_abort_entries_match({})
        current = {**_DEFAULTS, **(user_input or {})}
        errors = {}
        if user_input is not None:
            data, error = _normalize(self.hass, user_input)
            if not error:
                return self.async_create_entry(title="HeatDial", data=data)
            errors["base"] = error
        return self.async_show_form(step_id="user", data_schema=_schema(current), errors=errors)

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: config_entries.ConfigEntry):
        return HeatDialOptionsFlow()


class HeatDialOptionsFlow(config_entries.OptionsFlowWithReload):
    """Edit sources and operating hours."""

    async def async_step_init(self, user_input: dict[str, Any] | None = None):
        current = {**_DEFAULTS, **self.config_entry.data, **self.config_entry.options}
        errors = {}
        if user_input is not None:
            data, error = _normalize(self.hass, user_input)
            if not error:
                return self.async_create_entry(data=data)
            current = data
            errors["base"] = error
        return self.async_show_form(step_id="init", data_schema=_schema(current), errors=errors)
