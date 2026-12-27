// Direct-to-TV LG webOS SSAP client (no PC server).
// The phone opens ws://<tv-ip>:3000, registers with LG's standard signed
// sample manifest, persists the pairing client-key, and sends SSAP
// requests + pointer-socket button presses.
import AsyncStorage from '@react-native-async-storage/async-storage';

export const STORAGE_IP = 'lg-tv-ip';
export const STORAGE_KEY = 'lg-tv-key';

// LG's standard signed sample manifest (same one lgtv2 / Home Assistant use).
// The signed block must stay byte-identical in content or the TV rejects it.
export const MANIFEST = {
  manifestVersion: 1,
  appVersion: '1.1',
  signed: {
    created: '20140509',
    appId: 'com.lge.test',
    vendorId: 'com.lge',
    localizedAppNames: {
      '': 'LG Remote App',
      'ko-KR': '리모컨 앱',
      'zxx-XX': 'ЛГ Rэмotэ AПП',
    },
    localizedVendorNames: { '': 'LG Electronics' },
    permissions: [
      'TEST_SECURE',
      'CONTROL_INPUT_TEXT',
      'CONTROL_MOUSE_AND_KEYBOARD',
      'READ_INSTALLED_APPS',
      'READ_LGE_SDX',
      'READ_NOTIFICATIONS',
      'SEARCH',
      'WRITE_SETTINGS',
      'WRITE_NOTIFICATION_ALERT',
      'CONTROL_POWER',
      'READ_CURRENT_CHANNEL',
      'READ_RUNNING_APPS',
      'READ_UPDATE_INFO',
      'UPDATE_FROM_REMOTE_APP',
      'READ_LGE_TV_INPUT_EVENTS',
      'READ_TV_CURRENT_TIME',
    ],
    serial: '2f930e2d2cfe083771f68e4fe7bb07',
  },
  permissions: [
    'LAUNCH',
    'LAUNCH_WEBAPP',
    'APP_TO_APP',
    'CLOSE',
    'TEST_OPEN',
    'TEST_PROTECTED',
    'CONTROL_AUDIO',
    'CONTROL_DISPLAY',
    'CONTROL_INPUT_JOYSTICK',
    'CONTROL_INPUT_MEDIA_RECORDING',
    'CONTROL_INPUT_MEDIA_PLAYBACK',
    'CONTROL_INPUT_TV',
    'CONTROL_POWER',
    'READ_APP_STATUS',
    'READ_CURRENT_CHANNEL',
    'READ_INPUT_DEVICE_LIST',
    'READ_NETWORK_STATE',
    'READ_RUNNING_APPS',
    'READ_TV_CHANNEL_LIST',
    'WRITE_NOTIFICATION_TOAST',
    'READ_POWER_STATE',
    'READ_COUNTRY_INFO',
    'CONTROL_INPUT_TEXT',
    'CONTROL_MOUSE_AND_KEYBOARD',
    'READ_INSTALLED_APPS',
  ],
  signatures: [
    {
      signatureVersion: 1,
      signature:
        'eyJhbGdvcml0aG0iOiJSU0EtU0hBMjU2Iiwia2V5SWQiOiJ0ZXN0LXNpZ25pbmctY2VydCIsInNpZ25hdHVyZVZlcnNpb24iOjF9.hrVRgjCwXVvE2OOSpDZ58hR+59aFNwYDyjQgKk3auukd7pcegmE2CzPCa0bJ0ZsRAcKkCTJrWo5iDzNhMBWRyaMOv5zWSrthlf7G128qvIlpMT0YNY+n/FaOHE73uLrS/g7swl3/qH/BGFG2Hu4RlL48eb3lLKqTt2xKHdCs6Cd4RMfJPYnzgvI4BNrFUKsjkcu+WD4OO2A27Pq1n50cMchmcaXadJhGrOqH5YmHdOCj5NSHzJYrsW0HPlpuAx/ECMeIZYDh6RMqaFM2DXzdKX9NmmyqzJ3o/0lkk/N97gfVRLW5hA29yeAwaCViZNCP8iC9aO0q9fQojoa7NQnAtw==',
    },
  ],
};

const FIRST_RESPONSE_TIMEOUT = 8000; // socket open -> first TV reply
const PAIRING_TIMEOUT = 60000; // waiting for user to accept on TV
const REQUEST_TIMEOUT = 10000;

export class LGTV {
  // onState(status, detail): 'connecting' | 'pairing' | 'connected' |
  //                          'disconnected' | 'error'
  constructor(onState) {
    this.onState = onState || (() => {});
    this.ws = null;
    this.pointerWs = null;
    this.pointerPromise = null;
    this.connected = false;
    this.ip = null;
    this.seq = 0;
    this.pending = new Map(); // id -> {resolve, reject, timer}
    this.manualClose = false;
    this.gen = 0; // increments per connect/disconnect; stale events ignored
  }

  async connect(ip) {
    const urls = [`ws://${ip}:3000`, `wss://${ip}:3001`];
    let lastErr = null;
    const errors = [];
    for (let i = 0; i < urls.length; i++) {
      this._suppressError = i < urls.length - 1; // only surface final failure
      try {
        return await this._connectOnce(ip, urls[i]);
      } catch (e) {
        lastErr = e;
        errors.push(e.message);
        // If TV showed pairing prompt / rejected pairing, don't retry on wss.
        if (/pairing|403|reject/i.test(e.message)) break;
      }
    }
    this._suppressError = false;
    this.onState('error', { ip, message: errors.join('  |  ') || 'Connect failed' });
    throw lastErr || new Error('Connect failed');
  }

  async _connectOnce(ip, url) {
    this.disconnect(true); // clean any previous attempt, silently
    const gen = ++this.gen;
    this.manualClose = false;
    this.ip = ip;
    this.onState('connecting', { ip });

    let clientKey = null;
    try {
      clientKey = await AsyncStorage.getItem(STORAGE_KEY);
    } catch (e) {
      /* storage unavailable: pair fresh */
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      let opened = false;
      let firstTimer = null;
      let pairingTimer = null;

      const fail = (err) => {
        if (settled || gen !== this.gen) return; // stale attempt: ignore
        settled = true;
        clearTimeout(firstTimer);
        clearTimeout(pairingTimer);
        try {
          if (this.ws) this.ws.close();
        } catch (e) {}
        this.ws = null;
        this.connected = false;
        if (!this._suppressError) this.onState('error', { ip, message: err.message });
        reject(err);
      };

      let ws;
      try {
        ws = new WebSocket(url, null, { headers: { Origin: 'null' } }); // TV closes 1008 'invalid origin' unless Origin is 'null'
      } catch (e) {
        fail(new Error('Invalid TV IP address'));
        return;
      }
      this.ws = ws;

      firstTimer = setTimeout(() => {
        fail(new Error(`${url} — TV theke response ashe ni (timeout)`));
      }, FIRST_RESPONSE_TIMEOUT);

      ws.onopen = () => {
        if (gen !== this.gen) return;
        opened = true;
        const payload = {
          forcePairing: false,
          pairingType: 'PROMPT',
          manifest: MANIFEST,
        };
        if (clientKey) payload['client-key'] = clientKey;
        ws.send(
          JSON.stringify({ type: 'register', id: 'register_0', payload })
        );
      };

      ws.onmessage = async (event) => {
        if (gen !== this.gen) return;
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch (e) {
          return;
        }

        if (!settled) {
          // Registration phase
          if (msg.type === 'response') {
            // TV is showing the pairing prompt (or about to register).
            clearTimeout(firstTimer);
            this.onState('pairing', { ip });
            clearTimeout(pairingTimer);
            pairingTimer = setTimeout(() => {
              fail(new Error('Pairing timeout — TV screen-e Allow chap dao ni'));
            }, PAIRING_TIMEOUT);
            return;
          }
          if (msg.type === 'registered') {
            settled = true;
            clearTimeout(firstTimer);
            clearTimeout(pairingTimer);
            this.connected = true;
            const key = msg.payload && msg.payload['client-key'];
            try {
              await AsyncStorage.setItem(STORAGE_IP, ip);
              if (key) await AsyncStorage.setItem(STORAGE_KEY, key);
            } catch (e) {}
            this.onState('connected', { ip });
            resolve(true);
            return;
          }
          if (msg.type === 'error') {
            fail(
              new Error(
                msg.error ||
                  'TV pairing reject koreche — abar try kore TV-te Allow chap dao'
              )
            );
            return;
          }
          return;
        }

        // Normal operation: match request/response by id
        if (msg.id && this.pending.has(msg.id)) {
          const entry = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.type === 'error') {
            entry.reject(new Error(msg.error || 'TV command failed'));
          } else {
            entry.resolve(msg.payload || {});
          }
        }
      };

      ws.onerror = (event) => {
        if (!settled) {
          const detail = event && event.message ? `: ${event.message}` : '';
          fail(new Error(`${url} — socket error${detail}`));
        }
      };

      ws.onclose = (event) => {
        if (gen !== this.gen) return; // an older socket closing: not our problem
        const wasConnected = this.connected;
        this.connected = false;
        this._dropPointer();
        this._rejectAll(new Error('TV disconnected'));
        if (!settled) {
          const code = event && event.code ? ` code ${event.code}` : '';
          const reason = event && event.reason ? ` "${event.reason}"` : '';
          const stage = opened ? 'register er por bondho' : 'open howar agei bondho';
          fail(new Error(`${url} — connection bondho (${stage}${code}${reason})`));
        } else if (!this.manualClose && wasConnected) {
          this.onState('disconnected', { ip: this.ip });
        }
      };
    });
  }

  request(uri, payload) {
    return new Promise((resolve, reject) => {
      if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('TV connected na'));
        return;
      }
      const id = `req_${++this.seq}`;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('TV response timeout'));
      }, REQUEST_TIMEOUT);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(
          JSON.stringify({
            type: 'request',
            id,
            uri,
            payload: payload || {},
          })
        );
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      }
    });
  }

  // Pointer input socket is fetched once and cached/reused.
  _getPointerSocket() {
    if (this.pointerWs && this.pointerWs.readyState === WebSocket.OPEN) {
      return Promise.resolve(this.pointerWs);
    }
    if (this.pointerPromise) return this.pointerPromise;

    this.pointerPromise = (async () => {
      const res = await this.request(
        'ssap://com.webos.service.networkinput/getPointerInputSocket'
      );
      const socketPath = res && res.socketPath;
      if (!socketPath) throw new Error('Pointer socket pawa jay ni');
      const sock = new WebSocket(socketPath);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Pointer socket timeout')),
          REQUEST_TIMEOUT
        );
        sock.onopen = () => {
          clearTimeout(timer);
          resolve();
        };
        sock.onerror = () => {
          clearTimeout(timer);
          reject(new Error('Pointer socket error'));
        };
      });
      sock.onclose = () => {
        if (this.pointerWs === sock) this.pointerWs = null;
      };
      sock.onerror = () => {
        if (this.pointerWs === sock) this.pointerWs = null;
      };
      this.pointerWs = sock;
      return sock;
    })();

    // Clear the in-flight promise once settled so failures can retry.
    this.pointerPromise
      .catch(() => {})
      .finally(() => {
        this.pointerPromise = null;
      });

    return this.pointerPromise;
  }

  async sendButton(name) {
    if (!this.connected) throw new Error('TV connected na');
    const sock = await this._getPointerSocket();
    sock.send(`type:button\nname:${name}\n\n`);
  }

  _dropPointer() {
    if (this.pointerWs) {
      try {
        this.pointerWs.close();
      } catch (e) {}
      this.pointerWs = null;
    }
    this.pointerPromise = null;
  }

  _rejectAll(err) {
    this.pending.forEach((entry) => {
      clearTimeout(entry.timer);
      entry.reject(err);
    });
    this.pending.clear();
  }

  disconnect(silent) {
    this.gen++; // invalidate handlers of any in-flight attempt
    this.manualClose = true;
    this._dropPointer();
    this._rejectAll(new Error('Disconnected'));
    if (this.ws) {
      try {
        this.ws.close();
      } catch (e) {}
      this.ws = null;
    }
    const was = this.connected;
    this.connected = false;
    if (!silent && was) this.onState('disconnected', { ip: this.ip });
  }
}
