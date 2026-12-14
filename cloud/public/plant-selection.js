export function selectPlant(plants, previous, configured) {
  return [previous, configured].filter(value => value != null && value !== '')
    .find(value => plants.some(plant => String(plant.id) === String(value)))
    ?? plants[0]?.id ?? '';
}
