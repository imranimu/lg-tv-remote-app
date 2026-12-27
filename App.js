import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import Slider from '@react-native-community/slider';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';

import { C, GRADIENT } from './src/theme';
import { LGTV, STORAGE_IP } from './src/lgtv';
import { scanForTVs, getPhoneIp } from './src/scan';
import { runDebug, runRegisterDebug } from './src/debug';

const APPS = [
  { id: 'netflix', name: 'Netflix', mark: 'N', colors: ['#e50914', '#7f1d1d'] },
  { id: 'youtube.leanback.v4', name: 'YouTube', mark: '▶', colors: ['#ff3d3d', '#b91c1c'] },
  { id: 'amazon', name: 'Prime', mark: 'a', colors: ['#00a8e1', '#075985'] },
  { id: 'com.disney.disneyplus-prod', name: 'Disney+', mark: 'D+', colors: ['#1e3a8a', '#0ea5e9'] },
  { id: 'com.apple.appletv', name: 'Apple TV', mark: '', colors: ['#3f3f46', '#09090b'] },
  { id: 'hotstar', name: 'Hotstar', mark: '★', colors: ['#7c3aed', '#312e81'] },
  { id: 'com.spotify.spotify', name: 'Spotify', mark: '♫', colors: ['#1db954', '#14532d'] },
  { id: 'com.webos.app.browser', name: 'Browser', mark: '◎', colors: ['#06b6d4', '#155e75'] },
];

const COLOURS = [
  { name: 'RED', label: 'Red', color: '#ef4444' },
  { name: 'GREEN', label: 'Green', color: '#22c55e' },
  { name: 'YELLOW', label: 'Yellow', color: '#eab308' },
  { name: 'BLUE', label: 'Blue', color: '#3b82f6' },
];

function buzz() {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

/* Button with press-and-hold repeat (D-pad / volume / channel). */
function HoldButton({ onFire, style, children, disabled }) {
  const delayRef = useRef(null);
  const repeatRef = useRef(null);

  const stop = () => {
    if (delayRef.current) clearTimeout(delayRef.current);
    if (repeatRef.current) clearInterval(repeatRef.current);
    delayRef.current = null;
    repeatRef.current = null;
  };
  useEffect(() => stop, []);

  return (
    <Pressable
      disabled={disabled}
      onPressIn={() => {
        buzz();
        onFire();
        delayRef.current = setTimeout(() => {
          repeatRef.current = setInterval(onFire, 170);
        }, 420);
      }}
      onPressOut={stop}
      style={({ pressed }) => [style, pressed && styles.pressed]}
    >
      {children}
    </Pressable>
  );
}

function TapButton({ onPress, style, children, disabled }) {
  return (
    <Pressable
      disabled={disabled}
      onPress={() => {
        buzz();
        onPress();
      }}
      style={({ pressed }) => [style, pressed && styles.pressed]}
    >
      {children}
    </Pressable>
  );
}

export default function App() {
  const [status, setStatus] = useState('disconnected'); // connecting|pairing|connected|disconnected|error
  const [ipInput, setIpInput] = useState('');
  const [connectedIp, setConnectedIp] = useState(null);
  const [volume, setVolume] = useState(0);
  const [muted, setMuted] = useState(false);
  const [inputs, setInputs] = useState(null);
  const [toastMsg, setToastMsg] = useState('');
  const [lastError, setLastError] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanPct, setScanPct] = useState(0);
  const [foundTvs, setFoundTvs] = useState([]);
  const [phoneIp, setPhoneIp] = useState(null);
  const [debugLines, setDebugLines] = useState([]);
  const [debugging, setDebugging] = useState(false);
  const toastTimer = useRef(null);
  const volSyncTimer = useRef(null);
  const silentRef = useRef(false);

  const toast = useCallback((msg) => {
    setToastMsg(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(''), 3000);
  }, []);

  const tvRef = useRef(null);
  if (!tvRef.current) {
    tvRef.current = new LGTV((s, detail) => {
      setStatus(s);
      if (s === 'connected') {
        setConnectedIp(detail.ip);
        setLastError('');
        if (!silentRef.current) toast('✅ TV connected!');
        silentRef.current = false;
      }
      if (s === 'disconnected') setConnectedIp(null);
      if (s === 'error') {
        setConnectedIp(null);
        if (detail.message) setLastError(detail.message);
        if (!silentRef.current && detail.message) toast('❌ ' + detail.message);
        silentRef.current = false;
      }
    });
  }
  const tv = tvRef.current;
  const connected = status === 'connected';
  const busy = status === 'connecting' || status === 'pairing';

  const syncVolume = useCallback(async () => {
    try {
      const s = await tv.request('ssap://audio/getStatus');
      if (typeof s.volume === 'number') setVolume(s.volume);
      if (typeof s.mute === 'boolean') setMuted(s.mute);
    } catch (e) {
      /* volume sync is best-effort */
    }
  }, [tv]);

  const scheduleVolSync = useCallback(() => {
    if (volSyncTimer.current) clearTimeout(volSyncTimer.current);
    volSyncTimer.current = setTimeout(syncVolume, 300);
  }, [syncVolume]);

  useEffect(() => {
    if (connected) syncVolume();
  }, [connected, syncVolume]);

  // Restore last IP and auto-connect once on start.
  useEffect(() => {
    (async () => {
      try {
        const saved = await AsyncStorage.getItem(STORAGE_IP);
        if (saved) {
          setIpInput(saved);
          silentRef.current = true;
          tv.connect(saved).catch(() => {});
        }
      } catch (e) {}
    })();
    return () => tv.disconnect(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const connect = async () => {
    if (busy) return; // a connect/pairing attempt is already running
    const ip = ipInput.trim();
    if (!ip) {
      toast('Age TV-r IP address dao');
      return;
    }
    silentRef.current = false;
    try {
      await tv.connect(ip);
    } catch (e) {
      /* error already shown via onState toast */
    }
  };

  const scan = async () => {
    if (scanning || busy) return;
    setScanning(true);
    setScanPct(0);
    setFoundTvs([]);
    setLastError('');
    try {
      const { found } = await scanForTVs({
        onProgress: (done, total) => setScanPct(Math.round((done / total) * 100)),
        onFound: (ip) => setFoundTvs((prev) => (prev.includes(ip) ? prev : [...prev, ip])),
      });
      if (!found.length) {
        toast('Scan-e kono TV pawa jay ni — TV on ache kina, same Wi-Fi kina dekho');
      } else if (found.length === 1) {
        setIpInput(found[0]);
        toast('📺 TV pawa geche: ' + found[0]);
      }
    } catch (e) {
      toast('❌ ' + e.message);
    } finally {
      setScanning(false);
    }
  };

  const debug = async () => {
    if (debugging) return;
    const ip = ipInput.trim();
    if (!ip) { toast('Age TV IP ta dao bro'); return; }
    setDebugging(true);
    setDebugLines(['Test cholche…']);
    try {
      const base = await runDebug(ip);
      setDebugLines(base);
      const reg = await runRegisterDebug(ip);
      setDebugLines(base.concat(reg));
    } catch (e) {
      setDebugLines(['Debug error: ' + e.message]);
    } finally {
      setDebugging(false);
    }
  };

  const disconnect = () => {
    tv.disconnect();
    setStatus('disconnected');
    setConnectedIp(null);
    setInputs(null);
    toast('Disconnected');
  };

  /* Command helpers — every failure surfaces in the toast. */
  const req = useCallback(
    (uri, payload) => {
      tv.request(uri, payload).catch((e) => toast('⚠ ' + e.message));
    },
    [tv, toast]
  );
  const btn = useCallback(
    (name) => {
      tv.sendButton(name).catch((e) => toast('⚠ ' + e.message));
    },
    [tv, toast]
  );

  const toggleMute = async () => {
    try {
      const s = await tv.request('ssap://audio/getStatus');
      const next = !s.mute;
      await tv.request('ssap://audio/setMute', { mute: next });
      setMuted(next);
    } catch (e) {
      toast('⚠ ' + e.message);
    }
  };

  const loadInputs = async () => {
    setInputs('loading');
    try {
      const res = await tv.request('ssap://tv/getExternalInputList');
      setInputs(res.devices || []);
    } catch (e) {
      setInputs([]);
      toast('⚠ ' + e.message);
    }
  };

  const statusMeta = {
    connected: { text: 'Connected', color: C.greenSoft, dot: C.green },
    connecting: { text: 'Connecting…', color: C.amberSoft, dot: C.amber },
    pairing: { text: 'Pairing…', color: C.amberSoft, dot: C.amber },
    error: { text: 'Error', color: C.redSoft, dot: C.red },
    disconnected: { text: 'Disconnected', color: C.muted, dot: '#55556e' },
  }[status];

  const systemBtn = (icon, label, onPress, danger) => (
    <TapButton
      key={label}
      onPress={onPress}
      style={[styles.sysBtn, danger && styles.sysBtnDanger]}
    >
      <Ionicons name={icon} size={22} color={danger ? C.redSoft : C.text} />
      <Text style={[styles.sysLabel, danger && { color: C.redSoft }]}>{label}</Text>
    </TapButton>
  );

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      {/* ambient glows */}
      <View style={[styles.glow, styles.glowViolet]} />
      <View style={[styles.glow, styles.glowCyan]} />

      <SafeAreaView style={styles.safe}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Header */}
          <View style={styles.header}>
            <LinearGradient colors={GRADIENT} style={styles.logo}>
              <Ionicons name="tv" size={24} color="#fff" />
            </LinearGradient>
            <View style={{ flex: 1 }}>
              <Text style={styles.h1}>LG TV Remote</Text>
              <Text style={styles.sub}>webOS Wi-Fi control</Text>
            </View>
            <View style={styles.statusPill}>
              <View style={[styles.statusDot, { backgroundColor: statusMeta.dot }]} />
              <Text style={[styles.statusText, { color: statusMeta.color }]}>
                {statusMeta.text}
              </Text>
            </View>
          </View>

          {/* Connect card / connected bar */}
          <View style={styles.card}>
            {connected ? (
              <View style={styles.connectedBar}>
                <View style={styles.tvIco}>
                  <Ionicons name="tv-outline" size={20} color={C.greenSoft} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.connectedTitle}>LG TV · {connectedIp}</Text>
                  <Text style={styles.connectedSub}>Connected · ready to control</Text>
                </View>
                <TapButton onPress={disconnect} style={styles.disconnectBtn}>
                  <Text style={styles.disconnectText}>Disconnect</Text>
                </TapButton>
              </View>
            ) : (
              <>
                <Text style={styles.cardTitle}>CONNECT TO YOUR TV</Text>
                {!!phoneIp && (
                  <Text style={[styles.hint, { marginTop: 0, marginBottom: 10 }]}>
                    📱 Phone IP: {phoneIp}
                  </Text>
                )}
                <View style={styles.connectRow}>
                  <TextInput
                    style={styles.ipInput}
                    value={ipInput}
                    onChangeText={setIpInput}
                    placeholder="TV IP · e.g. 192.168.1.10"
                    placeholderTextColor={C.faint}
                    keyboardType="decimal-pad"
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="go"
                    onSubmitEditing={connect}
                    editable={!busy}
                  />
                  <Pressable
                    onPress={connect}
                    disabled={busy}
                    style={({ pressed }) => [
                      styles.connectBtnWrap,
                      pressed && styles.pressed,
                      busy && { opacity: 0.6 },
                    ]}
                  >
                    <LinearGradient colors={GRADIENT} style={styles.connectBtn}>
                      {busy ? (
                        <ActivityIndicator color="#fff" size="small" />
                      ) : (
                        <Text style={styles.connectBtnText}>Connect</Text>
                      )}
                    </LinearGradient>
                  </Pressable>
                  <Pressable
                    onPress={scan}
                    disabled={scanning || busy}
                    style={({ pressed }) => [
                      styles.scanBtn,
                      pressed && styles.pressed,
                      (scanning || busy) && { opacity: 0.6 },
                    ]}
                  >
                    {scanning ? (
                      <ActivityIndicator color="#a5f3fc" size="small" />
                    ) : (
                      <Text style={styles.scanBtnText}>Scan</Text>
                    )}
                  </Pressable>
                </View>
                <Pressable onPress={debug} disabled={debugging} style={styles.debugBtn}>
                  <Text style={styles.debugBtnText}>
                    {debugging ? 'Test cholche…' : '🔧 Debug test chalao'}
                  </Text>
                </Pressable>
                {debugLines.length > 0 && (
                  <View style={styles.debugBox}>
                    {debugLines.map((l, i) => (
                      <Text key={i} style={styles.debugLine}>{l}</Text>
                    ))}
                  </View>
                )}
                {scanning && (
                  <Text style={styles.hint}>🔍 Network scan hocche… {scanPct}%</Text>
                )}
                {foundTvs.length > 0 && (
                  <View style={styles.chipsRow}>
                    {foundTvs.map((ip) => (
                      <Pressable
                        key={ip}
                        style={styles.foundChip}
                        onPress={() => {
                          setIpInput(ip);
                          silentRef.current = false;
                          tv.connect(ip).catch(() => {});
                        }}
                      >
                        <Text style={styles.foundChipText}>📺 {ip}</Text>
                      </Pressable>
                    ))}
                  </View>
                )}
                {!!lastError && status !== 'pairing' && (
                  <Text style={[styles.hint, { color: C.redSoft }]}>⚠ {lastError}</Text>
                )}
                {status === 'pairing' ? (
                  <Text style={[styles.hint, { color: C.amberSoft }]}>
                    📺 TV screen-e pairing prompt esheche — <Text style={{ fontWeight: '700' }}>Allow</Text> chap dao…
                  </Text>
                ) : (
                  <Text style={styles.hint}>
                    Phone ar TV same Wi-Fi te thakte hobe. Prothombar connect korle TV
                    screen-e pairing prompt asbe — Allow chaplei hobe, erpor IP mone
                    rekhe auto-connect korbe.
                  </Text>
                )}
              </>
            )}
          </View>

          {/* Remote (dimmed until connected) */}
          <View
            pointerEvents={connected ? 'auto' : 'none'}
            style={{ opacity: connected ? 1 : 0.38 }}
          >
            {/* Power + system */}
            <View style={styles.card}>
              <View style={styles.row5}>
                {systemBtn('power', 'Power', () => req('ssap://system/turnOff'), true)}
                {systemBtn('home', 'Home', () => btn('HOME'))}
                {systemBtn('arrow-back', 'Back', () => btn('BACK'))}
                {systemBtn('menu', 'Menu', () => btn('MENU'))}
                {systemBtn('close', 'Exit', () => btn('EXIT'))}
              </View>
            </View>

            {/* D-pad */}
            <View style={[styles.card, styles.dpadCard]}>
              <View style={styles.dpad}>
                <View style={styles.dpadCell} />
                <HoldButton onFire={() => btn('UP')} style={[styles.dpadBtn, styles.dpadUp]}>
                  <Ionicons name="chevron-up" size={28} color="#b9b9cf" />
                </HoldButton>
                <View style={styles.dpadCell} />
                <HoldButton onFire={() => btn('LEFT')} style={[styles.dpadBtn, styles.dpadLeft]}>
                  <Ionicons name="chevron-back" size={28} color="#b9b9cf" />
                </HoldButton>
                <Pressable
                  onPress={() => {
                    buzz();
                    btn('ENTER');
                  }}
                  style={({ pressed }) => [styles.okWrap, pressed && styles.pressed]}
                >
                  <LinearGradient colors={GRADIENT} style={styles.okBtn}>
                    <Text style={styles.okText}>OK</Text>
                  </LinearGradient>
                </Pressable>
                <HoldButton onFire={() => btn('RIGHT')} style={[styles.dpadBtn, styles.dpadRight]}>
                  <Ionicons name="chevron-forward" size={28} color="#b9b9cf" />
                </HoldButton>
                <View style={styles.dpadCell} />
                <HoldButton onFire={() => btn('DOWN')} style={[styles.dpadBtn, styles.dpadDown]}>
                  <Ionicons name="chevron-down" size={28} color="#b9b9cf" />
                </HoldButton>
                <View style={styles.dpadCell} />
              </View>
              <Text style={styles.dpadHint}>Tip: button dhore rakhle repeat hobe</Text>
            </View>

            {/* Volume + channel */}
            <View style={styles.card}>
              <View style={styles.rockers}>
                <View style={styles.rocker}>
                  <Text style={styles.rockerLabel}>VOLUME</Text>
                  <HoldButton
                    onFire={() => {
                      req('ssap://audio/volumeUp');
                      scheduleVolSync();
                    }}
                    style={styles.rockerBtn}
                  >
                    <Ionicons name="volume-medium" size={20} color={C.text} />
                    <Text style={styles.rockerBtnText}>+</Text>
                  </HoldButton>
                  <TapButton
                    onPress={toggleMute}
                    style={[styles.rockerMid, muted && styles.rockerMidMuted]}
                  >
                    <Ionicons
                      name="volume-mute"
                      size={17}
                      color={muted ? C.redSoft : C.muted}
                    />
                    <Text style={[styles.rockerMidText, muted && { color: C.redSoft }]}>
                      {muted ? 'Unmute' : 'Mute'}
                    </Text>
                  </TapButton>
                  <HoldButton
                    onFire={() => {
                      req('ssap://audio/volumeDown');
                      scheduleVolSync();
                    }}
                    style={styles.rockerBtn}
                  >
                    <Ionicons name="volume-low" size={20} color={C.text} />
                    <Text style={styles.rockerBtnText}>−</Text>
                  </HoldButton>
                </View>

                <View style={styles.rocker}>
                  <Text style={styles.rockerLabel}>CHANNEL</Text>
                  <HoldButton
                    onFire={() => req('ssap://tv/channelUp')}
                    style={styles.rockerBtn}
                  >
                    <Text style={styles.rockerBtnText}>CH +</Text>
                  </HoldButton>
                  <TapButton onPress={loadInputs} style={styles.rockerMid}>
                    <Ionicons name="radio-outline" size={17} color={C.muted} />
                    <Text style={styles.rockerMidText}>Input</Text>
                  </TapButton>
                  <HoldButton
                    onFire={() => req('ssap://tv/channelDown')}
                    style={styles.rockerBtn}
                  >
                    <Text style={styles.rockerBtnText}>CH −</Text>
                  </HoldButton>
                </View>
              </View>

              <View style={styles.sliderRow}>
                <Ionicons name="volume-low" size={18} color={C.muted} />
                <Slider
                  style={{ flex: 1 }}
                  minimumValue={0}
                  maximumValue={100}
                  step={1}
                  value={volume}
                  onValueChange={(v) => setVolume(Math.round(v))}
                  onSlidingComplete={(v) =>
                    req('ssap://audio/setVolume', { volume: Math.round(v) })
                  }
                  minimumTrackTintColor={C.accent1}
                  maximumTrackTintColor="rgba(255,255,255,0.14)"
                  thumbTintColor="#ffffff"
                />
                <Text style={styles.volValue}>{volume}</Text>
              </View>

              {inputs === 'loading' && (
                <View style={styles.inputsRow}>
                  <ActivityIndicator color={C.accent2} size="small" />
                  <Text style={styles.hint}>Inputs load hocche…</Text>
                </View>
              )}
              {Array.isArray(inputs) && inputs.length > 0 && (
                <View style={styles.chips}>
                  {inputs.map((d) => (
                    <TapButton
                      key={d.id}
                      style={styles.chip}
                      onPress={() => {
                        toast((d.label || d.id) + '-e switch hocche…');
                        req('ssap://tv/switchInput', { inputId: d.id });
                      }}
                    >
                      <Text style={styles.chipText}>{d.label || d.id}</Text>
                    </TapButton>
                  ))}
                </View>
              )}
              {Array.isArray(inputs) && inputs.length === 0 && (
                <Text style={[styles.hint, { marginTop: 12 }]}>Kono input pawa jay ni</Text>
              )}
            </View>

            {/* Media */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>MEDIA</Text>
              <View style={styles.row5}>
                <TapButton onPress={() => btn('REWIND')} style={styles.mediaBtn}>
                  <Ionicons name="play-skip-back" size={21} color={C.text} />
                </TapButton>
                <Pressable
                  onPress={() => {
                    buzz();
                    req('ssap://media.controls/play');
                  }}
                  style={({ pressed }) => [styles.mediaBtn, styles.mediaPlay, pressed && styles.pressed]}
                >
                  <LinearGradient colors={GRADIENT} style={styles.mediaPlayInner}>
                    <Ionicons name="play" size={21} color="#fff" />
                  </LinearGradient>
                </Pressable>
                <TapButton onPress={() => req('ssap://media.controls/pause')} style={styles.mediaBtn}>
                  <Ionicons name="pause" size={21} color={C.text} />
                </TapButton>
                <TapButton onPress={() => req('ssap://media.controls/stop')} style={styles.mediaBtn}>
                  <Ionicons name="stop" size={21} color={C.text} />
                </TapButton>
                <TapButton onPress={() => btn('FASTFORWARD')} style={styles.mediaBtn}>
                  <Ionicons name="play-skip-forward" size={21} color={C.text} />
                </TapButton>
              </View>
            </View>

            {/* Apps */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>APPS</Text>
              <View style={styles.appsGrid}>
                {APPS.map((app) => (
                  <TapButton
                    key={app.id}
                    style={styles.appBtn}
                    onPress={() => {
                      toast(app.name + ' khulche…');
                      req('ssap://system.launcher/launch', { id: app.id });
                    }}
                  >
                    <LinearGradient colors={app.colors} style={styles.appMark}>
                      {app.mark ? (
                        <Text style={styles.appMarkText}>{app.mark}</Text>
                      ) : (
                        <Ionicons name="logo-apple" size={20} color="#fff" />
                      )}
                    </LinearGradient>
                    <Text style={styles.appName}>{app.name}</Text>
                  </TapButton>
                ))}
              </View>
            </View>

            {/* Colour buttons */}
            <View style={styles.card}>
              <View style={styles.colourRow}>
                {COLOURS.map((c) => (
                  <TapButton
                    key={c.name}
                    onPress={() => btn(c.name)}
                    style={[
                      styles.colourBtn,
                      {
                        backgroundColor: c.color + '26',
                        borderColor: c.color + '66',
                      },
                    ]}
                  >
                    <View style={[styles.colourDot, { backgroundColor: c.color }]} />
                    <Text style={[styles.colourText, { color: c.color }]}>{c.label}</Text>
                  </TapButton>
                ))}
              </View>
            </View>
          </View>

          <Text style={styles.footer}>LG TV Remote · same Wi-Fi network-e kaj kore</Text>
        </ScrollView>
      </SafeAreaView>

      {/* Toast */}
      {!!toastMsg && (
        <View style={styles.toast}>
          <Text style={styles.toastText} numberOfLines={2}>
            {toastMsg}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  safe: { flex: 1 },
  scroll: { padding: 16, paddingBottom: 28 },
  glow: { position: 'absolute', width: 320, height: 320, borderRadius: 160, opacity: 0.5 },
  glowViolet: { backgroundColor: 'rgba(124,58,237,0.20)', top: -140, left: -110 },
  glowCyan: { backgroundColor: 'rgba(6,182,212,0.14)', bottom: -140, right: -110 },
  pressed: { opacity: 0.75, transform: [{ scale: 0.96 }] },

  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6, marginBottom: 10 },
  logo: {
    width: 46, height: 46, borderRadius: 15,
    alignItems: 'center', justifyContent: 'center',
  },
  h1: { color: C.text, fontSize: 19, fontWeight: '700' },
  sub: { color: C.muted, fontSize: 12, marginTop: 2 },
  statusPill: {
    flexDirection: 'row', alignItems: 'center', gap: 7,
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: 99,
    backgroundColor: C.card, borderWidth: 1, borderColor: C.cardBorder,
  },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { fontSize: 12, fontWeight: '600' },

  card: {
    backgroundColor: C.card,
    borderWidth: 1, borderColor: C.cardBorder,
    borderRadius: 22, padding: 16, marginBottom: 14,
  },
  cardTitle: {
    color: C.muted, fontSize: 11, fontWeight: '700',
    letterSpacing: 1.6, marginBottom: 12,
  },
  hint: { color: C.muted, fontSize: 12.5, lineHeight: 18, marginTop: 10 },

  connectRow: { flexDirection: 'row', gap: 8 },
  ipInput: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.35)',
    borderWidth: 1, borderColor: C.cardBorder, borderRadius: 14,
    paddingHorizontal: 14, paddingVertical: 13,
    color: C.text, fontSize: 16,
  },
  connectBtnWrap: { borderRadius: 14, overflow: 'hidden' },
  connectBtn: {
    paddingHorizontal: 22, paddingVertical: 14,
    alignItems: 'center', justifyContent: 'center', minWidth: 104,
  },
  connectBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  scanBtn: {
    borderRadius: 14, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(6,182,212,0.12)', borderWidth: 1, borderColor: 'rgba(6,182,212,0.4)',
  },
  scanBtnText: { color: '#a5f3fc', fontWeight: '700', fontSize: 15 },
  debugBtn: { marginTop: 12, alignSelf: 'flex-start' },
  debugBtnText: { color: C.muted, fontWeight: '600', fontSize: 13 },
  debugBox: {
    marginTop: 10, borderRadius: 12, padding: 12,
    backgroundColor: 'rgba(255,255,255,0.04)', borderWidth: 1, borderColor: C.cardBorder,
  },
  debugLine: { color: C.text, fontSize: 12.5, lineHeight: 19, fontFamily: 'monospace' },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  foundChip: {
    borderRadius: 99, paddingHorizontal: 14, paddingVertical: 8,
    backgroundColor: 'rgba(6,182,212,0.14)', borderWidth: 1, borderColor: 'rgba(6,182,212,0.45)',
  },
  foundChipText: { color: '#a5f3fc', fontWeight: '700', fontSize: 13 },

  connectedBar: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  tvIco: {
    width: 38, height: 38, borderRadius: 12,
    backgroundColor: 'rgba(34,197,94,0.14)',
    borderWidth: 1, borderColor: 'rgba(34,197,94,0.35)',
    alignItems: 'center', justifyContent: 'center',
  },
  connectedTitle: { color: C.text, fontSize: 15, fontWeight: '700' },
  connectedSub: { color: C.muted, fontSize: 12, marginTop: 2 },
  disconnectBtn: {
    borderWidth: 1, borderColor: 'rgba(239,68,68,0.4)',
    backgroundColor: 'rgba(239,68,68,0.10)',
    paddingHorizontal: 14, paddingVertical: 9, borderRadius: 12,
  },
  disconnectText: { color: C.redSoft, fontWeight: '600', fontSize: 13 },

  row5: { flexDirection: 'row', gap: 8 },
  sysBtn: {
    flex: 1, minHeight: 62, borderRadius: 16,
    backgroundColor: C.btn, borderWidth: 1, borderColor: C.btnBorder,
    alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 10,
  },
  sysBtnDanger: {
    backgroundColor: 'rgba(239,68,68,0.14)',
    borderColor: 'rgba(239,68,68,0.4)',
  },
  sysLabel: { color: C.muted, fontSize: 11, fontWeight: '600' },

  dpadCard: { alignItems: 'center', paddingVertical: 20 },
  dpad: {
    width: 252, height: 252, borderRadius: 126,
    backgroundColor: 'rgba(255,255,255,0.045)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.13)',
    flexDirection: 'row', flexWrap: 'wrap',
  },
  dpadCell: { width: '33.333%', height: '33.333%' },
  dpadBtn: {
    width: '33.333%', height: '33.333%',
    alignItems: 'center', justifyContent: 'center',
  },
  dpadUp: { justifyContent: 'flex-start', paddingTop: 14 },
  dpadDown: { justifyContent: 'flex-end', paddingBottom: 14 },
  dpadLeft: { alignItems: 'flex-start', paddingLeft: 14 },
  dpadRight: { alignItems: 'flex-end', paddingRight: 14 },
  okWrap: { width: '33.333%', height: '33.333%', alignItems: 'center', justifyContent: 'center' },
  okBtn: {
    width: 84, height: 84, borderRadius: 42,
    alignItems: 'center', justifyContent: 'center',
  },
  okText: { color: '#fff', fontSize: 16, fontWeight: '800', letterSpacing: 1 },
  dpadHint: { color: C.faint, fontSize: 11.5, marginTop: 12 },

  rockers: { flexDirection: 'row', gap: 12 },
  rocker: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.28)',
    borderWidth: 1, borderColor: C.cardBorder,
    borderRadius: 20, padding: 8, gap: 6,
  },
  rockerLabel: {
    color: C.muted, fontSize: 10, fontWeight: '700',
    letterSpacing: 1.6, textAlign: 'center', paddingVertical: 2,
  },
  rockerBtn: {
    backgroundColor: C.btn, borderRadius: 14,
    paddingVertical: 14, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'center', gap: 6,
  },
  rockerBtnText: { color: C.text, fontSize: 15, fontWeight: '700' },
  rockerMid: {
    borderRadius: 12, paddingVertical: 10,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)',
  },
  rockerMidMuted: {
    backgroundColor: 'rgba(239,68,68,0.14)',
    borderColor: 'rgba(239,68,68,0.4)',
  },
  rockerMidText: { color: C.muted, fontSize: 13, fontWeight: '600' },

  sliderRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 },
  volValue: {
    color: C.text, fontSize: 14, fontWeight: '700',
    minWidth: 30, textAlign: 'right',
  },

  inputsRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  chip: {
    borderWidth: 1, borderColor: C.cardBorder, backgroundColor: C.btn,
    borderRadius: 99, paddingHorizontal: 15, paddingVertical: 9,
  },
  chipText: { color: C.text, fontSize: 13, fontWeight: '600' },

  mediaBtn: {
    flex: 1, minHeight: 56, borderRadius: 16,
    backgroundColor: C.btn, borderWidth: 1, borderColor: C.btnBorder,
    alignItems: 'center', justifyContent: 'center',
  },
  mediaPlay: { overflow: 'hidden', borderColor: 'transparent', padding: 0 },
  mediaPlayInner: {
    flex: 1, alignSelf: 'stretch',
    alignItems: 'center', justifyContent: 'center', borderRadius: 16,
  },

  appsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  appBtn: {
    width: '22.5%', borderRadius: 18, paddingVertical: 14,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1, borderColor: C.cardBorder,
    alignItems: 'center', gap: 7,
  },
  appMark: {
    width: 40, height: 40, borderRadius: 13,
    alignItems: 'center', justifyContent: 'center',
  },
  appMarkText: { color: '#fff', fontSize: 16, fontWeight: '800' },
  appName: { color: C.text, fontSize: 11, fontWeight: '600' },

  colourRow: { flexDirection: 'row', gap: 8 },
  colourBtn: {
    flex: 1, borderWidth: 1, borderRadius: 14, paddingVertical: 12,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
  },
  colourDot: { width: 12, height: 12, borderRadius: 6 },
  colourText: { fontSize: 12.5, fontWeight: '600' },

  footer: { color: '#4c4c62', fontSize: 11.5, textAlign: 'center', paddingTop: 2 },

  toast: {
    position: 'absolute', left: 24, right: 24, bottom: 28,
    backgroundColor: 'rgba(24,24,40,0.95)',
    borderWidth: 1, borderColor: C.cardBorder,
    borderRadius: 16, paddingHorizontal: 18, paddingVertical: 13,
    alignItems: 'center',
  },
  toastText: { color: C.text, fontSize: 14, fontWeight: '600', textAlign: 'center' },
});
