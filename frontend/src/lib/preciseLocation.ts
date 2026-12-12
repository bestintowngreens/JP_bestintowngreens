export interface LocationFix {
  lat: number;
  lng: number;
  accuracy: number; // metres
}

function messageFor(err: GeolocationPositionError): string {
  if (err.code === 1) return "Location permission was denied. Allow location in your browser settings, or drop the pin on the map.";
  if (err.code === 2) return "Your location is unavailable right now. Drop the pin on the map instead.";
  return "Location took too long. Try again outdoors, or drop the pin on the map.";
}

// A single GPS reading can be old or rough. This keeps listening and returns the
// most accurate fix once it is within `targetAccuracy` metres, or the best fix
// seen when `timeoutMs` runs out.
export function getPreciseLocation({ targetAccuracy = 30, timeoutMs = 20000 } = {}): Promise<LocationFix> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("Location isn't supported on this device. Drop the pin on the map instead."));
      return;
    }

    let best: LocationFix | null = null;
    let finished = false;
    let watchId = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const stop = () => {
      finished = true;
      navigator.geolocation.clearWatch(watchId);
      if (timer) clearTimeout(timer);
    };

    const finish = () => {
      if (finished) return;
      stop();
      if (best) resolve(best);
      else reject(new Error("We couldn't get your location. Try again outdoors, or drop the pin on the map."));
    };

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (finished) return;
        const fix: LocationFix = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        };
        if (!best || fix.accuracy < best.accuracy) best = fix;
        if (best.accuracy <= targetAccuracy) finish();
      },
      (err) => {
        if (finished) return;
        stop();
        reject(new Error(messageFor(err)));
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs }
    );

    timer = setTimeout(finish, timeoutMs);
  });
}
