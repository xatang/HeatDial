"""Built-in boiler dial position control for HeatDial."""

from homeassistant.components.number import NumberMode, RestoreNumber
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from . import HeatDialEntry
from .const import BUILTIN_DIAL_ENTITY_ID
from .coordinator import HeatDialCoordinator


async def async_setup_entry(
    hass: HomeAssistant, entry: HeatDialEntry, async_add_entities: AddConfigEntryEntitiesCallback
) -> None:
    """Register the built-in dial number entity."""
    async_add_entities([HeatDialDialNumber(entry)])


class HeatDialDialNumber(CoordinatorEntity[HeatDialCoordinator], RestoreNumber):
    """Allow recording whole or intermediate boiler dial positions directly in HeatDial."""

    _attr_has_entity_name = True
    _attr_translation_key = "dial"
    _attr_icon = "mdi:knob"
    _attr_mode = NumberMode.BOX
    _attr_native_min_value = 0.0
    entity_id = BUILTIN_DIAL_ENTITY_ID

    def __init__(self, entry: HeatDialEntry) -> None:
        super().__init__(entry.runtime_data)
        self._attr_unique_id = f"{entry.entry_id}_dial"
        self._attr_device_info = self.coordinator.device_info
        self._attr_native_max_value = float(self.coordinator.settings.max_dial)
        self._attr_native_step = float(self.coordinator.settings.dial_step)

    async def async_added_to_hass(self) -> None:
        """Restore the last recorded dial position if the store had none yet."""
        await super().async_added_to_hass()
        if self.coordinator.uses_builtin_dial and self.coordinator.builtin_dial is None:
            restored = await self.async_get_last_number_data()
            initial = restored.native_value if restored is not None else None
            await self.coordinator.async_initialize_builtin_dial(initial)

    @property
    def native_value(self) -> float | None:
        """Return the current dial position."""
        if self.coordinator.uses_builtin_dial:
            return self.coordinator.builtin_dial
        if self.coordinator.data is not None:
            return self.coordinator.data.advice.dial
        return None

    async def async_set_native_value(self, value: float) -> None:
        """Update the built-in dial or forward to an external writable helper."""
        await self.coordinator.async_set_dial(value)
