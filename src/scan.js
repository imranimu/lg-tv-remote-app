// Network scan without SSDP/UDP (Expo Go has no UDP):
// take the phone's own Wi-Fi IP, sweep its /24 subnet, and probe each
// host's LG webOS port (3000). A host that accepts a WebSocket there is
// almost certainly the TV. We close immediately without registering,
// so no pairing prompt appears during scanning.
import * as Network from 'expo-network';

function probeHost(ip, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    let ws;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        if (ws) ws.close();
      } catch (e) {}
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    try {
      ws = new WebSocket(`ws://${ip}:3000`, null, { headers: { Origin: 'null' } });
    } catch (e) {
      finish(false);
      return;
    }
    ws.onopen = () => finish(true);
    ws.onerror = () => finish(false);
    ws.onclose = () => finish(false);
  });
}

// onProgress(doneCount, totalCount), onFound(ip)
// Returns { found: [ips], phoneIp } — throws if phone IP unknown.
export async function scanForTVs({ onProgress, onFound } = {}) {
  const phoneIp = await Network.getIpAddressAsync();
  if (!phoneIp || phoneIp === '0.0.0.0' || !/^\d+\.\d+\.\d+\.\d+$/.test(phoneIp)) {
    throw new Error('Phone-er Wi-Fi IP pawa jay ni — Wi-Fi connected ache kina dekho');
  }
  const base = phoneIp.split('.').slice(0, 3).join('.');
  const hosts = [];
  for (let i = 1; i <= 254; i++) {
    const ip = `${base}.${i}`;
    if (ip !== phoneIp) hosts.push(ip);
  }

  const found = [];
  const BATCH = 16; // parallel probes (too many at once drops sockets)
  let doneCount = 0;
  for (let i = 0; i < hosts.length; i += BATCH) {
    const batch = hosts.slice(i, i + BATCH);
    const results = await Promise.all(
      batch.map(async (ip) => ({ ip, ok: await probeHost(ip, 1400) }))
    );
    results.forEach(({ ip, ok }) => {
      if (ok) {
        found.push(ip);
        if (onFound) onFound(ip);
      }
    });
    doneCount += batch.length;
    if (onProgress) onProgress(doneCount, hosts.length);
    // One TV is enough for most homes; keep scanning a bit is wasteful
    // but a second TV may exist — finish the sweep, it is only seconds.
  }
  return { found, phoneIp };
}

export async function getPhoneIp() {
  try {
    return await Network.getIpAddressAsync();
  } catch (e) {
    return null;
  }
}
