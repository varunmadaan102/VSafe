package com.vsafe.android.location

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager as AndroidLocationManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.annotation.Nullable
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleObserver
import androidx.lifecycle.OnLifecycleEvent
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.vsafe.android.util.Constants
import com.vsafe.android.util.formatLocation
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class LocationManager @Inject constructor(
    private val context: Context,
    private val fusedLocationClient: FusedLocationProviderClient,
    private val apiClient: ApiClient,
    private val bleManager: com.vsafe.android.ble.BleManager
) : LifecycleObserver {

    private val TAG = "VSafeLocationManager"

    private val _currentLocation = MutableStateFlow<Location?>(null)
    val currentLocation: StateFlow<Location?> = _currentLocation.asStateFlow()

    private val _isTracking = MutableStateFlow(false)
    val isTracking: StateFlow<Boolean> = _isTracking.asStateFlow()

    private val locationCallback = object : LocationCallback() {
        override fun onLocationResult(locationResult: LocationResult) {
            val location = locationResult.lastLocation
            if (location != null) {
                _currentLocation.value = location
                sendGpsToHardware(location)
            }
        }
    }

    private var foregroundServiceRunning = false
    private val foregroundNotificationId = 1001
    private val foregroundChannelId = "vsafe_location_tracking"

    // ============================================================================
    // PUBLIC API
    // ============================================================================
    fun startLocationUpdates() {
        if (_isTracking.value) return

        if (!hasPermissions()) {
            return
        }

        _isTracking.value = true

        val locationRequest = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 5000)
            .setMinUpdateIntervalMillis(2000)
            .setMaxUpdateDelayMillis(10000)
            .build()

        // Fused Location Provider (primary)
        if (ActivityCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
            fusedLocationClient.requestLocationUpdates(
                locationRequest,
                locationCallback,
                Looper.getMainLooper()
            )
        }

        // Legacy LocationManager (backup)
        startLegacyUpdates()

        // Start foreground service for background tracking
        startForegroundService()
    }

    fun stopLocationUpdates() {
        if (!_isTracking.value) return

        _isTracking.value = false

        fusedLocationClient.removeLocationUpdates(locationCallback)
        stopLegacyUpdates()
        stopForegroundService()
    }

    fun getLastKnownLocation(): Location? {
        if (!hasPermissions()) return null
        try {
            return fusedLocationClient.lastLocation.await()
        } catch (e: Exception) {
            return null
        }
    }

    // ============================================================================
    // GPS TO HARDWARE (BLE)
    // ============================================================================
    private fun sendGpsToHardware(location: Location) {
        if (bleManager.isConnected()) {
            val line = "GPS=${location.latitude},${location.longitude},${location.accuracy}"
            bleManager.sendCommand(line)
        }
    }

    // ============================================================================
    // FOREGROUND SERVICE
    // ============================================================================
    private fun startForegroundService() {
        if (foregroundServiceRunning) return

        val intent = Intent(context, LocationForegroundService::class.java)
        intent.action = LocationForegroundService.ACTION_START
        ContextCompat.startForegroundService(context, intent)
        foregroundServiceRunning = true
    }

    private fun stopForegroundService() {
        if (!foregroundServiceRunning) return

        val intent = Intent(context, LocationForegroundService::class.java)
        intent.action = LocationForegroundService.ACTION_STOP
        context.stopService(intent)
        foregroundServiceRunning = false
    }

    // ============================================================================
    // LEGACY LOCATION MANAGER (Backup)
    // ============================================================================
    private val legacyLocationManager: AndroidLocationManager by lazy {
        context.getSystemService(Context.LOCATION_SERVICE) as AndroidLocationManager
    }

    private val legacyListener = object : LocationListener {
        override fun onLocationChanged(location: Location) {
            _currentLocation.value = location
            sendGpsToHardware(location)
        }

        override fun onProviderEnabled(provider: String) {}

        override fun onProviderDisabled(provider: String) {}

        override fun onStatusChanged(provider: String, status: Int, extras: Bundle?) {}
    }

    private fun startLegacyUpdates() {
        if (ActivityCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            return
        }

        try {
            legacyLocationManager.requestLocationUpdates(
                AndroidLocationManager.GPS_PROVIDER,
                5000,
                10f,
                legacyListener,
                Looper.getMainLooper()
            )
        } catch (e: Exception) {
            // GPS provider may not be available
        }

        try {
            legacyLocationManager.requestLocationUpdates(
                AndroidLocationManager.NETWORK_PROVIDER,
                10000,
                50f,
                legacyListener,
                Looper.getMainLooper()
            )
        } catch (e: Exception) {
            // Network provider may not be available
        }
    }

    private fun stopLegacyUpdates() {
        try {
            legacyLocationManager.removeUpdates(legacyListener)
        } catch (e: Exception) {
            // Ignore
        }
    }

    // ============================================================================
    // PERMISSIONS
    // ============================================================================
    private fun hasPermissions(): Boolean {
        return ActivityCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
    }

    @OnLifecycleEvent(Lifecycle.Event.ON_DESTROY)
    fun onDestroy() {
        stopLocationUpdates()
    }

    // ============================================================================
    // FOREGROUND SERVICE CLASS
    // ============================================================================
    class LocationForegroundService : Service() {

        companion object {
            const val ACTION_START = "com.vsafe.action.START_LOCATION_TRACKING"
            const val ACTION_STOP = "com.vsafe.action.STOP_LOCATION_TRACKING"
        }

        private val locationCallback = object : LocationCallback() {
            override fun onLocationResult(locationResult: LocationResult) {
                val location = locationResult.lastLocation
                if (location != null) {
                    updateNotification(location)
                }
            }
        }

        private val fusedLocationClient: FusedLocationProviderClient by lazy {
            LocationServices.getFusedLocationProviderClient(this)
        }

        override fun onCreate() {
            super.onCreate()
            createNotificationChannel()
        }

        override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
            if (intent?.action == ACTION_START) {
                startTracking()
                showNotification()
            } else if (intent?.action == ACTION_STOP) {
                stopTracking()
                stopForeground(true)
                stopSelf()
            }
            return START_STICKY
        }

        override fun onDestroy() {
            super.onDestroy()
            stopTracking()
        }

        @Nullable
        override fun onBind(intent: Intent?): IBinder? = null

        private fun createNotificationChannel() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val channel = NotificationChannel(
                    "vsafe_location_tracking",
                    "VSafe Location Tracking",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = "Tracks location for safety features"
                    setShowBadge(false)
                }
                val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                manager.createNotificationChannel(channel)
            }
        }

        private fun showNotification() {
            val notification = NotificationCompat.Builder(this, "vsafe_location_tracking")
                .setContentTitle("VSafe Location Tracking")
                .setContentText("Tracking location for safety features")
                .setSmallIcon(R.drawable.ic_location_on)
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .build()

            startForeground(1001, notification)
        }

        private fun updateNotification(location: Location) {
            val notification = NotificationCompat.Builder(this, "vsafe_location_tracking")
                .setContentTitle("VSafe Location Tracking")
                .setContentText(formatLocation(location))
                .setSmallIcon(R.drawable.ic_location_on)
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .build()

            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.notify(1001, notification)
        }

        private fun startTracking() {
            val locationRequest = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 5000)
                .setMinUpdateIntervalMillis(5000)
                .build()

            if (ActivityCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                fusedLocationClient.requestLocationUpdates(locationRequest, locationCallback, Looper.getMainLooper())
            }
        }

        private fun stopTracking() {
            fusedLocationClient.removeLocationUpdates(locationCallback)
        }
    }
}