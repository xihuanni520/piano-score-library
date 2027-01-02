package io.github.xihuanni520.pianoscorelibrary;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

public class MainActivity extends BridgeActivity {

    private static final UUID BLE_MIDI_SERVICE = UUID.fromString("03b80e5a-ede8-4b33-a751-6ce34ec4c700");
    private static final UUID BLE_MIDI_CHAR    = UUID.fromString("7772e5db-3868-4112-a1a9-f2669d106bf3");
    private static final UUID CCCD_UUID        = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private static final int REQ_BLE_PERMS     = 2201;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private BluetoothAdapter btAdapter;
    private BluetoothLeScanner bleScanner;
    private BluetoothGatt activeGatt;
    private BluetoothGattCharacteristic midiChar;
    private boolean isScanning = false;
    private boolean pendingScanAfterPerm = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        BluetoothManager bm = (BluetoothManager) getSystemService(Context.BLUETOOTH_SERVICE);
        if (bm != null) btAdapter = bm.getAdapter();

        WebView webView = this.bridge != null ? this.bridge.getWebView() : null;
        if (webView != null) {
            WebSettings settings = webView.getSettings();
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setBuiltInZoomControls(true);
            settings.setDisplayZoomControls(false);

            // 1. Native Android Print / Save-as-PDF bridge
            webView.addJavascriptInterface(new Object() {
                @JavascriptInterface
                public void print(final String jobName) {
                    webView.post(() -> {
                        PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                        if (pm != null) {
                            String title = (jobName != null && !jobName.trim().isEmpty()) ? jobName : "我的钢琴谱库";
                            PrintDocumentAdapter adapter = webView.createPrintDocumentAdapter(title);
                            pm.print(title, adapter, new PrintAttributes.Builder().build());
                        }
                    });
                }
            }, "AndroidPrint");

            // 2. Native Android BLE-MIDI Digital Piano Bridge (works directly in standalone APK!)
            webView.addJavascriptInterface(new Object() {
                @JavascriptInterface
                public void startScan() {
                    mainHandler.post(() -> beginBleScan());
                }
                @JavascriptInterface
                public void stopScan() {
                    mainHandler.post(() -> stopBleScan(true));
                }
                @JavascriptInterface
                public void connect(final String address) {
                    mainHandler.post(() -> connectBleDevice(address));
                }
                @JavascriptInterface
                public void disconnect() {
                    mainHandler.post(() -> disconnectBleDevice("已断开蓝牙电钢琴"));
                }
                @JavascriptInterface
                public void sendMidi(final int status, final int d1, final int d2) {
                    mainHandler.post(() -> sendBleMidiBytes(status, d1, d2));
                }
            }, "AndroidBleMidi");
        }

        // Smooth hardware/gesture Back navigation
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView wv = bridge != null ? bridge.getWebView() : null;
                if (wv == null) {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    return;
                }
                wv.evaluateJavascript(
                    "(function(){ return typeof window.__handleNativeBack === 'function' && window.__handleNativeBack(); })()",
                    value -> {
                        if (!"true".equals(value)) {
                            setEnabled(false);
                            getOnBackPressedDispatcher().onBackPressed();
                            setEnabled(true);
                        }
                    }
                );
            }
        });
    }

    private void emitBleEvent(final String type, final Object payloadJsonOrNull) {
        final WebView wv = this.bridge != null ? this.bridge.getWebView() : null;
        if (wv == null) return;
        final String jsPayload = payloadJsonOrNull == null ? "null" : payloadJsonOrNull.toString();
        final String js = "window.__onAndroidBleEvent && window.__onAndroidBleEvent(" + JSONObject.quote(type) + "," + jsPayload + ");";
        mainHandler.post(() -> wv.evaluateJavascript(js, null));
    }

    private boolean ensureBlePermissions() {
        List<String> needed = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED)
                needed.add(Manifest.permission.BLUETOOTH_SCAN);
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED)
                needed.add(Manifest.permission.BLUETOOTH_CONNECT);
        } else {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED)
                needed.add(Manifest.permission.ACCESS_FINE_LOCATION);
        }
        if (!needed.isEmpty()) {
            pendingScanAfterPerm = true;
            ActivityCompat.requestPermissions(this, needed.toArray(new String[0]), REQ_BLE_PERMS);
            return false;
        }
        return true;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_BLE_PERMS && pendingScanAfterPerm) {
            pendingScanAfterPerm = false;
            boolean ok = grantResults.length > 0;
            for (int r : grantResults) {
                if (r != PackageManager.PERMISSION_GRANTED) { ok = false; break; }
            }
            if (ok) beginBleScan();
            else emitError("请授予蓝牙扫描权限后再连接电钢琴");
        }
    }

    private void emitError(String msg) {
        try {
            JSONObject o = new JSONObject();
            o.put("message", msg);
            emitBleEvent("error", o);
        } catch (Exception ignored) {}
    }

    private final ScanCallback bleScanCallback = new ScanCallback() {
        @SuppressLint("MissingPermission")
        @Override
        public void onScanResult(int callbackType, ScanResult result) {
            if (result == null || result.getDevice() == null) return;
            BluetoothDevice dev = result.getDevice();
            String name = dev.getName();
            boolean hasMidiUuid = false;
            if (result.getScanRecord() != null && result.getScanRecord().getServiceUuids() != null) {
                for (ParcelUuid u : result.getScanRecord().getServiceUuids()) {
                    if (BLE_MIDI_SERVICE.equals(u.getUuid())) { hasMidiUuid = true; break; }
                }
            }
            if (!hasMidiUuid && (name == null || name.trim().isEmpty())) return;
            try {
                JSONObject o = new JSONObject();
                o.put("address", dev.getAddress());
                o.put("name", (name != null && !name.trim().isEmpty()) ? name : "BLE-MIDI 电钢琴");
                o.put("rssi", result.getRssi());
                emitBleEvent("scan_found", o);
            } catch (Exception ignored) {}
        }
    };

    @SuppressLint("MissingPermission")
    private void beginBleScan() {
        if (!ensureBlePermissions()) return;
        if (btAdapter == null || !btAdapter.isEnabled()) {
            emitError("手机蓝牙未开启，请先打开系统蓝牙后重试");
            return;
        }
        bleScanner = btAdapter.getBluetoothLeScanner();
        if (bleScanner == null) {
            emitError("当前设备不支持低功耗蓝牙 (BLE)");
            return;
        }
        stopBleScan(false);
        isScanning = true;
        ScanSettings settings = new ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .build();
        // Scan all nearby BLE devices (including BLE-MIDI pianos whose firmware omits UUID in adv packet)
        bleScanner.startScan(Collections.<ScanFilter>emptyList(), settings, bleScanCallback);
        mainHandler.postDelayed(() -> stopBleScan(true), 10000);
    }

    @SuppressLint("MissingPermission")
    private void stopBleScan(boolean notifyJs) {
        if (isScanning && bleScanner != null) {
            try { bleScanner.stopScan(bleScanCallback); } catch (Exception ignored) {}
        }
        isScanning = false;
        if (notifyJs) emitBleEvent("scan_stopped", null);
    }

    @SuppressLint("MissingPermission")
    private void connectBleDevice(String address) {
        if (!ensureBlePermissions() || btAdapter == null) return;
        stopBleScan(false);
        disconnectBleDevice(null);
        try {
            BluetoothDevice dev = btAdapter.getRemoteDevice(address);
            activeGatt = dev.connectGatt(this, false, new BluetoothGattCallback() {
                @Override
                public void onConnectionStateChange(BluetoothGatt gatt, int status, int newState) {
                    if (newState == BluetoothProfile.STATE_CONNECTED) {
                        gatt.discoverServices();
                    } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                        midiChar = null;
                        try { gatt.close(); } catch (Exception ignored) {}
                        if (activeGatt == gatt) activeGatt = null;
                        try {
                            JSONObject o = new JSONObject();
                            o.put("reason", "蓝牙电钢琴已断开连接");
                            emitBleEvent("disconnected", o);
                        } catch (Exception ignored) {}
                    }
                }

                @Override
                public void onServicesDiscovered(BluetoothGatt gatt, int status) {
                    BluetoothGattService svc = gatt.getService(BLE_MIDI_SERVICE);
                    if (svc == null) {
                        emitError("该蓝牙设备未提供标准 BLE-MIDI 服务，请确认选择的是电钢琴");
                        gatt.disconnect();
                        return;
                    }
                    BluetoothGattCharacteristic chr = svc.getCharacteristic(BLE_MIDI_CHAR);
                    if (chr == null) {
                        emitError("未找到 BLE-MIDI 特征通道");
                        gatt.disconnect();
                        return;
                    }
                    midiChar = chr;
                    gatt.setCharacteristicNotification(chr, true);
                    BluetoothGattDescriptor desc = chr.getDescriptor(CCCD_UUID);
                    if (desc != null) {
                        desc.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
                        gatt.writeDescriptor(desc);
                    }
                    try {
                        JSONObject o = new JSONObject();
                        String nm = gatt.getDevice().getName();
                        o.put("name", (nm != null && !nm.isEmpty()) ? nm : "BLE-MIDI 电钢琴");
                        emitBleEvent("connected", o);
                    } catch (Exception ignored) {}
                }

                @Override
                public void onCharacteristicChanged(BluetoothGatt gatt, BluetoothGattCharacteristic characteristic) {
                    byte[] val = characteristic.getValue();
                    if (val == null || val.length < 3) return;
                    JSONArray arr = new JSONArray();
                    for (byte b : val) arr.put(b & 0xFF);
                    emitBleEvent("midi_packet", arr);
                }
            }, BluetoothDevice.TRANSPORT_LE);
        } catch (Exception e) {
            emitError("连接蓝牙电钢琴失败：" + e.getMessage());
        }
    }

    @SuppressLint("MissingPermission")
    private void disconnectBleDevice(String reason) {
        midiChar = null;
        if (activeGatt != null) {
            try { activeGatt.disconnect(); activeGatt.close(); } catch (Exception ignored) {}
            activeGatt = null;
        }
        if (reason != null) {
            try {
                JSONObject o = new JSONObject();
                o.put("reason", reason);
                emitBleEvent("disconnected", o);
            } catch (Exception ignored) {}
        }
    }

    @SuppressLint("MissingPermission")
    private void sendBleMidiBytes(int status, int d1, int d2) {
        if (activeGatt == null || midiChar == null) return;
        long ms = System.currentTimeMillis() & 0x1FFF;
        byte[] pkt = new byte[] {
            (byte) (0x80 | ((ms >> 7) & 0x3F)),
            (byte) (0x80 | (ms & 0x7F)),
            (byte) (status & 0xFF),
            (byte) (d1 & 0x7F),
            (byte) (d2 & 0x7F)
        };
        try {
            midiChar.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE);
            midiChar.setValue(pkt);
            activeGatt.writeCharacteristic(midiChar);
        } catch (Exception ignored) {}
    }

    @Override
    public void onDestroy() {
        stopBleScan(false);
        disconnectBleDevice(null);
        super.onDestroy();
    }
}
