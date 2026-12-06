"""Decide when a manual boiler adjustment is worthwhile."""

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
import json
from math import isfinite
from statistics import median

MINUTE = 60
HOUR = 60 * MINUTE
MAX_GAP = 12 * MINUTE
HISTORY_SECONDS = 5 * HOUR


@dataclass(frozen=True)
class Tuning:
    cold_minutes: int = 60
    deep_cold_minutes: int = 30
    deep_cold_degrees: float = 0.7
    secondary_margin_degrees: float = 0.4
    rapid_drop_degrees: float = 0.7
    rapid_drop_margin_degrees: float = 0.8
    hot_cooling_degrees: float = 0.3
    airing_drop_degrees: float = 0.7
    airing_peer_degrees: float = 0.45
    airing_minutes: int = 45
    forecast_hours: int = 8
    forecast_low_hours: int = 3
    outdoor_cooling_degrees: float = 2.0
    strong_cooling_degrees: float = 6.0
    evening_room_drop_degrees: float = 0.12
    rebound_degrees: float = 0.5
    confirmation_minutes: int = 20
    settling_minutes: int = 180
    dropout_hold_minutes: int = 30


# Ranges and increments are shared by the native config flow and the panel.
TUNING_LIMITS = {
    "cold_minutes": (15, 70, 5),
    "deep_cold_minutes": (5, 60, 5),
    "deep_cold_degrees": (0.1, 4, 0.1),
    "secondary_margin_degrees": (0, 2, 0.1),
    "rapid_drop_degrees": (0, 4, 0.1),
    "rapid_drop_margin_degrees": (0, 3, 0.1),
    "hot_cooling_degrees": (0, 3, 0.05),
    "airing_drop_degrees": (0.1, 5, 0.05),
    "airing_peer_degrees": (0.05, 5, 0.05),
    "airing_minutes": (0, 180, 5),
    "forecast_hours": (2, 24, 1),
    "forecast_low_hours": (1, 12, 1),
    "outdoor_cooling_degrees": (0.1, 12, 0.1),
    "strong_cooling_degrees": (0.1, 30, 0.1),
    "evening_room_drop_degrees": (0.02, 3, 0.02),
    "rebound_degrees": (0, 10, 0.1),
    "confirmation_minutes": (0, 180, 5),
    "settling_minutes": (0, 720, 5),
    "dropout_hold_minutes": (0, 90, 5),
}


@dataclass(frozen=True)
class Reading:
    time: float
    dial: float | None
    outdoor: float | None
    rooms: dict[str, float]


@dataclass(frozen=True)
class Point:
    time: float
    temperature: float


@dataclass(frozen=True)
class Settings:
    day_min: float = 23.0
    day_max: float = 25.0
    night_min: float = 21.5
    day_start: int = 8
    day_end: int = 22
    lower_from: int = 9
    lower_until: int = 19
    evening_from: int = 20
    evening_until: int = 22
    dial_step: float = 0.5
    max_dial: int = 3


@dataclass(frozen=True)
class Weather:
    outdoor: float | None = None
    recent_change: float | None = None
    low: float | None = None
    end: float | None = None
    provider: float | None = None
    overnight_low: float | None = None

    @property
    def drop(self) -> float | None:
        if self.low is None or self.outdoor is None:
            return None
        return self.outdoor - self.low

    def rebounds(self, threshold: float) -> bool:
        return (
            self.end is not None and self.outdoor is not None
            and self.end >= self.outdoor + threshold
        )


@dataclass(frozen=True)
class Room:
    entity_id: str
    temperature: float
    delta: float | None
    airing: bool
    trend_hours: int = 2


@dataclass(frozen=True)
class Advice:
    action: str
    reason: str
    dial: float | None
    recommended: float | None
    room: Room | None = None


def clean_dial(value: float | None) -> int | float | None:
    """Format whole dial positions as int and intermediate positions with 2 decimals."""
    if value is None:
        return None
    rounded = round(float(value), 2)
    return int(rounded) if rounded.is_integer() else rounded


def confirm_advice(
    advice: Advice, pending: tuple[float, float] | None, timestamp: float, tuning: Tuning = Tuning()
) -> tuple[Advice, tuple[float, float] | None]:
    """Show a dial change only after a continuously matching recommendation."""
    if advice.action not in {"raise", "lower"} or advice.recommended is None:
        return advice, None
    if pending is None or pending[0] != advice.recommended:
        pending = (advice.recommended, timestamp)
    if timestamp - pending[1] >= tuning.confirmation_minutes * MINUTE:
        return advice, pending
    return replace(advice, action="hold", reason="confirming", recommended=advice.dial), pending


def number(value: object) -> float | None:
    """Parse a finite numeric state."""
    try:
        parsed = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return parsed if isfinite(parsed) else None


def read_tuning(config: Mapping[str, object]) -> Tuning:
    """Validate supplied values and use defaults for existing config entries."""
    defaults = Tuning()
    values = {}
    for key, (minimum, maximum, _) in TUNING_LIMITS.items():
        default = getattr(defaults, key)
        value = number(config.get(key, default))
        if value is None or not minimum <= value <= maximum:
            raise ValueError(f"Invalid tuning value: {key}")
        if isinstance(default, int):
            if not value.is_integer():
                raise ValueError(f"Expected an integer for {key}")
            value = int(value)
        values[key] = value
    tuning = Tuning(**values)
    if (
        tuning.deep_cold_minutes > tuning.cold_minutes
        or tuning.airing_peer_degrees > tuning.airing_drop_degrees
        or tuning.forecast_low_hours > tuning.forecast_hours
        or tuning.strong_cooling_degrees < tuning.outdoor_cooling_degrees
    ):
        raise ValueError("Conflicting tuning values")
    return tuning


def dial_position(value: object, maximum: int) -> float | None:
    """Accept 0 (off/pilot) and whole or intermediate dial positions up to maximum."""
    parsed = number(value)
    if parsed is not None and 0 <= parsed <= maximum:
        return round(parsed, 2)
    return None


def dial_step_value(value: object) -> float:
    """Validate the step size used for dial recommendations."""
    parsed = number(value)
    if parsed is None or not 0.1 <= parsed <= 1.0:
        raise ValueError("Dial step must be between 0.1 and 1")
    return round(parsed, 2)


def step_dial(dial: float, action: str, step: float, maximum: int) -> float | None:
    """Calculate the next physical dial position, supporting intermediate values."""
    if action not in {"raise", "lower"}:
        return round(dial, 2)
    if action == "raise":
        if dial >= maximum:
            return None
        if dial == 0:
            return min(float(maximum), 1.0)
        return min(float(maximum), round(dial + step, 2))
    # Never automatically advise shutting the boiler completely off to 0 (pilot).
    if dial <= 1.0:
        return None
    return max(1.0, round(dial - step, 2))


ScalePoint = tuple[float, float | None]


def scale_max(scale: Sequence[ScalePoint]) -> int:
    """Return the highest integer mark configured in the dial scale."""
    if not scale:
        return 1
    return max(1, int(round(max(mark for mark, _ in scale))))


def scale_temperature(scale: Sequence[ScalePoint], dial: float | None) -> float | None:
    """Look up or linearly interpolate water temperature for a dial position."""
    if dial is None or not scale or dial < 1 or dial > scale[-1][0] + 1e-6:
        return None
    for mark, temp in scale:
        if abs(mark - dial) < 1e-6:
            return temp
    for index in range(len(scale) - 1):
        low_mark, low_temp = scale[index]
        high_mark, high_temp = scale[index + 1]
        if low_mark <= dial <= high_mark:
            if low_temp is None or high_temp is None or high_mark == low_mark:
                return None
            ratio = (dial - low_mark) / (high_mark - low_mark)
            return round(low_temp + (high_temp - low_temp) * ratio, 1)
    return None


def parse_scale(value: str) -> tuple[ScalePoint, ...]:
    """Parse semicolon-separated rows: '40;47;56' or explicit '1=40;1.5=43.5;2=47'."""
    parts = [part.strip() for part in value.strip().split(";")]
    explicit = any("=" in part for part in parts)
    scale: list[ScalePoint] = []
    for index, part in enumerate(parts, start=1):
        if explicit:
            if "=" not in part:
                raise ValueError("Invalid dial scale")
            raw_mark, raw_temp = (piece.strip() for piece in part.split("=", 1))
            mark = number(raw_mark.replace(",", "."))
            if mark is None or not 1 <= mark <= 24:
                raise ValueError("Invalid dial mark")
            mark = round(mark, 2)
        else:
            mark = float(index)
            raw_temp = part
        if raw_temp in {"", "-"}:
            temp = None
        else:
            temp = number(raw_temp.replace(",", "."))
            if temp is None or not 0 < temp <= 100:
                raise ValueError("Invalid water temperature")
            temp = round(temp, 1)
        scale.append((mark, temp))
    if not scale or len(scale) > 100:
        raise ValueError("Invalid dial scale")
    marks = [mark for mark, _ in scale]
    if marks[-1] > 24 or any(left >= right for left, right in zip(marks, marks[1:])):
        raise ValueError("Invalid dial scale")
    known = [temp for _, temp in scale if temp is not None]
    if any(left >= right for left, right in zip(known, known[1:])):
        raise ValueError("Invalid dial scale")
    return tuple(scale)


def resample_scale(scale: Sequence[ScalePoint], step: float) -> tuple[ScalePoint, ...]:
    """Project a scale onto marks spaced by step, interpolating intermediate temperatures."""
    if not scale:
        return ()
    step = dial_step_value(step)
    top = scale_max(scale)
    marks: list[float] = []
    current = 1.0
    while current < top - 1e-6:
        marks.append(round(current, 2))
        current = round(current + step, 6)
    marks.append(float(top))
    return tuple((mark, scale_temperature(scale, mark)) for mark in marks)


def format_scale(scale: Sequence[ScalePoint]) -> str:
    """Serialize a scale back to its compact config string."""
    plain_integers = all(
        abs(mark - index) < 1e-6 for index, (mark, _) in enumerate(scale, start=1)
    )
    parts = []
    for mark, temp in scale:
        temp_str = "-" if temp is None else str(clean_dial(temp))
        if plain_integers:
            parts.append(temp_str)
        else:
            parts.append(f"{clean_dial(mark)}={temp_str}")
    return ";".join(parts)


def _max_scale_rows(helper_max: object) -> int | None:
    parsed = number(helper_max)
    if parsed is not None and parsed.is_integer() and 1 <= parsed <= 24:
        return int(parsed)
    return None


def resolve_scale(value: str, helper_max: object) -> tuple[ScalePoint, ...]:
    """Use the configured table or create blank rows from the recorded dial helper."""
    maximum = _max_scale_rows(helper_max)
    if not value.strip():
        return tuple((float(index), None) for index in range(1, (maximum or 6) + 1))
    scale = parse_scale(value)
    if maximum is not None:
        return tuple((mark, temp) for mark, temp in scale if mark <= maximum + 1e-6)
    return scale


def room_weights(raw: str, primary: Sequence[str], secondary: Sequence[str]) -> dict[str, float]:
    """Load per-sensor weights and retain defaults for older config entries."""
    weights = {key: 1.0 for key in primary}
    weights.update({key: 0.5 for key in secondary})
    values = json.loads(raw) if raw.strip() else {}
    if not isinstance(values, dict):
        raise ValueError("Expected a room weight object")
    for key in weights.keys() & values.keys():
        weight = number(values[key])
        if weight is None or not 0 <= weight <= 2:
            raise ValueError("Room weight must be between 0 and 2")
        weights[key] = weight
    if not any(weights.values()):
        raise ValueError("At least one room must have positive weight")
    return weights


def room_groups(weights: Mapping[str, float]) -> tuple[tuple[str, ...], tuple[str, ...]]:
    """Keep priority rooms above the standard weight, or promote the strongest."""
    threshold = min(1.0, max(weights.values()))
    return (
        tuple(key for key, weight in weights.items() if weight >= threshold),
        tuple(key for key, weight in weights.items() if 0 < weight < threshold),
    )


def continuous(history: Sequence[Reading]) -> list[Reading]:
    """Use only consecutive readings, so downtime cannot confirm a condition."""
    for index in range(len(history) - 1, 0, -1):
        if history[index].time - history[index - 1].time > MAX_GAP:
            return list(history[index:])
    return list(history)


def recorded_readings(
    end: float, step: int, max_age: float, dial_id: str, outdoor_id: str,
    room_ids: Sequence[str], series: dict[str, list[tuple[float, float | None]]],
    maximum: int,
) -> tuple[list[Reading], tuple[float, float] | None]:
    """Carry recorded states forward onto the controller's sample grid."""
    samples = []
    positions = dict.fromkeys(series, 0)
    states: dict[str, tuple[float, float | None]] = {}
    for offset in range(HISTORY_SECONDS, 0, -step):
        timestamp = end - offset
        for key, points in series.items():
            position = positions[key]
            while position < len(points) and points[position][0] <= timestamp:
                states[key] = points[position]
                position += 1
            positions[key] = position

        def recent(key: str) -> float | None:
            point = states.get(key)
            return point[1] if point is not None and timestamp - point[0] <= max_age else None

        room_values = {key: value for key in room_ids if (value := recent(key)) is not None}
        dial = dial_position(states.get(dial_id, (0, None))[1], maximum)
        samples.append(Reading(timestamp, dial, recent(outdoor_id), room_values))

    last_dial = None
    for timestamp, raw in series.get(dial_id, []):
        dial = dial_position(raw, maximum)
        if dial is not None and (last_dial is None or dial != last_dial[0]):
            last_dial = (dial, timestamp)
    return samples, last_dial


def _reference(
    history: Sequence[Reading], age: int, sample_value: Callable[[Reading], float | None]
) -> float | None:
    cutoff = history[-1].time - age
    values = [
        value for sample in history
        if cutoff - 20 * MINUTE <= sample.time <= cutoff
        and (value := sample_value(sample)) is not None
    ]
    return median(values) if len(values) >= 3 else None


def _held(
    history: Sequence[Reading], duration: int, condition: Callable[[Reading], bool]
) -> bool:
    cutoff = history[-1].time - duration
    for sample in reversed(history):
        if not condition(sample):
            return False
        if sample.time <= cutoff:
            return True
    return False


def room_signal(history: Sequence[Reading], entity_id: str, tuning: Tuning = Tuning()) -> Room:
    """Use a two-hour trend and flag sharp isolated cooling for 45 minutes."""
    current = history[-1]
    value = current.rooms[entity_id]
    reference = _reference(history, 2 * HOUR, lambda item: item.rooms.get(entity_id))
    if tuning.airing_minutes == 0:
        return Room(entity_id, value, None if reference is None else value - reference, False)
    airing_age = tuning.airing_minutes * MINUTE
    recent = [item for item in history if current.time - item.time <= airing_age + 10 * MINUTE]
    for left, right in zip(recent, recent[1:]):
        if current.time - right.time > airing_age:
            continue
        before, after = left.rooms.get(entity_id), right.rooms.get(entity_id)
        if before is None or after is None or before - after < tuning.airing_drop_degrees:
            continue
        peer_drops = [
            temp - right.rooms[key] for key, temp in left.rooms.items()
            if key != entity_id and key in right.rooms
        ]
        if not peer_drops or max(peer_drops) < tuning.airing_peer_degrees:
            return Room(entity_id, value, None if reference is None else value - reference, True)
    return Room(entity_id, value, None if reference is None else value - reference, False)


def room_deltas(history: Sequence[Reading], entity_ids: Sequence[str]) -> dict[str, float | None]:
    """Compute 2-hour temperature trends for all tracked rooms."""
    if not history:
        return dict.fromkeys(entity_ids)
    current = history[-1]
    result: dict[str, float | None] = {}
    for entity_id in entity_ids:
        value = current.rooms.get(entity_id)
        if value is None:
            result[entity_id] = None
            continue
        reference = _reference(history, 2 * HOUR, lambda item, key=entity_id: item.rooms.get(key))
        result[entity_id] = None if reference is None else value - reference
    return result


def morning_horizon(now: datetime, settings: Settings) -> float:
    """Return the timestamp of the next morning (day_start)."""
    morning = now.replace(hour=settings.day_start, minute=0, second=0, microsecond=0)
    if now.hour >= settings.day_start:
        morning += timedelta(days=1)
    return morning.timestamp()


def forecast_horizon(now: datetime, settings: Settings, tuning: Tuning = Tuning()) -> float:
    """Use daytime horizon while it ends before night, then extend through morning."""
    if settings.day_start <= now.hour < settings.evening_from:
        daytime_end = now.timestamp() + tuning.forecast_hours * HOUR
        if settings.day_end == 24:
            night_start = (now.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1)).timestamp()
        else:
            night_start = now.replace(hour=settings.day_end, minute=0, second=0, microsecond=0).timestamp()
        if daytime_end < night_start:
            return daytime_end
    return morning_horizon(now, settings)


def weather_signal(
    history: Sequence[Reading], forecast: Sequence[Point], provider_now: float | None,
    horizon: float, tuning: Tuning = Tuning(), overnight_horizon: float | None = None,
) -> Weather:
    """Anchor forecast deltas to the outdoor sensor and smooth single-hour lows."""
    current = history[-1]
    outdoor = current.outdoor
    if outdoor is None:
        return Weather(provider=provider_now)
    reference = _reference(history, 4 * HOUR, lambda sample: sample.outdoor)
    change = None if reference is None else outdoor - reference
    max_horizon = max(horizon, overnight_horizon) if overnight_horizon is not None else horizon
    points = [point for point in forecast if current.time <= point.time <= max_horizon]
    if not points or points[0].time > current.time + 90 * MINUTE:
        return Weather(outdoor, change, provider=provider_now)
    offset = outdoor - (points[0].temperature if provider_now is None else provider_now)
    adjusted = []
    for point in points:
        if adjusted and point.time - adjusted[-1].time > 90 * MINUTE:
            break
        adjusted.append(Point(point.time, point.temperature + offset))
    window = tuning.forecast_low_hours

    def sustained_low(series: Sequence[Point]) -> float | None:
        if len(series) < window:
            return None
        return min(
            sum(point.temperature for point in series[i:i + window]) / window
            for i in range(len(series) - window + 1)
        )

    in_horizon = [point for point in adjusted if point.time <= horizon]
    low = sustained_low(in_horizon)
    if low is None:
        return Weather(outdoor, change, provider=provider_now)
    end = in_horizon[-1].temperature if horizon - in_horizon[-1].time <= 90 * MINUTE else None
    overnight_low = None
    if overnight_horizon is not None and adjusted and overnight_horizon - adjusted[-1].time <= 90 * MINUTE:
        overnight_points = in_horizon if overnight_horizon <= horizon else adjusted
        overnight_low = sustained_low(overnight_points)
    return Weather(outdoor, change, low, end, provider_now, overnight_low)


def decide(
    settings: Settings,
    now: datetime,
    history: Sequence[Reading],
    primary_ids: Sequence[str],
    secondary_ids: Sequence[str],
    weather: Weather,
    last_dial_change: float | None,
    weights: Mapping[str, float] | None = None,
    tuning: Tuning = Tuning(),
) -> Advice:
    """Recommend holding or a single dial step, with a stable reason code."""
    current = history[-1]
    weights = weights or {key: 1.0 for key in primary_ids} | {key: 0.5 for key in secondary_ids}
    dial = current.dial
    if dial is None:
        return Advice("wait", "dial_unavailable", None, None)
    if not primary_ids or any(key not in current.rooms for key in primary_ids):
        return Advice("wait", "room_unavailable", dial, None)

    def advice(action: str, reason: str, room: Room | None = None) -> Advice:
        recommendation = step_dial(dial, action, settings.dial_step, settings.max_dial)
        if recommendation is None:
            return Advice("hold", "dial_limit", dial, dial, room)
        return Advice(action, reason, dial, recommendation, room)

    if last_dial_change is not None and current.time - last_dial_change < tuning.settling_minutes * MINUTE:
        return advice("hold", "settling")
    if not _held(history, 30 * MINUTE, lambda item: all(key in item.rooms for key in primary_ids)):
        return Advice("wait", "collecting", dial, None)

    primary = [room_signal(history, key, tuning) for key in primary_ids]
    secondary = [room_signal(history, key, tuning) for key in secondary_ids if key in current.rooms]
    if any(room.airing for room in primary):
        return advice("hold", "airing")
    all_rooms = [*primary, *secondary]
    coldest = min(primary, key=lambda room: (room.temperature - settings.day_min) * weights[room.entity_id])
    warmest = max(all_rooms, key=lambda room: room.temperature)
    daytime = settings.day_start <= now.hour < settings.day_end
    lower = settings.day_min if daytime else settings.night_min
    upper = settings.day_max

    def sustained_cold(room: Room, limit: float, duration: int) -> bool:
        return _held(
            history, duration,
            lambda item: item.rooms.get(room.entity_id, float("inf")) < limit,
        )

    def priority_cold(room: Room) -> bool:
        factor = max(0.25, weights[room.entity_id])
        return sustained_cold(
            room, lower - tuning.deep_cold_degrees, int(tuning.deep_cold_minutes * MINUTE / factor)
        ) or (
            sustained_cold(room, lower, int(tuning.cold_minutes * MINUTE / factor))
            and (room.delta is None or room.delta < 0.1)
        )

    candidates = [room for room in primary if priority_cold(room)]
    if candidates:
        cold = min(candidates, key=lambda room: (room.temperature - lower) * weights[room.entity_id])
        if warmest.temperature >= upper:
            return advice("hold", "room_conflict", cold)
        return advice("raise", "room_cold", cold)

    if dial == 0:
        return advice("hold", "boiler_off")

    if daytime and tuning.rapid_drop_degrees > 0 and warmest.temperature < upper - 0.3:
        cool_outside = weather.outdoor is None or weather.outdoor < 12.0
        if cool_outside:
            falling = [
                room for room in primary
                if room.delta is not None
                and room.delta <= -tuning.rapid_drop_degrees
                and room.temperature <= lower + tuning.rapid_drop_margin_degrees
            ]
            if falling:
                fastest = min(falling, key=lambda room: room.delta or 0)
                return advice("raise", "room_cooling", fastest)

    if daytime and warmest.temperature < upper - 0.5:
        for room in sorted(secondary, key=lambda item: -weights[item.entity_id]):
            weight = weights[room.entity_id]
            if not room.airing and sustained_cold(
                room, lower - 2 * tuning.secondary_margin_degrees * (1 - weight),
                int(tuning.cold_minutes * MINUTE / max(0.25, weight)),
            ) and (
                room.delta is None or room.delta < 0.1
            ):
                return advice("raise", "secondary_cold", room)

    observed_cooling = weather.recent_change is not None and weather.recent_change <= -tuning.outdoor_cooling_degrees
    forecast_cooling = weather.drop is not None and weather.drop >= tuning.outdoor_cooling_degrees
    if settings.evening_from <= now.hour < settings.evening_until and warmest.temperature < upper:
        reference = _reference(history, 4 * HOUR, lambda item: item.rooms.get(coldest.entity_id))
        evening_delta = None if reference is None else coldest.temperature - reference
        room_cooling = (
            coldest.temperature <= settings.day_min + 1.0
            and evening_delta is not None and evening_delta <= -tuning.evening_room_drop_degrees
        )
        severe_forecast = weather.drop is not None and weather.drop >= tuning.strong_cooling_degrees
        if severe_forecast or (
            room_cooling and (observed_cooling or forecast_cooling) and not weather.rebounds(tuning.rebound_degrees)
        ):
            return advice(
                "raise", "overnight_cold", replace(coldest, delta=evening_delta, trend_hours=4)
            )

    if settings.lower_from <= now.hour < settings.lower_until:
        floors = {key: settings.day_min + 0.5 for key in primary_ids}
        floors.update({key: settings.day_min + min(0.0, weights[key] - 0.5) for key in secondary_ids})
        enough_heat = all(current.rooms.get(key, -100) >= floor for key, floor in floors.items())
        cooling_risk = weather.outdoor is None or observed_cooling or forecast_cooling
        if enough_heat and not cooling_risk and not any(room.airing for room in secondary):
            already_cooling = (
                tuning.hot_cooling_degrees > 0
                and warmest.delta is not None
                and warmest.delta <= -tuning.hot_cooling_degrees
            )
            if not already_cooling and _held(
                history, HOUR, lambda item: item.rooms.get(warmest.entity_id, -100) >= upper
            ):
                return advice("lower", "room_hot", warmest)
            buffers = {**floors, **{key: settings.day_min + 1.0 for key in primary_ids}}
            warming = weather.recent_change is not None and weather.recent_change >= 1.5
            overnight_stays_warm = (
                weather.overnight_low is not None
                and weather.outdoor is not None
                and weather.outdoor - weather.overnight_low <= 0.5
            )
            if warming and overnight_stays_warm and coldest.delta is not None and coldest.delta >= -0.1:
                if _held(
                    history, 2 * HOUR,
                    lambda item: all(item.rooms.get(key, -100) >= floor for key, floor in buffers.items()),
                ):
                    return advice("lower", "warming_outside", coldest)

    actual_coldest = min(all_rooms, key=lambda room: room.temperature)
    if warmest.temperature >= upper and actual_coldest.temperature < lower:
        return advice("hold", "room_conflict", actual_coldest)
    in_range = lower <= actual_coldest.temperature and warmest.temperature <= upper
    return advice("hold", "within_range" if in_range else "monitoring")
