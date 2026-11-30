// Map tiles for MapLibre: OpenFreeMap (https://openfreemap.org), built from
// OpenStreetMap. Free, no API key, no account, no view limits. The
// "© OpenStreetMap" credit is required; MapLibre shows it by itself.
// To switch provider later (e.g. MapTiler), only these links change.
const STYLES = {
  dark: "https://tiles.openfreemap.org/styles/dark",
  light: "https://tiles.openfreemap.org/styles/positron",
};

/** The map style for the app's light or dark scheme. */
export const mapStyleFor = (scheme) => (scheme === "light" ? STYLES.light : STYLES.dark);

/** { latitude, longitude } → MapLibre's [longitude, latitude]. */
export const toLngLat = ({ latitude, longitude }) => [longitude, latitude];
