/* ============================================================================
 * Bluetooth LE MIDI (MMA BLE-MIDI 1.0) + Web MIDI (USB/OS) + Android Native BLE
 * + Wait-Mode Practice Engine for Piano Score Library
 * Zero external dependencies — pure Web Bluetooth, Web MIDI & Android JS Bridge
 * ============================================================================ */
(function () {
  'use strict';

  const BLE_MIDI_SERVICE = '03b80e5a-ede8-4b33-a751-6ce34ec4c700';
  const BLE_MIDI_CHAR    = '7772e5db-3868-4112-a1a9-f2669d106bf3';

  const state = {
    connected: false,
    transport: null,          // 'web-ble' | 'android-ble' | 'web-midi'
    deviceName: '',
    bleDevice: null,
    bleChar: null,
    midiAccess: null,
    activeInputs: new Map(),
    activeOutputs: new Map(),
    androidDevices: new Map(),
    scanning: false,
    // Practice preferences (persisted in localStorage)
    waitMode: false,
    muteLocalOnMidi: false,
    sendMidiOut: false,
    // Live input state
    pressedMidis: new Set(),
    pedalDown: false,
    lastEventText: '等待电钢琴按键输入...',
    // Wait-Mode runtime state
    waitTargetBeat: null,
    waitRequired: new Set(),
    waitHit: new Set(),
    waitWrongMidi: null,
    waitCompletedBeats: 0,
    waitClearedBeat: -1,
    callbacks: {},
  };

  try {
    state.waitMode        = localStorage.getItem('piano_midi_wait_mode') === '1';
    state.muteLocalOnMidi = localStorage.getItem('piano_midi_mute_local') === '1';
    state.sendMidiOut     = localStorage.getItem('piano_midi_send_out') === '1';
  } catch (_) {}

  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  function midiName(m) {
    return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  }

  function emitStatus(msg) {
    if (typeof state.callbacks.onStatus === 'function') {
      state.callbacks.onStatus(getSnapshot(), msg || '');
    }
  }

  function getSnapshot() {
    return {
      connected: state.connected,
      transport: state.transport,
      deviceName: state.deviceName,
      scanning: state.scanning,
      waitMode: state.waitMode,
      muteLocalOnMidi: state.muteLocalOnMidi,
      sendMidiOut: state.sendMidiOut,
      pedalDown: state.pedalDown,
      pressedMidis: Array.from(state.pressedMidis),
      lastEventText: state.lastEventText,
      androidDevices: Array.from(state.androidDevices.values()),
      webMidiInputs: Array.from(state.activeInputs.values()).map(i => ({ id: i.id, name: i.name || 'MIDI 输入设备' })),
      webMidiOutputs: Array.from(state.activeOutputs.values()).map(o => ({ id: o.id, name: o.name || 'MIDI 输出设备' })),
      hasAndroidBle: Boolean(window.AndroidBleMidi),
      hasWebBle: Boolean(navigator.bluetooth),
      hasWebMidi: Boolean(navigator.requestMIDIAccess),
      waitTargetBeat: state.waitTargetBeat,
      waitRequired: Array.from(state.waitRequired),
      waitHit: Array.from(state.waitHit),
      waitWrongMidi: state.waitWrongMidi,
      waitCompletedBeats: state.waitCompletedBeats,
    };
  }

  /* --------------------------------------------------------------------------
   * Core MIDI Message Handler (Shared by BLE-MIDI, Web MIDI & Android Bridge)
   * -------------------------------------------------------------------------- */
  function handleMidiMessage(statusByte, data1, data2) {
    const cmd = statusByte & 0xF0;
    if (cmd === 0x90 && data2 > 0) {
      // Note On
      const midi = data1 & 0x7F;
      const vel = Math.max(0.05, Math.min(1.0, (data2 & 0x7F) / 127));
      state.pressedMidis.add(midi);
      state.lastEventText = `按下 ${midiName(midi)}（力度 ${data2 & 0x7F}）· 踏板：${state.pedalDown ? '踩下' : '抬起'}`;
      handleWaitModeHit(midi);
      if (typeof state.callbacks.onNoteOn === 'function') {
        state.callbacks.onNoteOn(midi, vel, state.muteLocalOnMidi);
      }
      emitStatus();
    } else if (cmd === 0x80 || (cmd === 0x90 && data2 === 0)) {
      // Note Off
      const midi = data1 & 0x7F;
      state.pressedMidis.delete(midi);
      if (typeof state.callbacks.onNoteOff === 'function') {
        state.callbacks.onNoteOff(midi);
      }
      emitStatus();
    } else if (cmd === 0xB0) {
      const cc = data1 & 0x7F;
      const val = data2 & 0x7F;
      if (cc === 64) {
        // Sustain Pedal (Damper Pedal CC64)
        const down = val >= 64;
        if (state.pedalDown !== down) {
          state.pedalDown = down;
          state.lastEventText = `延音踏板：${down ? '踩下 (Ped.)' : '抬起 (*)'}`;
          if (typeof state.callbacks.onPedal === 'function') {
            state.callbacks.onPedal(down);
          }
          emitStatus();
        }
      }
    }
  }

  /* --------------------------------------------------------------------------
   * Official MMA BLE-MIDI 1.0 Packet Parser (Handles Running Status & Multi-Msg)
   * -------------------------------------------------------------------------- */
  function parseBleMidiPacket(bytes) {
    if (!bytes || bytes.length < 3) return;
    // Byte 0 is Header (bit7=1), Byte 1 is Timestamp (bit7=1)
    let i = 1;
    let runningStatus = 0;
    let inSysex = false;

    while (i < bytes.length) {
      const b = bytes[i];
      if (inSysex) {
        if (b === 0xF7) inSysex = false;
        i++;
        continue;
      }
      // Timestamp byte (0x80..0xFF) preceding status or running-status data
      if (b & 0x80) {
        // Check if next byte is a status byte (>= 0x80)
        if (i + 1 < bytes.length && (bytes[i + 1] & 0x80)) {
          i++; // skip timestamp, advance to status
          const st = bytes[i];
          if (st >= 0xF8) {
            i++; // 1-byte System Real-Time message
            continue;
          }
          if (st === 0xF0) {
            inSysex = true;
            i++;
            continue;
          }
          runningStatus = st;
          i++;
        } else {
          // Timestamp before running-status data byte
          i++;
          if (!runningStatus) continue;
        }
      }

      if (!runningStatus) {
        i++;
        continue;
      }

      const cmd = runningStatus & 0xF0;
      if (cmd === 0xC0 || cmd === 0xD0) {
        // 1-data-byte channel messages (Program Change / Channel Pressure)
        if (i < bytes.length) i += 1;
      } else if (cmd === 0x80 || cmd === 0x90 || cmd === 0xA0 || cmd === 0xB0 || cmd === 0xE0) {
        // 2-data-byte channel messages (Note Off, Note On, Poly Pressure, CC, Pitch Bend)
        if (i + 1 < bytes.length) {
          const d1 = bytes[i];
          const d2 = bytes[i + 1];
          if ((d1 & 0x80) === 0 && (d2 & 0x80) === 0) {
            handleMidiMessage(runningStatus, d1, d2);
            i += 2;
          } else {
            i++;
          }
        } else {
          break;
        }
      } else {
        i++;
      }
    }
  }

  function encodeBleMidiPacket(statusByte, d1, d2) {
    const ms = Date.now() & 0x1FFF;
    const header = 0x80 | ((ms >> 7) & 0x3F);
    const ts     = 0x80 | (ms & 0x7F);
    return new Uint8Array([header, ts, statusByte & 0xFF, d1 & 0x7F, d2 & 0x7F]);
  }

  /* --------------------------------------------------------------------------
   * Outbound MIDI (Optional Bidirectional Play-Along / Lighted-Key Drive)
   * -------------------------------------------------------------------------- */
  function sendRawMidi(statusByte, d1, d2) {
    if (!state.connected || !state.sendMidiOut) return;
    if (state.transport === 'web-midi') {
      const msg = [statusByte & 0xFF, d1 & 0x7F, d2 & 0x7F];
      state.activeOutputs.forEach(out => {
        try { out.send(msg); } catch (_) {}
      });
    } else if (state.transport === 'web-ble' && state.bleChar) {
      const pkt = encodeBleMidiPacket(statusByte, d1, d2);
      try {
        if (state.bleChar.writeValueWithoutResponse) {
          state.bleChar.writeValueWithoutResponse(pkt).catch(() => {});
        } else if (state.bleChar.writeValue) {
          state.bleChar.writeValue(pkt).catch(() => {});
        }
      } catch (_) {}
    } else if (state.transport === 'android-ble' && window.AndroidBleMidi && window.AndroidBleMidi.sendMidi) {
      try { window.AndroidBleMidi.sendMidi(statusByte & 0xFF, d1 & 0x7F, d2 & 0x7F); } catch (_) {}
    }
  }

  function sendNote(midi, velocity, durMs) {
    if (!state.connected || !state.sendMidiOut) return;
    const v = Math.max(1, Math.min(127, Math.round(velocity * 115)));
    sendRawMidi(0x90, midi, v);
    setTimeout(() => sendRawMidi(0x80, midi, 0), Math.max(40, Math.round(durMs)));
  }

  function sendPedal(down) {
    sendRawMidi(0xB0, 64, down ? 127 : 0);
  }

  /* --------------------------------------------------------------------------
   * Transport 1: Web Bluetooth BLE-MIDI (Chrome / Edge / Android Chrome / Bluefy)
   * -------------------------------------------------------------------------- */
  async function connectWebBluetooth(acceptAll = false) {
    if (!navigator.bluetooth) {
      emitStatus('当前浏览器不支持 Web Bluetooth（请使用 Chrome / Edge，或安卓端原生客户端 / iPad Bluefy）');
      return false;
    }
    try {
      state.scanning = true;
      emitStatus('正在扫描附近的蓝牙电钢琴（BLE-MIDI）...');
      const opts = acceptAll
        ? { acceptAllDevices: true, optionalServices: [BLE_MIDI_SERVICE] }
        : { filters: [{ services: [BLE_MIDI_SERVICE] }], optionalServices: [BLE_MIDI_SERVICE] };
      const dev = await navigator.bluetooth.requestDevice(opts);
      state.scanning = false;
      emitStatus(`正在连接 ${dev.name || '蓝牙电钢琴'}...`);

      const server = await dev.gatt.connect();
      const service = await server.getPrimaryService(BLE_MIDI_SERVICE);
      const chr = await service.getCharacteristic(BLE_MIDI_CHAR);
      await chr.startNotifications();

      chr.addEventListener('characteristicvaluechanged', (ev) => {
        const dv = ev.target.value;
        const arr = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
        parseBleMidiPacket(arr);
      });

      dev.addEventListener('gattserverdisconnected', () => {
        if (state.bleDevice === dev) {
          state.connected = false;
          state.transport = null;
          state.bleDevice = null;
          state.bleChar = null;
          state.deviceName = '';
          state.pressedMidis.clear();
          emitStatus('蓝牙电钢琴已断开连接');
        }
      });

      state.bleDevice = dev;
      state.bleChar = chr;
      state.connected = true;
      state.transport = 'web-ble';
      state.deviceName = dev.name || 'BLE-MIDI 电钢琴';
      state.lastEventText = `已通过蓝牙连接 ${state.deviceName}，请按琴键测试`;
      emitStatus(`已连接：${state.deviceName}`);
      return true;
    } catch (err) {
      state.scanning = false;
      const msg = (err && err.name === 'NotFoundError')
        ? '已取消选择蓝牙设备'
        : `蓝牙连接未成功：${err && err.message ? err.message : String(err)}`;
      emitStatus(msg);
      return false;
    }
  }

  /* --------------------------------------------------------------------------
   * Transport 2: Native Android BLE-MIDI Bridge (Built into Android APK!)
   * -------------------------------------------------------------------------- */
  function startAndroidBleScan() {
    if (!window.AndroidBleMidi) return false;
    state.androidDevices.clear();
    state.scanning = true;
    emitStatus('正在通过安卓系统蓝牙扫描附近电钢琴...');
    try {
      window.AndroidBleMidi.startScan();
      return true;
    } catch (e) {
      state.scanning = false;
      emitStatus('启动安卓蓝牙扫描失败：' + e.message);
      return false;
    }
  }

  function connectAndroidBleDevice(address, name) {
    if (!window.AndroidBleMidi) return;
    state.scanning = false;
    emitStatus(`正在连接 ${name || address}...`);
    try {
      window.AndroidBleMidi.connect(address);
    } catch (e) {
      emitStatus('连接失败：' + e.message);
    }
  }

  // Called from Android MainActivity.java on BLE events
  window.__onAndroidBleEvent = function (type, payload) {
    if (type === 'scan_found' && payload && payload.address) {
      state.androidDevices.set(payload.address, {
        address: payload.address,
        name: payload.name || '未知蓝牙电钢琴',
        rssi: payload.rssi || 0,
      });
      emitStatus(`已发现 ${state.androidDevices.size} 台蓝牙设备，点击即可连接`);
    } else if (type === 'scan_stopped') {
      state.scanning = false;
      emitStatus(state.androidDevices.size ? '扫描完成，请点击你的电钢琴连接' : '未发现蓝牙电钢琴，请确认电钢琴蓝牙已开启');
    } else if (type === 'connected') {
      state.scanning = false;
      state.connected = true;
      state.transport = 'android-ble';
      state.deviceName = (payload && payload.name) || '蓝牙电钢琴';
      state.lastEventText = `已连接 ${state.deviceName}，请按琴键测试`;
      emitStatus(`蓝牙连接成功：${state.deviceName}`);
    } else if (type === 'disconnected') {
      if (state.transport === 'android-ble') {
        state.connected = false;
        state.transport = null;
        state.deviceName = '';
        state.pressedMidis.clear();
      }
      emitStatus((payload && payload.reason) || '蓝牙电钢琴已断开');
    } else if (type === 'midi_packet' && Array.isArray(payload)) {
      parseBleMidiPacket(new Uint8Array(payload));
    } else if (type === 'error') {
      state.scanning = false;
      emitStatus((payload && payload.message) || '蓝牙操作失败，请检查蓝牙与定位权限');
    }
  };

  /* --------------------------------------------------------------------------
   * Transport 3: System Web MIDI API (USB-MIDI / macOS CoreMIDI BT / Win MIDI)
   * -------------------------------------------------------------------------- */
  function refreshWebMidiPorts() {
    if (!state.midiAccess) return;
    state.activeInputs.clear();
    state.activeOutputs.clear();
    state.midiAccess.inputs.forEach(inp => {
      if (inp.state === 'connected') {
        state.activeInputs.set(inp.id, inp);
        inp.onmidimessage = (ev) => {
          if (ev.data && ev.data.length >= 2) {
            handleMidiMessage(ev.data[0], ev.data[1], ev.data[2] || 0);
          }
        };
      }
    });
    state.midiAccess.outputs.forEach(out => {
      if (out.state === 'connected') state.activeOutputs.set(out.id, out);
    });

    if (state.activeInputs.size > 0) {
      const names = Array.from(state.activeInputs.values()).map(i => i.name || 'USB/MIDI 电钢琴');
      if (state.transport !== 'web-ble' && state.transport !== 'android-ble') {
        state.connected = true;
        state.transport = 'web-midi';
        state.deviceName = names[0];
        state.lastEventText = `已接入系统 MIDI：${names.join(' / ')}`;
      }
    } else if (state.transport === 'web-midi') {
      state.connected = false;
      state.transport = null;
      state.deviceName = '';
      state.pressedMidis.clear();
    }
    emitStatus(state.activeInputs.size > 0
      ? `已识别 ${state.activeInputs.size} 个系统 MIDI 设备`
      : '未检测到 USB / 系统已配对 MIDI 设备（可检查数据线或改用上方蓝牙直连）');
  }

  async function connectWebMidi() {
    if (!navigator.requestMIDIAccess) {
      emitStatus('当前浏览器不支持 Web MIDI API（推荐使用 Chrome / Edge / Windows 桌面客户端）');
      return false;
    }
    try {
      state.midiAccess = await navigator.requestMIDIAccess({ sysex: false });
      state.midiAccess.onstatechange = refreshWebMidiPorts;
      refreshWebMidiPorts();
      return state.activeInputs.size > 0;
    } catch (err) {
      emitStatus(`访问系统 MIDI 权限失败：${err && err.message ? err.message : String(err)}`);
      return false;
    }
  }

  function disconnect() {
    if (state.bleDevice && state.bleDevice.gatt && state.bleDevice.gatt.connected) {
      try { state.bleDevice.gatt.disconnect(); } catch (_) {}
    }
    if (state.transport === 'android-ble' && window.AndroidBleMidi && window.AndroidBleMidi.disconnect) {
      try { window.AndroidBleMidi.disconnect(); } catch (_) {}
    }
    state.activeInputs.forEach(inp => { inp.onmidimessage = null; });
    state.activeInputs.clear();
    state.activeOutputs.clear();
    state.bleDevice = null;
    state.bleChar = null;
    state.connected = false;
    state.transport = null;
    state.deviceName = '';
    state.pressedMidis.clear();
    if (state.pedalDown) {
      state.pedalDown = false;
      if (typeof state.callbacks.onPedal === 'function') state.callbacks.onPedal(false);
    }
    resetWaitState();
    emitStatus('已断开电钢琴连接');
  }

  /* --------------------------------------------------------------------------
   * Wait-Mode (跟弹纠错模式): Pauses playhead on each beat until target notes hit!
   * -------------------------------------------------------------------------- */
  function resetWaitState() {
    state.waitTargetBeat = null;
    state.waitRequired.clear();
    state.waitHit.clear();
    state.waitWrongMidi = null;
    state.waitClearedBeat = -1;
    state.waitCompletedBeats = 0;
  }

  function armWaitForBeat(beat, events, handMode) {
    // Find the earliest beat cluster >= beat - 0.04 that hasn't been cleared yet
    let nextBeat = null;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if ((handMode === 'rh' && ev.hand === 'lh') || (handMode === 'lh' && ev.hand === 'rh')) continue;
      if (ev.absBeat <= state.waitClearedBeat + 0.02) continue;
      if (ev.absBeat >= beat - 0.04) {
        nextBeat = ev.absBeat;
        break;
      }
    }
    if (nextBeat === null) {
      state.waitTargetBeat = null;
      state.waitRequired.clear();
      return null;
    }
    // Only gate once playhead actually reaches this beat!
    if (beat < nextBeat - 0.03) return null;

    if (state.waitTargetBeat === null || Math.abs(state.waitTargetBeat - nextBeat) > 0.02) {
      state.waitTargetBeat = nextBeat;
      state.waitRequired.clear();
      state.waitHit.clear();
      state.waitWrongMidi = null;
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        if ((handMode === 'rh' && ev.hand === 'lh') || (handMode === 'lh' && ev.hand === 'rh')) continue;
        if (Math.abs(ev.absBeat - nextBeat) <= 0.03) {
          ev.pitches.forEach(p => state.waitRequired.add(p.midi));
        }
      }
      // If user is ALREADY holding some required notes, accept them? Require fresh press for clarity!
      emitStatus();
    }
    return state.waitRequired.size > 0 ? state.waitTargetBeat : null;
  }

  function handleWaitModeHit(midi) {
    if (!state.waitMode || state.waitTargetBeat === null || state.waitRequired.size === 0) return;
    if (state.waitRequired.has(midi)) {
      state.waitHit.add(midi);
      state.waitWrongMidi = null;
      if (state.waitHit.size >= state.waitRequired.size) {
        state.waitClearedBeat = state.waitTargetBeat;
        state.waitTargetBeat = null;
        state.waitRequired.clear();
        state.waitHit.clear();
        state.waitCompletedBeats += 1;
        if (typeof state.callbacks.onWaitCleared === 'function') {
          state.callbacks.onWaitCleared(state.waitClearedBeat);
        }
      }
    } else {
      state.waitWrongMidi = midi;
      if (typeof state.callbacks.onWrongNote === 'function') {
        state.callbacks.onWrongNote(midi);
      }
    }
  }

  /* --------------------------------------------------------------------------
   * Public API exposed to index.html
   * -------------------------------------------------------------------------- */
  window.__MIDI_BRIDGE = {
    init(cbs) {
      state.callbacks = cbs || {};
      emitStatus();
    },
    getState: getSnapshot,
    midiName,
    connectWebBluetooth,
    startAndroidBleScan,
    connectAndroidBleDevice,
    connectWebMidi,
    disconnect,
    setWaitMode(on) {
      state.waitMode = Boolean(on);
      if (!state.waitMode) resetWaitState();
      try { localStorage.setItem('piano_midi_wait_mode', state.waitMode ? '1' : '0'); } catch (_) {}
      emitStatus();
    },
    setMuteLocal(on) {
      state.muteLocalOnMidi = Boolean(on);
      try { localStorage.setItem('piano_midi_mute_local', state.muteLocalOnMidi ? '1' : '0'); } catch (_) {}
      emitStatus();
    },
    setSendMidiOut(on) {
      state.sendMidiOut = Boolean(on);
      try { localStorage.setItem('piano_midi_send_out', state.sendMidiOut ? '1' : '0'); } catch (_) {}
      emitStatus();
    },
    sendNote,
    sendPedal,
    resetWaitState,
    checkWaitGate(beat, events, handMode) {
      if (!state.waitMode) return null;
      return armWaitForBeat(beat, events, handMode);
    },
    // Simulation helpers (lets users preview MIDI sync / Wait-Mode without hardware & aids automated QA!)
    simulateConnect(name) {
      state.connected = true;
      state.transport = 'sim';
      state.deviceName = name || '模拟蓝牙电钢琴 (FP-30X)';
      state.lastEventText = `已连接 ${state.deviceName}（模拟演示）`;
      emitStatus(`已连接：${state.deviceName}`);
    },
    simulateNoteOn(midi, vel = 96) { handleMidiMessage(0x90, midi, vel); },
    simulateNoteOff(midi) { handleMidiMessage(0x80, midi, 0); },
    simulatePedal(down) { handleMidiMessage(0xB0, 64, down ? 127 : 0); },
    parseBleMidiPacket,
  };
})();
