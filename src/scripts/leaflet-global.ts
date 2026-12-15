// leaflet.markercluster looks for a global `L`, so it has to be set before that plugin is imported.
import L from 'leaflet';

(globalThis as unknown as { L: typeof L }).L = L;
export default L;
