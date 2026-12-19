/*
 * VSafe ESP32-S3 Firmware
 * 
 * Hardware: ESP32-S3 DevKitC-1 (or custom PCB)
 * Peripherals: 
 *   - UART0 (USB-CDC) for Web Serial communication @ 115200 baud
 *   - GPIO buttons: SOS (boot), Mode toggle (GPIO 9), Cancel (long press)
 *   - Buzzer (GPIO 4), Haptic motor (GPIO 5)
 *   - GNSS: u-blox MAX-M10S (UART1: RX=17, TX=18) or SIM7080G (LTE+GNSS)
 *   - BLE: Nordic UART Service for Web Bluetooth
 *   - Battery: LiPo with MAX17048 fuel gauge (I2C: SDA=8, SCL=9)
 * 
 * Protocol: Line-based text over USB-CDC (Web Serial)
 *   TX (ESP32->Host): VSAFE_FIRMWARE_VERSION, STATE, VSAFE_EVENT, MODE, GPS, FEEDBACK_COMPLETE
 *   RX (Host->ESP32): MODE=SILENT|ALARM, SOS_CANCEL, FIRMWARE_QUERY
 */

#include <Arduino.h>
#include <Wire.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <TinyGPSPlus.h>
#include <driver/i2s.h>
#include <esp_heap_caps.h>
#include <esp_system.h>
#include <cstring>

// ============================================================================
// CONFIGURATION
// ============================================================================
#define FIRMWARE_VERSION "1.0.0"
#define DEVICE_NAME "VSafe-S3"
#define SERIAL_BAUD 115200

// GPIO Pins (adjust for your PCB)
#define PIN_SOS_BUTTON       0   // Boot button (active LOW)
#define PIN_MODE_TOGGLE      9   // SPDT slide switch (active LOW = SILENT)
#define PIN_BUZZER           4   // Active HIGH piezo
#define PIN_HAPTIC           5   // Active HIGH vibration motor
#define PIN_SD_CS            10  // SD card chip select
#define PIN_LED_STATUS       48  // Built-in RGB LED (ESP32-S3)

// UART1 for GNSS
#define PIN_GPS_RX           17
#define PIN_GPS_TX           18
#define GPS_BAUD             9600

// I2C for Battery Fuel Gauge
#define PIN_I2C_SDA          8
#define PIN_I2C_SCL          9
#define MAX17048_ADDR        0x36

// BLE UUIDs (Nordic UART Service)
#define BLE_SERVICE_UUID     "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"
#define BLE_TX_CHAR_UUID     "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"  // Notify
#define BLE_RX_CHAR_UUID     "6E400002-B5A3-F393-E0A9-E50E24DCCA9E"  // Write

// Audio I2S (PCM is buffered in PSRAM and streamed to the browser over BLE)
#define I2S_WS               41
#define I2S_SD               42
#define I2S_SCK              40
#define I2S_PORT             I2S_NUM_0
#define SAMPLE_RATE          16000
#define SAMPLE_BITS          16
#define RECORD_TIME_SEC      30  // Max recording per file
#define AUDIO_CHUNK_BYTES    180
#define AUDIO_WINDOW_CHUNKS  8
#define AUDIO_PACKET_HEADER  12
#define AUDIO_PACKET_MAGIC   0xA5

// State Machine
enum class DeviceState {
  BOOTING,
  READY,
  SOS_ARMED,      // Button pressed, waiting for release/hold
  SOS_ACTIVE,     // SOS triggered, alerting
  SOS_CANCELLING, // 5s hold detected
  RECORDING_AUDIO,
  ERROR_STATE
};

enum class AlertMode {
  ALARM,   // Audible buzzer + haptic
  SILENT   // Haptic only
};

// ============================================================================
// GLOBAL STATE
// ============================================================================
DeviceState currentState = DeviceState::BOOTING;
AlertMode currentMode = AlertMode::ALARM;
bool sosButtonPressed = false;
bool modeSwitchState = false;
uint32_t sosPressStartTime = 0;
uint32_t lastGpsReport = 0;
uint32_t lastBatteryReport = 0;
uint32_t lastHeartbeat = 0;
uint32_t lastMicTelemetry = 0;

// GPS
TinyGPSPlus gps;
HardwareSerial gpsSerial(1);
float currentLat = 0.0, currentLon = 0.0, currentAcc = 0.0;
bool gpsValid = false;

// BLE
BLEServer* bleServer = nullptr;
BLECharacteristic* bleTxCharacteristic = nullptr;
BLECharacteristic* bleRxCharacteristic = nullptr;
bool bleConnected = false;

bool isRecording = false;
bool audioReady = false;
bool audioTransferActive = false;
bool micTelemetryEnabled = false;
bool safetyAlertActive = false;
uint8_t safetyAlertPhase = 0;
uint32_t safetyAlertPhaseAt = 0;
uint8_t* audioPcmBuffer = nullptr;
size_t audioPcmCapacity = 0;
size_t audioPcmBytes = 0;
uint32_t audioTransferId = 0;
int16_t audioReadBuffer[256];

void handleBleCommand(const String& command);
void triggerSos();
void cancelSos();
void readBattery();
void startAudioRecording();
void stopAudioRecording();
void sendAudioReady();
void sendNextAudioChunk(uint32_t sequence);
void runSelfTest();
void toggleMicTelemetry();
int32_t readMicPeak(uint32_t durationMs);
void startSafetyAlert();
void updateSafetyAlert(uint32_t now);

// ============================================================================
// PROTOCOL HELPERS
// ============================================================================
void sendSerial(const String& line) {
  Serial.println(line);
  if (bleConnected && bleTxCharacteristic) {
    const String framedLine = line + "\n";
    for (size_t offset = 0; offset < framedLine.length(); offset += 20) {
      const String part = framedLine.substring(offset, offset + 20);
      bleTxCharacteristic->setValue(part.c_str());
      bleTxCharacteristic->notify();
    }
  }
}

void sendFirmwareVersion() {
  sendSerial("VSAFE_FIRMWARE_VERSION=" + String(FIRMWARE_VERSION));
}

void sendState(DeviceState state) {
  String stateStr;
  switch (state) {
    case DeviceState::READY: stateStr = "READY"; break;
    case DeviceState::SOS_ACTIVE: stateStr = "SOS_ACTIVE"; break;
    case DeviceState::ERROR_STATE: stateStr = "ERROR"; break;
    default: stateStr = "UNKNOWN";
  }
  sendSerial("STATE=" + stateStr);
}

void sendEvent(const String& event, const String& extra = "") {
  String line = "VSAFE_EVENT=" + event;
  if (extra.length() > 0) line += "," + extra;
  sendSerial(line);
}

void sendMode(AlertMode mode) {
  sendSerial("MODE=" + String(mode == AlertMode::SILENT ? "SILENT" : "ALARM"));
}

void sendGps(float lat, float lon, float acc) {
  char buf[64];
  snprintf(buf, sizeof(buf), "GPS=%.6f,%.6f,%.1f", lat, lon, acc);
  sendSerial(buf);
}

void sendFeedbackComplete() {
  sendSerial("FEEDBACK_COMPLETE");
}

void sendBattery(float voltage, uint8_t percent) {
  char buf[64];
  snprintf(buf, sizeof(buf), "BATTERY=%.2f,%d", voltage, percent);
  sendSerial(buf);
}

// ============================================================================
// HARDWARE DRIVERS
// ============================================================================
void initPins() {
  pinMode(PIN_SOS_BUTTON, INPUT_PULLUP);
  pinMode(PIN_MODE_TOGGLE, INPUT_PULLUP);
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_HAPTIC, OUTPUT);
  pinMode(PIN_LED_STATUS, OUTPUT);
  digitalWrite(PIN_BUZZER, LOW);
  digitalWrite(PIN_HAPTIC, LOW);
  digitalWrite(PIN_LED_STATUS, LOW);
}

void initGps() {
  gpsSerial.begin(GPS_BAUD, SERIAL_8N1, PIN_GPS_RX, PIN_GPS_TX);
}

void initBattery() {
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
  // Quick check for MAX17048
  Wire.beginTransmission(MAX17048_ADDR);
  if (Wire.endTransmission() == 0) {
    sendSerial("BATTERY_GAUGE_OK");
  } else {
    sendSerial("WARNING: No battery gauge found");
  }
}

void initAudio() {
  // I2S configuration for MEMS microphone (INMP441 or similar)
  i2s_config_t i2sConfig = {
    .mode = (i2s_mode_t)(I2S_MODE_MASTER | I2S_MODE_RX),
    .sample_rate = SAMPLE_RATE,
    .bits_per_sample = I2S_BITS_PER_SAMPLE_16BIT,
    .channel_format = I2S_CHANNEL_FMT_ONLY_LEFT,
    .communication_format = I2S_COMM_FORMAT_STAND_I2S,
    .intr_alloc_flags = ESP_INTR_FLAG_LEVEL1,
    .dma_buf_count = 4,
    .dma_buf_len = 256,
    .use_apll = false,
    .tx_desc_auto_clear = false,
    .fixed_mclk = 0
  };
  
  i2s_pin_config_t pinConfig = {
    .bck_io_num = I2S_SCK,
    .ws_io_num = I2S_WS,
    .data_out_num = I2S_PIN_NO_CHANGE,
    .data_in_num = I2S_SD
  };
  
  i2s_driver_install(I2S_PORT, &i2sConfig, 0, nullptr);
  i2s_set_pin(I2S_PORT, &pinConfig);
  i2s_zero_dma_buffer(I2S_PORT);
}

int32_t readMicPeak(uint32_t durationMs) {
  int16_t samples[256];
  int32_t peak = 0;
  const uint32_t startedAt = millis();
  while (millis() - startedAt < durationMs) {
    size_t bytesRead = 0;
    if (i2s_read(I2S_PORT, samples, sizeof(samples), &bytesRead, pdMS_TO_TICKS(20)) != ESP_OK) {
      continue;
    }
    const size_t sampleCount = bytesRead / sizeof(int16_t);
    for (size_t index = 0; index < sampleCount; index += 1) {
      const int32_t magnitude = abs(static_cast<int32_t>(samples[index]));
      if (magnitude > peak) peak = magnitude;
    }
  }
  return peak;
}

void runSelfTest() {
  const int32_t peak = readMicPeak(500);
  sendSerial("VSAFE_EVENT=SELF_TEST_COMPLETE,MIC_PEAK=" + String(peak));
}

void toggleMicTelemetry() {
  micTelemetryEnabled = !micTelemetryEnabled;
  sendSerial(String("MIC_TELEMETRY=") + (micTelemetryEnabled ? "ON" : "OFF"));
}

class BleRxCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* characteristic) override {
    String value = characteristic->getValue().c_str();
    value.trim();
    handleBleCommand(value);
  }
};

class BleServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer*) override {
    bleConnected = true;
  }

  void onDisconnect(BLEServer*) override {
    bleConnected = false;
    audioTransferActive = false;
    BLEDevice::startAdvertising();
  }
};

void initBLE() {
  BLEDevice::init(DEVICE_NAME);
  BLEDevice::setMTU(247);
  bleServer = BLEDevice::createServer();
  bleServer->setCallbacks(new BleServerCallbacks());

  BLEService* service = bleServer->createService(BLE_SERVICE_UUID);

  bleTxCharacteristic = service->createCharacteristic(
    BLE_TX_CHAR_UUID,
    BLECharacteristic::PROPERTY_NOTIFY
  );
  bleTxCharacteristic->addDescriptor(new BLE2902());

  bleRxCharacteristic = service->createCharacteristic(
    BLE_RX_CHAR_UUID,
    BLECharacteristic::PROPERTY_WRITE
  );
  bleRxCharacteristic->setCallbacks(new BleRxCallbacks());

  service->start();

  BLEAdvertising* advertising = BLEDevice::getAdvertising();
  advertising->addServiceUUID(BLE_SERVICE_UUID);
  advertising->setScanResponse(true);
  advertising->setMinPreferred(0x06);
  advertising->setMinPreferred(0x12);
  BLEDevice::startAdvertising();

  sendSerial("BLE_READY");
}

void handleBleCommand(const String& cmd) {
  if (cmd == "GET_VERSION") {
    sendFirmwareVersion();
  } else if (cmd == "GET_STATE") {
    sendState(currentState);
  } else if (cmd == "GET_MODE") {
    sendMode(currentMode);
  } else if (cmd.startsWith("MODE=")) {
    String mode = cmd.substring(5);
    mode.toUpperCase();
    if (mode == "SILENT") {
      currentMode = AlertMode::SILENT;
      sendMode(currentMode);
    } else if (mode == "ALARM") {
      currentMode = AlertMode::ALARM;
      sendMode(currentMode);
    }
  } else if (cmd == "SOS_TRIGGER" || cmd == "S") {
    triggerSos();
  } else if (cmd == "SOS_CANCEL" || cmd == "C") {
    cancelSos();
  } else if (cmd == "GET_GPS") {
    if (gpsValid) sendGps(currentLat, currentLon, currentAcc);
  } else if (cmd == "GET_BATTERY") {
    readBattery();
  } else if (cmd == "RUN_SELF_TEST") {
    runSelfTest();
  } else if (cmd == "TOGGLE_MIC") {
    toggleMicTelemetry();
  } else if (cmd == "SAFETY_ALERT") {
    startSafetyAlert();
  } else if (cmd == "START_RECORDING") {
    startAudioRecording();
  } else if (cmd == "STOP_RECORDING") {
    stopAudioRecording();
  } else if (cmd == "AUDIO_STATUS") {
    if (audioReady) sendAudioReady();
    else if (isRecording) sendSerial("AUDIO_RECORDING=" + String(audioTransferId));
    else sendSerial("AUDIO_EMPTY");
  } else if (cmd.startsWith("AUDIO_GET:")) {
    const uint32_t requestedId = strtoul(cmd.substring(10).c_str(), nullptr, 10);
    if (audioReady && requestedId == audioTransferId && bleConnected) {
      audioTransferActive = true;
      sendNextAudioChunk(0);
    } else {
      sendSerial("AUDIO_ERROR:Unavailable");
    }
  } else if (cmd.startsWith("AUDIO_NEXT:")) {
    const String args = cmd.substring(11);
    const int separator = args.indexOf(':');
    if (separator > 0) {
      const uint32_t requestedId = strtoul(args.substring(0, separator).c_str(), nullptr, 10);
      const uint32_t sequence = strtoul(args.substring(separator + 1).c_str(), nullptr, 10);
      if (audioTransferActive && requestedId == audioTransferId) {
        sendNextAudioChunk(sequence);
      }
    }
  } else if (cmd.startsWith("AUDIO_ACK:")) {
    const uint32_t acknowledgedId = strtoul(cmd.substring(10).c_str(), nullptr, 10);
    if (audioReady && acknowledgedId == audioTransferId) {
      heap_caps_free(audioPcmBuffer);
      audioPcmBuffer = nullptr;
      audioPcmCapacity = 0;
      audioPcmBytes = 0;
      audioReady = false;
      audioTransferActive = false;
      audioTransferId = 0;
      sendSerial("AUDIO_CLEARED");
    }
  }
}

void sendAudioReady() {
  const uint32_t durationMs = audioPcmBytes * 1000UL / (SAMPLE_RATE * 2UL);
  sendSerial("AUDIO_READY=" + String(audioTransferId) + "," +
             String(audioPcmBytes) + "," + String(durationMs));
}

void sendNextAudioChunk(uint32_t sequence) {
  if (!audioTransferActive || !audioReady || !audioPcmBuffer || !bleConnected ||
      !bleTxCharacteristic) return;

  uint8_t packet[AUDIO_PACKET_HEADER + AUDIO_CHUNK_BYTES];
  for (uint8_t sent = 0; sent < AUDIO_WINDOW_CHUNKS; sent += 1, sequence += 1) {
    const size_t offset = static_cast<size_t>(sequence) * AUDIO_CHUNK_BYTES;
    if (offset >= audioPcmBytes) break;

    const size_t payloadBytes = min(
      static_cast<size_t>(AUDIO_CHUNK_BYTES),
      audioPcmBytes - offset
    );
    packet[0] = AUDIO_PACKET_MAGIC;
    packet[1] = 1;
    packet[2] = audioTransferId & 0xFF;
    packet[3] = (audioTransferId >> 8) & 0xFF;
    packet[4] = (audioTransferId >> 16) & 0xFF;
    packet[5] = (audioTransferId >> 24) & 0xFF;
    packet[6] = sequence & 0xFF;
    packet[7] = (sequence >> 8) & 0xFF;
    packet[8] = (sequence >> 16) & 0xFF;
    packet[9] = (sequence >> 24) & 0xFF;
    packet[10] = payloadBytes & 0xFF;
    packet[11] = (payloadBytes >> 8) & 0xFF;
    memcpy(packet + AUDIO_PACKET_HEADER, audioPcmBuffer + offset, payloadBytes);
    bleTxCharacteristic->setValue(packet, AUDIO_PACKET_HEADER + payloadBytes);
    bleTxCharacteristic->notify();
    delay(8);
  }
}

// ============================================================================
// ALERT FEEDBACK
// ============================================================================
void playAlertPattern() {
  // Different patterns for ALARM vs SILENT
  if (currentMode == AlertMode::ALARM) {
    // Audible: 3 short beeps
    for (int i = 0; i < 3; i++) {
      digitalWrite(PIN_BUZZER, HIGH);
      digitalWrite(PIN_HAPTIC, HIGH);
      delay(100);
      digitalWrite(PIN_BUZZER, LOW);
      digitalWrite(PIN_HAPTIC, LOW);
      delay(100);
    }
  } else {
    // Silent: 3 haptic pulses
    for (int i = 0; i < 3; i++) {
      digitalWrite(PIN_HAPTIC, HIGH);
      delay(150);
      digitalWrite(PIN_HAPTIC, LOW);
      delay(150);
    }
  }
  sendFeedbackComplete();
}

void startSosFeedback() {
  // Continuous pattern while SOS active
  // Handled in main loop
}

void updateSosFeedback() {
  static uint32_t lastToggle = 0;
  static bool buzzerState = false;
  
  if (millis() - lastToggle > 500) { // 1Hz toggle
    lastToggle = millis();
    buzzerState = !buzzerState;
    
    if (currentMode == AlertMode::ALARM) {
      digitalWrite(PIN_BUZZER, buzzerState);
    }
    digitalWrite(PIN_HAPTIC, buzzerState);
  }
}

void startSafetyAlert() {
  if (currentState == DeviceState::SOS_ACTIVE) return;
  safetyAlertActive = true;
  safetyAlertPhase = 1;
  safetyAlertPhaseAt = millis();
  digitalWrite(PIN_HAPTIC, HIGH);
}

void updateSafetyAlert(uint32_t now) {
  if (!safetyAlertActive) return;
  if (currentState == DeviceState::SOS_ACTIVE || safetyAlertPhase >= 4) {
    safetyAlertActive = false;
    digitalWrite(PIN_HAPTIC, LOW);
    return;
  }
  if (now - safetyAlertPhaseAt < 160) return;
  safetyAlertPhaseAt = now;
  safetyAlertPhase += 1;
  digitalWrite(PIN_HAPTIC, safetyAlertPhase % 2 == 0 ? LOW : HIGH);
}

void stopSosFeedback() {
  digitalWrite(PIN_BUZZER, LOW);
  digitalWrite(PIN_HAPTIC, LOW);
}

// ============================================================================
// SOS LOGIC
// ============================================================================
void triggerSos() {
  if (currentState == DeviceState::SOS_ACTIVE) return;
  
  currentState = DeviceState::SOS_ACTIVE;
  sendState(currentState);
  sendEvent("SOS_TRIGGERED", "MODE=" + String(currentMode == AlertMode::SILENT ? "SILENT" : "ALARM") + 
            ",LAT=" + String(currentLat, 6) + ",LON=" + String(currentLon, 6));
  
  playAlertPattern();
  startAudioRecording(); // Auto-record evidence
}

void cancelSos() {
  if (currentState != DeviceState::SOS_ACTIVE) return;
  
  currentState = DeviceState::READY;
  sendState(currentState);
  sendEvent("SOS_CANCELLED");
  stopSosFeedback();
  stopAudioRecording();
}

void checkSosButton() {
  bool pressed = digitalRead(PIN_SOS_BUTTON) == LOW;
  
  if (pressed && !sosButtonPressed) {
    // Button just pressed
    sosButtonPressed = true;
    sosPressStartTime = millis();
    currentState = DeviceState::SOS_ARMED;
  } else if (!pressed && sosButtonPressed) {
    // Button released
    sosButtonPressed = false;
    uint32_t pressDuration = millis() - sosPressStartTime;
    
    if (currentState == DeviceState::SOS_ARMED) {
      if (pressDuration < 5000) {
        // Short press -> Trigger SOS
        triggerSos();
      } else {
        // Long press (5s) -> Cancel SOS (if active)
        if (currentState == DeviceState::SOS_ACTIVE) {
          cancelSos();
        }
      }
    }
    currentState = DeviceState::READY;
  } else if (pressed && sosButtonPressed) {
    // Button held
    uint32_t pressDuration = millis() - sosPressStartTime;
    if (pressDuration >= 5000 && currentState == DeviceState::SOS_ARMED) {
      // 5s hold while armed -> Trigger SOS (alternative to short press)
      triggerSos();
    }
  }
}

void checkModeSwitch() {
  bool switchState = digitalRead(PIN_MODE_TOGGLE) == LOW; // LOW = SILENT
  
  if (switchState != modeSwitchState) {
    modeSwitchState = switchState;
    currentMode = switchState ? AlertMode::SILENT : AlertMode::ALARM;
    sendMode(currentMode);
  }
}

// ============================================================================
// GPS HANDLING
// ============================================================================
void updateGps() {
  while (gpsSerial.available()) {
    gps.encode(gpsSerial.read());
  }
  
  if (gps.location.isUpdated() && gps.location.isValid()) {
    currentLat = gps.location.lat();
    currentLon = gps.location.lng();
    currentAcc = gps.hdop.isValid() ? gps.hdop.hdop() * 1.5 : 10.0; // Estimate accuracy
    gpsValid = true;
  }
  
  // Report GPS every 5 seconds if valid
  if (gpsValid && millis() - lastGpsReport > 5000) {
    sendGps(currentLat, currentLon, currentAcc);
    lastGpsReport = millis();
  }
}

// ============================================================================
// BATTERY MONITORING
// ============================================================================
void readBattery() {
  // Read MAX17048 (VCELL register 0x02, SOC register 0x04)
  Wire.beginTransmission(MAX17048_ADDR);
  Wire.write(0x02); // VCELL
  Wire.endTransmission(false);
  Wire.requestFrom(MAX17048_ADDR, 2);
  if (Wire.available() >= 2) {
    uint16_t vcell = (Wire.read() << 8) | Wire.read();
    float voltage = vcell * 0.000078125; // 78.125 uV per LSB
    
    Wire.beginTransmission(MAX17048_ADDR);
    Wire.write(0x04); // SOC
    Wire.endTransmission(false);
    Wire.requestFrom(MAX17048_ADDR, 2);
    uint8_t percent = 0;
    if (Wire.available() >= 2) {
      uint16_t soc = (Wire.read() << 8) | Wire.read();
      percent = soc >> 8; // High byte is percentage
    }
    
    sendBattery(voltage, percent);
  }
}

// ============================================================================
// AUDIO RECORDING (PSRAM buffer, no SD card)
// ============================================================================
void startAudioRecording() {
  if (isRecording) return;
  if (audioReady) {
    sendSerial("AUDIO_ERROR:Previous recording not uploaded");
    return;
  }
  
  audioPcmCapacity = SAMPLE_RATE * RECORD_TIME_SEC * 2UL;
  if (!psramFound()) {
    audioPcmCapacity = 0;
    sendSerial("AUDIO_ERROR:PSRAM required");
    return;
  }
  audioPcmBuffer = static_cast<uint8_t*>(
    heap_caps_malloc(audioPcmCapacity, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT)
  );
  if (!audioPcmBuffer) {
    audioPcmCapacity = 0;
    sendSerial("AUDIO_ERROR:PSRAM allocation failed");
    return;
  }

  audioPcmBytes = 0;
  audioTransferId = esp_random();
  if (audioTransferId == 0) audioTransferId = 1;
  isRecording = true;
  sendSerial("AUDIO_RECORDING=" + String(audioTransferId));
}

void stopAudioRecording() {
  if (!isRecording) return;

  isRecording = false;
  audioTransferActive = false;
  audioReady = audioPcmBytes > 0;
  if (audioReady) {
    sendAudioReady();
  } else {
    heap_caps_free(audioPcmBuffer);
    audioPcmBuffer = nullptr;
    audioPcmCapacity = 0;
    audioTransferId = 0;
    sendSerial("AUDIO_ERROR:Recording contained no samples");
  }
}

void updateAudioRecording() {
  if (!isRecording || !audioPcmBuffer) return;

  size_t bytesRead = 0;
  const esp_err_t error = i2s_read(
    I2S_PORT,
    audioReadBuffer,
    sizeof(audioReadBuffer),
    &bytesRead,
    pdMS_TO_TICKS(20)
  );
  if (error != ESP_OK || bytesRead == 0) return;

  const size_t remaining = audioPcmCapacity - audioPcmBytes;
  const size_t bytesToCopy = min(bytesRead, remaining);
  memcpy(audioPcmBuffer + audioPcmBytes, audioReadBuffer, bytesToCopy);
  audioPcmBytes += bytesToCopy;

  if (audioPcmBytes >= audioPcmCapacity) {
    stopAudioRecording();
  }
}

// ============================================================================
// STATUS LED
// ============================================================================
void updateStatusLed() {
  static uint32_t lastBlink = 0;
  static bool ledState = false;
  
  uint32_t interval;
  switch (currentState) {
    case DeviceState::BOOTING: interval = 100; break;
    case DeviceState::READY: interval = 2000; break;
    case DeviceState::SOS_ACTIVE: interval = 200; break;
    case DeviceState::RECORDING_AUDIO: interval = 500; break;
    case DeviceState::ERROR_STATE: interval = 100; break;
    default: interval = 1000;
  }
  
  if (millis() - lastBlink > interval) {
    lastBlink = millis();
    ledState = !ledState;
    digitalWrite(PIN_LED_STATUS, ledState);
  }
}

// ============================================================================
// SERIAL COMMAND HANDLING (Host -> ESP32)
// ============================================================================
void handleSerialCommand(String cmd) {
  cmd.trim();
  cmd.toUpperCase();
  
  if (cmd == "GET_VERSION") {
    sendFirmwareVersion();
  } else if (cmd == "GET_STATE") {
    sendState(currentState);
  } else if (cmd == "GET_MODE") {
    sendMode(currentMode);
  } else if (cmd == "GET_GPS") {
    if (gpsValid) sendGps(currentLat, currentLon, currentAcc);
    else sendSerial("GPS_INVALID");
  } else if (cmd == "GET_BATTERY") {
    readBattery();
  } else if (cmd.startsWith("MODE=")) {
    String mode = cmd.substring(5);
    if (mode == "SILENT") currentMode = AlertMode::SILENT;
    else if (mode == "ALARM") currentMode = AlertMode::ALARM;
    sendMode(currentMode);
  } else if (cmd == "SOS_TRIGGER" || cmd == "S") {
    triggerSos();
  } else if (cmd == "SOS_CANCEL" || cmd == "C") {
    cancelSos();
  } else if (cmd == "RUN_SELF_TEST" || cmd == "T") {
    runSelfTest();
  } else if (cmd == "TOGGLE_MIC" || cmd == "M") {
    toggleMicTelemetry();
  } else if (cmd == "SAFETY_ALERT") {
    startSafetyAlert();
  } else if (cmd == "AUDIO_STATUS") {
    if (audioReady) sendAudioReady();
    else if (isRecording) sendSerial("AUDIO_RECORDING=" + String(audioTransferId));
    else sendSerial("AUDIO_EMPTY");
  } else if (cmd == "START_RECORDING") {
    startAudioRecording();
  } else if (cmd == "STOP_RECORDING") {
    stopAudioRecording();
  } else if (cmd == "RESET") {
    ESP.restart();
  }
}

// ============================================================================
// ARDUINO SETUP / LOOP
// ============================================================================
void setup() {
  Serial.begin(SERIAL_BAUD);
  while (!Serial) delay(10); // Wait for USB CDC
  
  initPins();
  initGps();
  initBattery();
  initAudio();
  initBLE();
  
  currentState = DeviceState::READY;
  sendFirmwareVersion();
  sendState(currentState);
  sendMode(currentMode);
  
  // Initial GPS fix attempt
  sendSerial("SYSTEM_READY");
}

void loop() {
  uint32_t now = millis();
  
  // Handle incoming serial commands (Web Serial)
  if (Serial.available()) {
    String cmd = Serial.readStringUntil('\n');
    handleSerialCommand(cmd);
  }
  
  // Handle BLE commands (via callbacks)
  // Handled in BleRxCallbacks
  
  // State machine
  checkSosButton();
  checkModeSwitch();
  updateGps();
  
  if (currentState == DeviceState::SOS_ACTIVE) {
    updateSosFeedback();
  }
  updateSafetyAlert(now);
  
  if (isRecording) {
    updateAudioRecording();
  }
  if (micTelemetryEnabled && !isRecording && now - lastMicTelemetry >= 100) {
    lastMicTelemetry = now;
    sendSerial("VU:" + String(readMicPeak(10)));
  }
  
  // Periodic tasks
  if (now - lastBatteryReport > 30000) { // Every 30s
    readBattery();
    lastBatteryReport = now;
  }
  
  if (now - lastHeartbeat > 10000) { // Every 10s
    sendSerial("HEARTBEAT");
    lastHeartbeat = now;
  }
  
  updateStatusLed();
  
  // Feed watchdog
  yield();
}