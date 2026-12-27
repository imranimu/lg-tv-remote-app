// In-app connection diagnostics: tests every path from phone to TV and
// reports plain results so failures can be pinpointed from a screenshot.
import * as Network from 'expo-network';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { MANIFEST, STORAGE_KEY } from './lgtv';

function wsProbe(url, useOrigin, timeoutMs = 3500) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let done = false;
    let ws;
    const finish = (msg) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        if (ws) ws.close();
      } catch (e) {}
      resolve(`${msg} (${Date.now() - t0}ms)`);
    };
    const timer = setTimeout(() => finish('TIMEOUT — kono response nai'), timeoutMs);
    try {
      ws = useOrigin
        ? new WebSocket(url, null, { headers: { Origin: 'http://localhost' } })
        : new WebSocket(url);
    } catch (e) {
      finish('ERROR throw: ' + e.message);
      return;
    }
    ws.onopen = () => finish('OPEN hoyeche ✅');
    ws.onerror = (e) => finish('ERROR' + (e && e.message ? ': ' + e.message : ''));
    ws.onclose = (e) => finish('CLOSE code ' + (e && e.code));
  });
}

async function httpProbe(url, timeoutMs = 3500) {
  const t0 = Date.now();
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(timer);
    return `HTTP ${res.status} (${Date.now() - t0}ms)`;
  } catch (e) {
    return `${e.name === 'AbortError' ? 'TIMEOUT' : 'ERROR: ' + e.message} (${Date.now() - t0}ms)`;
  }
}

export async function runDebug(tvIp) {
  const lines = [];
  let phoneIp = null;
  try {
    phoneIp = await Network.getIpAddressAsync();
  } catch (e) {}
  lines.push(`📱 Phone IP: ${phoneIp || 'pawa jay ni'}`);
  lines.push(`📺 TV IP: ${tvIp}`);
  if (phoneIp && tvIp) {
    const same =
      phoneIp.split('.').slice(0, 3).join('.') === tvIp.split('.').slice(0, 3).join('.');
    lines.push(same ? 'Subnet: same ✅' : 'Subnet: ALADA ⚠ (phone ar TV alada network-e)');
  }
  lines.push('ws://TV:3000 (Origin shoho): ' + (await wsProbe(`ws://${tvIp}:3000`, true)));
  lines.push('ws://TV:3000 (Origin chara): ' + (await wsProbe(`ws://${tvIp}:3000`, false)));
  lines.push('wss://TV:3001: ' + (await wsProbe(`wss://${tvIp}:3001`, true)));
  lines.push('http://TV:3000: ' + (await httpProbe(`http://${tvIp}:3000/`)));
  if (phoneIp) {
    const gw = phoneIp.split('.').slice(0, 3).join('.') + '.1';
    lines.push(`http://router (${gw}): ` + (await httpProbe(`http://${gw}/`)));
  }
  return lines;
}


// Send a real register request and log everything the TV says back.
function registerProbe(tvIp, { withKey, forcePairing }) {
  return new Promise(async (resolve) => {
    const msgs = [];
    let ws;
    let done = false;
    const finish = (tail) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { if (ws) ws.close(); } catch (e) {}
      resolve(msgs.concat(tail ? [tail] : []));
    };
    const timer = setTimeout(() => finish('…8s-e ar kichu ashe ni'), 8000);
    let key = null;
    if (withKey) {
      try { key = await AsyncStorage.getItem(STORAGE_KEY); } catch (e) {}
    }
    msgs.push(`key: ${key ? 'saved key ache' : 'key nai'}`);
    try {
      ws = new WebSocket(`ws://${tvIp}:3000`, null, { headers: { Origin: 'null' } });
    } catch (e) {
      finish('throw: ' + e.message);
      return;
    }
    ws.onopen = () => {
      const payload = { forcePairing: !!forcePairing, pairingType: 'PROMPT', manifest: MANIFEST };
      if (key) payload['client-key'] = key;
      ws.send(JSON.stringify({ type: 'register', id: 'register_0', payload }));
      msgs.push('register pathano hoyeche…');
    };
    ws.onmessage = (e) => {
      const text = String(e.data);
      msgs.push('TV bollo: ' + (text.length > 220 ? text.slice(0, 220) + '…' : text));
      if (text.includes('"registered"') || text.includes('"error"')) {
        setTimeout(() => finish(), 600);
      }
    };
    ws.onerror = (e) => msgs.push('socket ERROR' + (e && e.message ? ': ' + e.message : ''));
    ws.onclose = (e) => finish(`CLOSE code ${e && e.code}${e && e.reason ? ' "' + e.reason + '"' : ''}`);
  });
}

export async function runRegisterDebug(tvIp) {
  const lines = ['— Register test (saved key shoho) —'];
  lines.push(...(await registerProbe(tvIp, { withKey: true, forcePairing: false })));
  return lines;
}
