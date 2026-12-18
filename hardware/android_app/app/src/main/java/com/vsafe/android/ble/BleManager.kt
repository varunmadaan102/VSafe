package com.vsafe.android.ble

import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleObserver
import androidx.lifecycle.OnLifecycleEvent
import com.polidea.rxble3.RxBleClient
import com.polidea.rxble3.RxBleConnection
import com.polidea.rxble3.RxBleDevice
import com.polidea.rxble3.scan.ScanResult as RxBleScanResult
import com.vsafe.android.util.Constants
import io.reactivex.rxjava3.android.schedulers.AndroidSchedulers
import io.reactivex.rxjava3.core.Completable
import io.reactivex.rxjava3.core.Observable
import io.reactivex.rxjava3.disposables.CompositeDisposable
import io.reactivex.rxjava3.schedulers.Schedulers
import java.nio.charset.StandardCharsets
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class BleManager @Inject constructor(
    private val context: Context,
    private val rxBleClient: RxBleClient,
    private val bluetoothManager: BluetoothManager,
    private val eventCallback: BleEventCallback
) : LifecycleObserver {

    private val TAG = "VSafeBleManager"

    private val disposables = CompositeDisposable()
    private var connectedDevice: RxBleDevice? = null
    private var connection: RxBleConnection? = null
    private var isScanning = false

    // BLE UUIDs (matching firmware)
    private val SERVICE_UUID = UUID.fromString("6E400001-B5A3-F393-E0A9-E50E24DCCA9E")
    private val TX_CHAR_UUID = UUID.fromString("6E400003-B5A3-F393-E0A9-E50E24DCCA9E") // Notify
    private val RX_CHAR_UUID = UUID.fromString("6E400002-B5A3-F393-E0A9-E50E24DCCA9E") // Write

    private var txCharacteristic: BluetoothGattCharacteristic? = null
    private var rxCharacteristic: BluetoothGattCharacteristic? = null

    // Legacy BluetoothGatt for direct control
    private var bluetoothGatt: BluetoothGatt? = null
    private val bluetoothAdapter: BluetoothAdapter by lazy { bluetoothManager.adapter }
    private val bluetoothLeScanner: BluetoothLeScanner by lazy { bluetoothAdapter.bluetoothLeScanner }
    private val scanHandler = Handler(Looper.getMainLooper())

    interface BleEventCallback {
        fun onDeviceConnected(deviceName: String)
        fun onDeviceDisconnected()
        fun onSerialDataReceived(line: String)
        fun onScanResult(device: BluetoothDevice, rssi: Int, name: String?)
        fun onError(error: String)
    }

    // ============================================================================
    // SCANNING
    // ============================================================================
    fun startScan() {
        if (isScanning) return

        if (!hasPermissions()) {
            eventCallback.onError("Bluetooth permissions not granted")
            return
        }

        if (!bluetoothAdapter.isEnabled) {
            eventCallback.onError("Bluetooth is disabled")
            return
        }

        isScanning = true

        // Use RxBle for modern API
        val scanFilters = listOf(
            ScanFilter.Builder().setServiceUuid(java.util.ParcelUuid(SERVICE_UUID)).build()
        )

        val scanSettings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .setCallbackType(ScanSettings.CALLBACK_TYPE_ALL_MATCHES)
            .build()

        disposables.add(
            rxBleClient.scanBleDevices(scanSettings, *scanFilters.toTypedArray())
                .subscribeOn(Schedulers.io())
                .observeOn(AndroidSchedulers.mainThread())
                .subscribe(
                    { result: RxBleScanResult ->
                        val device = result.bleDevice
                        val name = result.scanResult?.device?.name
                        val rssi = result.scanResult?.rssi ?: 0
                        if (name != null && (name.contains("VSafe", ignoreCase = true) || name.contains("ESP32", ignoreCase = true))) {
                            eventCallback.onScanResult(device.bluetoothDevice, rssi, name)
                        }
                    },
                    { error ->
                        Log.e(TAG, "Scan error: $error")
                        eventCallback.onError("Scan failed: ${error.message}")
                    }
                )
        )

        // Timeout after 30 seconds
        scanHandler.postDelayed({ stopScan() }, 30000)
    }

    fun stopScan() {
        if (!isScanning) return
        isScanning = false
        disposables.clear()
        scanHandler.removeCallbacksAndMessages(null)

        // Also stop legacy scanner
        try {
            bluetoothLeScanner.stopScan(legacyScanCallback)
        } catch (e: Exception) {
            // Ignore
        }
    }

    private val legacyScanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            val device = result.device
            val name = device.name
            if (name != null && (name.contains("VSafe", ignoreCase = true) || name.contains("ESP32", ignoreCase = true))) {
                eventCallback.onScanResult(device, result.rssi, name)
            }
        }

        override fun onBatchScanResults(results: List<ScanResult>) {
            results.forEach { onScanResult(ScanSettings.CALLBACK_TYPE_ALL_MATCHES, it) }
        }

        override fun onScanFailed(errorCode: Int) {
            Log.e(TAG, "Legacy scan failed: $errorCode")
        }
    }

    // ============================================================================
    // CONNECTION
    // ============================================================================
    fun connectToDevice(device: BluetoothDevice) {
        stopScan()

        val rxBleDevice = rxBleClient.getBleDevice(device)

        disposables.add(
            rxBleDevice.establishConnection(false)
                .subscribeOn(Schedulers.io())
                .observeOn(AndroidSchedulers.mainThread())
                .subscribe(
                    { conn ->
                        connection = conn
                        connectedDevice = rxBleDevice
                        setupNotifications(conn)
                        eventCallback.onDeviceConnected(device.name ?: "VSafe Device")
                    },
                    { error ->
                        Log.e(TAG, "Connection failed: $error")
                        eventCallback.onError("Connection failed: ${error.message}")
                        // Fallback to legacy GATT
                        connectLegacy(device)
                    }
                )
        )
    }

    private fun setupNotifications(connection: RxBleConnection) {
        disposables.add(
            connection.setupNotification(TX_CHAR_UUID)
                .flatMap { notificationObservable ->
                    notificationObservable
                }
                .subscribeOn(Schedulers.io())
                .observeOn(AndroidSchedulers.mainThread())
                .subscribe(
                    { bytes ->
                        val line = String(bytes, StandardCharsets.UTF_8).trim()
                        if (line.isNotEmpty()) {
                            eventCallback.onSerialDataReceived(line)
                        }
                    },
                    { error ->
                        Log.e(TAG, "Notification error: $error")
                    }
                )
        )
    }

    // Legacy GATT fallback
    private fun connectLegacy(device: BluetoothDevice) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            bluetoothGatt = device.connectGatt(context, false, gattCallback)
        }
    }

    private val gattCallback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                gatt.discoverServices()
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                eventCallback.onDeviceDisconnected()
                bluetoothGatt?.close()
                bluetoothGatt = null
            }
        }

        override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
            if (status == BluetoothGatt.GATT_SUCCESS) {
                val service = gatt.getService(SERVICE_UUID)
                if (service != null) {
                    txCharacteristic = service.getCharacteristic(TX_CHAR_UUID)
                    rxCharacteristic = service.getCharacteristic(RX_CHAR_UUID)

                    if (txCharacteristic != null) {
                        gatt.setCharacteristicNotification(txCharacteristic, true)
                        val descriptor = txCharacteristic.getDescriptor(UUID.fromString("00002902-0000-1000-8000-00805f9b34fb"))
                        descriptor?.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                        gatt.writeDescriptor(descriptor!!)
                    }

                    if (rxCharacteristic != null) {
                        eventCallback.onDeviceConnected(gatt.device.name ?: "VSafe Device")
                    }
                }
            }
        }

        override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
            if (characteristic.uuid == TX_CHAR_UUID) {
                val line = String(characteristic.value, StandardCharsets.UTF_8).trim()
                if (line.isNotEmpty()) {
                    eventCallback.onSerialDataReceived(line)
                }
            }
        }

        override fun onCharacteristicWrite(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) {
            if (status != BluetoothGatt.GATT_SUCCESS) {
                Log.e(TAG, "Write failed: $status")
            }
        }
    }

    // ============================================================================
    // SEND COMMANDS
    // ============================================================================
    fun sendCommand(command: String) {
        val data = (command + "\n").toByteArray(StandardCharsets.UTF_8)

        // Try RxBle first
        connection?.writeCharacteristic(RX_CHAR_UUID, data)
            ?.subscribeOn(Schedulers.io())
            ?.subscribe(
                { },
                { error -> Log.e(TAG, "RxBle write failed: $error") }
            )

        // Fallback to legacy
        rxCharacteristic?.value = data
        rxCharacteristic?.writeType = BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
        bluetoothGatt?.writeCharacteristic(rxCharacteristic!!)
    }

    fun disconnect() {
        stopScan()
        disposables.clear()

        connection?.disconnect()
            ?.subscribeOn(Schedulers.io())
            ?.subscribe()

        connection = null
        connectedDevice = null

        bluetoothGatt?.disconnect()
        bluetoothGatt?.close()
        bluetoothGatt = null
        txCharacteristic = null
        rxCharacteristic = null

        eventCallback.onDeviceDisconnected()
    }

    fun isConnected(): Boolean = connection != null || (bluetoothGatt != null)

    fun hasPermissions(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            context.checkSelfPermission(android.Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED &&
            context.checkSelfPermission(android.Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED
        } else {
            context.checkSelfPermission(android.Manifest.permission.BLUETOOTH) == PackageManager.PERMISSION_GRANTED &&
            context.checkSelfPermission(android.Manifest.permission.BLUETOOTH_ADMIN) == PackageManager.PERMISSION_GRANTED
        }
    }

    @OnLifecycleEvent(Lifecycle.Event.ON_DESTROY)
    fun onDestroy() {
        disconnect()
    }
}