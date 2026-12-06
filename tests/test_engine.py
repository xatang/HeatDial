"""Prevent spurious manual adjustments across typical heating scenarios."""

from datetime import datetime, timedelta, timezone
import importlib.util
from pathlib import Path
import sys
import unittest

# Load just the independent policy, so these cases work without a running HA.
spec = importlib.util.spec_from_file_location(
    "heatdial_engine",
    Path(__file__).resolve().parents[1] / "custom_components" / "heatdial" / "engine.py",
)
engine = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = engine
spec.loader.exec_module(engine)

LOCAL = timezone(timedelta(hours=3))


class HeatDialTests(unittest.TestCase):
    def check(
        self, *, hour=15, dial=2, living=24.4, bedroom=24.6, upstairs=24.3,
        decline=0, bedroom_decline=0, weather=None, last_change=None, history_gap=False,
        short_dip=False, settings=None, tuning=None,
    ):
        now = datetime(2026, 11, 24, hour, 30, tzinfo=LOCAL)
        current = now.timestamp()
        history = []
        for minutes in range(270, -1, -5):
            if history_gap and 5 < minutes < 120:
                continue
            past = min(minutes / 120, 1) * decline
            temp = living + past if living is not None else None
            if short_dip and minutes >= 15:
                temp += 0.9
            b_temp = bedroom + min(minutes / 120, 1) * bedroom_decline if bedroom is not None else None
            values = {"living": temp, "bedroom": b_temp, "upstairs": upstairs}
            history.append(engine.Reading(
                current - minutes * 60, dial, 3.0,
                {key: value for key, value in values.items() if value is not None},
            ))
        return engine.decide(
            settings or engine.Settings(dial_step=1.0), now, engine.continuous(history),
            ["living", "bedroom"], ["upstairs"], weather or engine.Weather(outdoor=3),
            current - last_change if last_change is not None else None,
            tuning=tuning or engine.Tuning(),
        )

    def test_hold_on_three_when_rooms_are_comfortable(self):
        advice = self.check(dial=3)
        self.assertEqual((advice.action, advice.recommended), ("hold", 3))

    def test_legacy_room_weights_and_monitor_only_rooms(self):
        self.assertEqual(engine.room_weights("", ["a"], ["b"]), {"a": 1, "b": 0.5})
        weights = engine.room_weights('{"a": 1.5, "b": 0, "c": 0.2}', ["a"], ["b", "c"])
        self.assertEqual(engine.room_groups(weights), (("a",), ("c",)))
        self.assertEqual(engine.room_groups({"a": 0.3, "b": 0.5}), (("b",), ("a",)))
        with self.assertRaises(ValueError):
            engine.room_weights('{"a": 0}', ["a"], [])

    def test_tuning_uses_legacy_defaults_and_validates_related_thresholds(self):
        self.assertEqual(engine.read_tuning({}), engine.Tuning())
        self.assertEqual(engine.read_tuning({"settling_minutes": 90}).settling_minutes, 90)
        self.assertEqual(engine.read_tuning({"dropout_hold_minutes": 15}).dropout_hold_minutes, 15)
        for invalid in ({"forecast_hours": 2}, {"cold_minutes": 15}, {"confirmation_minutes": 2.5},
                        {"strong_cooling_degrees": 1}, {"airing_drop_degrees": 0.2},
                        {"dropout_hold_minutes": 120}, {"rapid_drop_degrees": -1}):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                engine.read_tuning(invalid)

    def test_custom_confirmation_and_weather_rules_are_applied(self):
        advice = engine.Advice("raise", "room_cold", 2, 2.5)
        immediate, _ = engine.confirm_advice(
            advice, None, 0, engine.Tuning(confirmation_minutes=0)
        )
        self.assertEqual(immediate, advice)
        now = datetime(2026, 11, 24, 15, 0, tzinfo=LOCAL)
        tuning = engine.Tuning(forecast_hours=4, forecast_low_hours=1)
        horizon = engine.forecast_horizon(now, engine.Settings(), tuning)
        self.assertEqual(horizon - now.timestamp(), 4 * 3600)
        history = [engine.Reading(now.timestamp(), 2, 2, {})]
        forecast = [engine.Point(now.timestamp() + 3600, 5)]
        weather = engine.weather_signal(history, forecast, 8, horizon, tuning)
        self.assertEqual(weather.low, -1)
        self.assertEqual(weather.drop, 3)
        self.assertEqual(weather.provider, 8)

    def test_higher_weight_responds_to_cooling_sooner(self):
        now = datetime(2026, 11, 24, 15, 0, tzinfo=LOCAL)
        end = now.timestamp()
        history = [
            engine.Reading(end - elapsed * 60, 2, 3, {"room": 22.8 if elapsed <= 35 else 23.3})
            for elapsed in range(180, -1, -5)
        ]
        for weight, expected in [(1.0, "hold"), (2.0, "raise")]:
            result = engine.decide(
                engine.Settings(), now, history, ["room"], [], engine.Weather(3), None,
                {"room": weight},
            )
            self.assertEqual(result.action, expected)

    def test_observed_evening_cooling_can_raise_before_rooms_are_cold(self):
        advice = self.check(
            hour=20, living=23.8, bedroom=24.7, decline=0.25,
            weather=engine.Weather(1.2, -2.5, 0.5, 0.7),
        )
        self.assertEqual((advice.reason, advice.recommended), ("overnight_cold", 3))

    def test_rebound_and_stable_rooms_do_not_raise(self):
        advice = self.check(hour=20, weather=engine.Weather(7, -2.0, 3.7, 8))
        self.assertEqual((advice.action, advice.recommended), ("hold", 2))

    def test_severe_sustained_forecast_triggers_before_bed(self):
        advice = self.check(hour=20, weather=engine.Weather(5, 0, -12, -9))
        self.assertEqual((advice.action, advice.recommended), ("raise", 3))

    def test_brief_dawn_dip_above_night_minimum_does_not_raise(self):
        advice = self.check(hour=6, living=22.7, bedroom=22.8)
        self.assertEqual((advice.action, advice.recommended), ("hold", 2))

    def test_lower_with_sustained_overheating_and_weather_margin(self):
        advice = self.check(dial=3, living=25.3, bedroom=24.6, upstairs=24)
        self.assertEqual((advice.reason, advice.recommended), ("room_hot", 2))

    def test_cooling_room_suppresses_room_hot_reduction(self):
        # Warmest room is still above upper limit after earlier overheating,
        # but has already cooled by 0.4 °C over the last 2 hours.
        advice = self.check(dial=3, living=24.9, bedroom=25.1, bedroom_decline=0.4, upstairs=23.8)
        self.assertEqual((advice.action, advice.recommended), ("hold", 3))

    def test_proactive_daytime_rapid_cooling_raises_before_breach(self):
        # Priority room dropped 1.0 °C over 2h to 23.6 °C (still above day_min 23.0).
        advice = self.check(
            hour=10, dial=2, living=23.6, bedroom=24.0, upstairs=23.2, decline=1.0,
            weather=engine.Weather(outdoor=-4.0), settings=engine.Settings(dial_step=0.5),
        )
        self.assertEqual((advice.action, advice.reason, advice.recommended), ("raise", "room_cooling", 2.5))
        # Does not trigger if mild outdoors.
        mild = self.check(
            hour=10, dial=2, living=23.6, bedroom=24.0, upstairs=23.2, decline=1.0,
            weather=engine.Weather(outdoor=14.0), settings=engine.Settings(dial_step=0.5),
        )
        self.assertEqual(mild.action, "hold")

    def test_no_lowering_outside_reduction_window(self):
        advice = self.check(hour=19, dial=3, living=25.3, bedroom=24.6)
        self.assertEqual((advice.action, advice.recommended), ("hold", 3))

    def test_abrupt_isolated_drop_and_settling_pause_advice(self):
        self.assertEqual(self.check(living=21.8, short_dip=True).reason, "airing")
        self.assertEqual(self.check(living=21.8, last_change=1800).reason, "settling")

    def test_forecast_loss_does_not_block_response_to_sustained_cold(self):
        advice = self.check(living=22.1, weather=engine.Weather())
        self.assertEqual((advice.reason, advice.recommended), ("room_cold", 3))

    def test_conflicting_rooms_or_missing_primary_cannot_trigger_a_step(self):
        self.assertEqual(self.check(living=22.1, bedroom=25.1).reason, "room_conflict")
        self.assertEqual(self.check(living=None).reason, "room_unavailable")

    def test_gap_does_not_count_toward_persistence(self):
        self.assertEqual(self.check(living=21.8, history_gap=True).reason, "collecting")

    def test_existing_recorder_history_can_skip_initial_wait(self):
        now = datetime(2026, 11, 24, 15, 0, tzinfo=LOCAL)
        end = now.timestamp()
        series = {
            "dial": [(end - 5 * 3600, 2.5)],
            "out": [(end - 1800, 3)],
            "a": [(end - 1800, 24.2)],
            "b": [(end - 1800, 24.5)],
        }
        history, dial = engine.recorded_readings(end, 300, 5400, "dial", "out", ("a", "b"), series, 3)
        self.assertEqual(dial, (2.5, end - 5 * 3600))
        current = engine.Reading(end, 2.5, 3, {"a": 24.2, "b": 24.5})
        result = engine.decide(engine.Settings(), now, [*history, current], ["a", "b"], [],
                               engine.Weather(3), dial[1])
        self.assertEqual((result.reason, result.recommended), ("within_range", 2.5))

    def test_absent_or_stale_recorder_readings_do_not_count_as_room_history(self):
        now = datetime(2026, 11, 24, 15, 0, tzinfo=LOCAL)
        end = now.timestamp()
        series = {"a": [(end - 6000, 22.8)], "b": [(end - 1200, 24.5)]}
        history, dial = engine.recorded_readings(end, 300, 5400, "dial", "out", ("a", "b"), series, 3)
        self.assertIsNone(dial)
        self.assertNotIn("a", history[-1].rooms)
        current = engine.Reading(end, 2, None, {"a": 22.8, "b": 24.5})
        result = engine.decide(engine.Settings(), now, [*history, current], ["a", "b"], [],
                               engine.Weather(), None)
        self.assertEqual(result.reason, "collecting")

    def test_limited_scale_and_intermediate_dial_positions(self):
        advice = self.check(living=22.1, settings=engine.Settings(max_dial=2, dial_step=1.0))
        self.assertEqual((advice.reason, advice.recommended), ("dial_limit", 2))
        self.assertEqual(engine.dial_position(2.5, 3), 2.5)
        self.assertEqual(engine.dial_position(0, 3), 0.0)
        self.assertIsNone(engine.dial_position(-0.5, 3))
        self.assertIsNone(engine.dial_position("nan", 3))
        self.assertEqual(engine.clean_dial(2.0), 2)
        self.assertEqual(engine.clean_dial(2.5), 2.5)
        self.assertEqual(engine.step_dial(2.0, "raise", 0.5, 6), 2.5)
        self.assertEqual(engine.step_dial(5.8, "raise", 0.5, 6), 6.0)
        self.assertIsNone(engine.step_dial(6.0, "raise", 0.5, 6))
        self.assertEqual(engine.step_dial(1.2, "lower", 0.5, 6), 1.0)
        self.assertIsNone(engine.step_dial(1.0, "lower", 0.5, 6))
        self.assertEqual(engine.step_dial(0.0, "raise", 0.5, 6), 1.0)

    def test_boiler_off_position_zero(self):
        idle = self.check(dial=0, living=24.0, bedroom=24.2)
        self.assertEqual((idle.action, idle.reason, idle.recommended), ("hold", "boiler_off", 0))
        cold = self.check(dial=0, living=22.0, bedroom=23.5, settings=engine.Settings(dial_step=0.5))
        self.assertEqual((cold.action, cold.reason, cold.recommended), ("raise", "room_cold", 1.0))

    def test_water_temperature_interpolation(self):
        scale = engine.resolve_scale("40;47;56;63;70;77", 6)
        self.assertEqual(engine.scale_temperature(scale, 2), 47.0)
        self.assertEqual(engine.scale_temperature(scale, 2.5), 51.5)
        self.assertEqual(engine.scale_temperature(scale, 1.25), 41.8)
        self.assertIsNone(engine.scale_temperature(scale, 0))
        self.assertIsNone(engine.scale_temperature(((1.0, 40.0), (2.0, None), (3.0, 56.0)), 1.5))

    def test_resample_and_explicit_fractional_scale(self):
        base = engine.resolve_scale("40;47;56;63;70;77", 6)
        half = engine.resample_scale(base, 0.5)
        self.assertEqual(engine.scale_max(half), 6)
        self.assertEqual(half, (
            (1.0, 40.0), (1.5, 43.5), (2.0, 47.0), (2.5, 51.5), (3.0, 56.0),
            (3.5, 59.5), (4.0, 63.0), (4.5, 66.5), (5.0, 70.0), (5.5, 73.5), (6.0, 77.0),
        ))
        serialized = engine.format_scale(half)
        self.assertEqual(serialized, "1=40;1.5=43.5;2=47;2.5=51.5;3=56;3.5=59.5;4=63;4.5=66.5;5=70;5.5=73.5;6=77")
        parsed = engine.parse_scale(serialized)
        self.assertEqual(parsed, half)
        # Custom measured value at 2.5 overrides linear interpolation.
        custom = engine.parse_scale("1=40;2=47;2.5=52;3=56")
        self.assertEqual(engine.scale_temperature(custom, 2.5), 52.0)
        self.assertEqual(engine.scale_temperature(custom, 2.25), 49.5)

    def test_scale_allows_positions_above_the_old_verified_limit(self):
        scale = engine.resolve_scale("40;47;56;63;70;77", 6)
        self.assertEqual(scale, ((1.0, 40.0), (2.0, 47.0), (3.0, 56.0), (4.0, 63.0), (5.0, 70.0), (6.0, 77.0)))
        advice = self.check(dial=3, living=22.1, settings=engine.Settings(max_dial=engine.scale_max(scale), dial_step=1.0))
        self.assertEqual((advice.action, advice.recommended), ("raise", 4))
        half = self.check(dial=3, living=22.1, settings=engine.Settings(max_dial=engine.scale_max(scale), dial_step=0.5))
        self.assertEqual((half.action, half.recommended), ("raise", 3.5))

    def test_scale_accepts_missing_and_decimal_temperatures(self):
        self.assertEqual(engine.parse_scale("40;-;56,5"), ((1.0, 40.0), (2.0, None), (3.0, 56.5)))
        self.assertEqual(engine.resolve_scale("", 4), ((1.0, None), (2.0, None), (3.0, None), (4.0, None)))
        self.assertEqual(engine.resolve_scale("40;47;56", 2), ((1.0, 40.0), (2.0, 47.0)))
        for invalid in ("47;40", "nan", "101", "40;40", "2=47;1=40", "0.5=35;1=40"):
            with self.assertRaises(ValueError):
                engine.parse_scale(invalid)

    def test_short_step_request_stays_out_of_the_recommendation(self):
        step = engine.Advice("raise", "overnight_cold", 2, 2.5)
        advice, pending = engine.confirm_advice(step, None, 0)
        self.assertEqual((advice.reason, advice.recommended), ("confirming", 2))
        advice, pending = engine.confirm_advice(step, pending, 15 * 60)
        self.assertEqual(advice.recommended, 2)
        hold = engine.Advice("hold", "within_range", 2, 2)
        self.assertEqual(engine.confirm_advice(hold, pending, 16 * 60), (hold, None))
        advice, pending = engine.confirm_advice(step, pending, 20 * 60)
        self.assertEqual(advice, step)

    def test_forecast_bias_is_anchored_to_outdoor_sensor(self):
        history = [engine.Reading(0, 2, 1.2, {})]
        forecast = [engine.Point(hour * 3600, 3.0) for hour in (1, 2, 3, 4)]
        weather = engine.weather_signal(history, forecast, 4.2, 4 * 3600)
        self.assertAlmostEqual(weather.low, 0.0)
        self.assertAlmostEqual(weather.end, 0.0)
        self.assertAlmostEqual(weather.drop, 1.2)
        self.assertFalse(weather.rebounds(0.5))
        self.assertEqual(weather.provider, 4.2)
        self.assertIsNone(engine.weather_signal(history, forecast[2:], 4.2, 14400).low)

    def test_constant_sensor_offset_does_not_create_fake_rebound_or_hide_cooling(self):
        # Provider is +2.05 °C warmer than local sensor (-2.25 vs -0.20).
        now = datetime(2026, 12, 3, 16, 0, tzinfo=LOCAL)
        ts = now.timestamp()
        history = [engine.Reading(ts, 2.5, -2.25, {})]
        # Flat/slightly cooler provider forecast must not look like warming.
        flat = [engine.Point(ts + h * 3600, -0.5) for h in range(1, 10)]
        steady = engine.weather_signal(history, flat, -0.2, ts + 8 * 3600)
        self.assertAlmostEqual(steady.end, -2.55)
        self.assertAlmostEqual(steady.drop, 0.3)
        self.assertFalse(steady.rebounds(0.5))
        # A 2.5 °C cooling in provider forecast must remain a 2.5 °C drop and block reduction.
        cooling = [engine.Point(ts + h * 3600, -0.2 - min(2.5, h * 0.5)) for h in range(1, 10)]
        cold_weather = engine.weather_signal(history, cooling, -0.2, ts + 8 * 3600)
        self.assertAlmostEqual(cold_weather.drop, 2.5)
        advice = self.check(
            hour=16, dial=2.5, living=25.2, bedroom=25.1, upstairs=23.5,
            weather=cold_weather, settings=engine.Settings(dial_step=0.5),
        )
        self.assertEqual(advice.action, "hold")

    def test_afternoon_horizon_extends_through_morning_when_it_reaches_night(self):
        settings = engine.Settings(day_start=8, day_end=22, evening_from=20)
        tuning = engine.Tuning(forecast_hours=8)
        # 10:00 + 8h = 18:00 < 22:00 -> stays daytime 8h horizon.
        morning = datetime(2026, 12, 3, 10, 0, tzinfo=LOCAL)
        self.assertEqual(engine.forecast_horizon(morning, settings, tuning) - morning.timestamp(), 8 * 3600)
        # 16:00 + 8h = 00:00 >= 22:00 -> extends to 08:00 next morning (16h).
        afternoon = datetime(2026, 12, 3, 16, 0, tzinfo=LOCAL)
        expected_morning = datetime(2026, 12, 4, 8, 0, tzinfo=LOCAL).timestamp()
        self.assertEqual(engine.forecast_horizon(afternoon, settings, tuning), expected_morning)
        # day_end == 24 does not crash.
        late_settings = engine.Settings(day_start=8, day_end=24, evening_from=20)
        self.assertEqual(engine.forecast_horizon(afternoon, late_settings, tuning), expected_morning)

    def test_warming_outside_requires_sustained_overnight_warmth(self):
        # Morning diurnal rise (+2.3 °C over 4h to -2.7 °C), daytime 8h low is -3.7 °C,
        # but overnight drops back to -5.0 °C -> must NOT lower.
        now = datetime(2026, 12, 5, 11, 30, tzinfo=LOCAL)
        ts = now.timestamp()
        settings = engine.Settings(dial_step=0.5)
        tuning = engine.Tuning(forecast_hours=8)
        horizon = engine.forecast_horizon(now, settings, tuning)
        overnight = engine.morning_horizon(now, settings)
        history = [
            engine.Reading(ts - m * 60, 2.5, -5.0 + max(0, 240 - m) / 240 * 2.3, {})
            for m in range(270, -1, -5)
        ]
        # 21 hourly points until 08:00 next morning: mild daytime (-3.7), cold night (-5.0).
        forecast = [
            engine.Point(ts + h * 3600, -1.7 - (1.0 if h <= 8 else 2.3))
            for h in range(1, 22)
        ]
        weather = engine.weather_signal(history, forecast, -1.7, horizon, tuning, overnight)
        self.assertAlmostEqual(weather.recent_change, 2.3)
        self.assertAlmostEqual(weather.low, -3.7)
        self.assertAlmostEqual(weather.overnight_low, -5.0)
        blocked = self.check(
            hour=11, dial=2.5, living=24.5, bedroom=24.4, upstairs=24.2,
            weather=weather, settings=settings,
        )
        self.assertEqual(blocked.action, "hold")

        # Short forecast that does not cover overnight -> overnight_low is None -> must NOT lower.
        short_weather = engine.weather_signal(history, forecast[:9], -1.7, horizon, tuning, overnight)
        self.assertIsNone(short_weather.overnight_low)
        no_overnight = self.check(
            hour=11, dial=2.5, living=24.5, bedroom=24.4, upstairs=24.2,
            weather=short_weather, settings=settings,
        )
        self.assertEqual(no_overnight.action, "hold")

        # Genuine warm front: stays within 0.5 °C of current outdoor through next morning -> lowers.
        warm_forecast = [engine.Point(ts + h * 3600, -1.7 + (0.2 if h <= 10 else -0.3)) for h in range(1, 22)]
        warm_weather = engine.weather_signal(history, warm_forecast, -1.7, horizon, tuning, overnight)
        self.assertAlmostEqual(warm_weather.overnight_low, -3.0)
        allowed = self.check(
            hour=11, dial=2.5, living=24.5, bedroom=24.4, upstairs=24.2,
            weather=warm_weather, settings=settings,
        )
        self.assertEqual((allowed.action, allowed.reason, allowed.recommended), ("lower", "warming_outside", 2.0))

    def test_room_deltas_tracks_2h_changes(self):
        now = datetime(2026, 11, 24, 15, 0, tzinfo=LOCAL).timestamp()
        history = [
            engine.Reading(now - minutes * 60, 2, 0, {"a": 24.0 + minutes / 120 * 0.6})
            for minutes in range(180, -1, -5)
        ]
        deltas = engine.room_deltas(history, ("a", "missing"))
        self.assertAlmostEqual(deltas["a"], -0.6, places=1)
        self.assertIsNone(deltas["missing"])
