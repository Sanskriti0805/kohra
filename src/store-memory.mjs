// Used by the tests, the simulation and the local server.
export function memoryStore() {
  const trips = new Map();
  const roads = new Map();
  return {
    async getTrip(trip) { return trips.get(trip) ?? null; },
    async putVehicle(v) { trips.set(v.trip, v); },
    async vehiclesBetween(dir, a, b, since) {
      return [...trips.values()].filter((v) => v.conn && v.dir === dir && v.m >= a && v.m <= b && v.at >= since);
    },
    async removeConnection(conn) { for (const v of trips.values()) if (v.conn === conn) v.conn = null; },
    async readIncidents(dir) { return structuredClone(roads.get(dir) ?? { version: 0, incidents: [] }); },
    async writeIncidents(dir, version, incidents) {
      if ((roads.get(dir)?.version ?? 0) !== version) return false;
      roads.set(dir, { version: version + 1, incidents: structuredClone(incidents) });
      return true;
    },
  };
}
