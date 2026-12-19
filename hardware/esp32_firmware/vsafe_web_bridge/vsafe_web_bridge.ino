/*
 * VSafe ESP32-S3 Firmware — Web Bridge Edition
 * Board: YD-ESP32-23 (ESP32-S3-N16R8, 16MB Flash, 8MB PSRAM)
 * Baud: 115200 (USB CDC Serial)
 * 
 * Pinout (DO NOT CHANGE):
 *   GPIO 1   : SOS Button (INPUT_PULLUP, active LOW)
 *   GPIO 5   : Mode Switch (INPUT_PULLUP, LOW=SILENT, HIGH=ALARM)
 *   GPIO 6   : Green LED (READY)
 *   GPIO 7   : Red LED (SOS_ACTIVE)
 *   GPIO 15  : Yellow LED (SILENT / cancel-hold indicator)
 *   GPIO 16  : Passive Piezo Buzzer (via 220Ω)
 *   GPIO 17  : Haptic Motor (via IRLZ44N MOSFET + 1N5819 flyback)
 *   GPIO 40  : I2S SCK  (INMP441)
 *   GPIO 41  : I2S WS   (INMP441)
 *   GPIO 42  : I2S SD   (INMP441)
 */

#include <Arduino.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <driver/i2s.h>
#include <esp_heap_caps.h>
#include <esp_system.h>
#include <cstring>

#define DEVICE_NAME "VSafe-S3"
#define BLE_SERVICE_UUID "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"
#define BLE_TX_CHAR_UUID "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"
#define BLE_RX_CHAR_UUID "6E400002-B5A3-F393-E0A9-E50E24DCCA9E"
#define RECORD_TIME_SEC 30
#define AUDIO_CHUNK_BYTES 180
#define AUDIO_WINDOW_CHUNKS 8
#define AUDIO_PACKET_HEADER 12
#define AUDIO_PACKET_MAGIC 0xA5

// ============================================================================
// PIN DEFINITIONS (IMMUTABLE)
// ============================================================================
constexpr uint8_t PIN_SOS_BTN      = 1;
constexpr uint8_t PIN_MODE_SWITCH  = 5;
constexpr uint8_t PIN_LED_GREEN    = 6;
constexpr uint8_t PIN_LED_RED      = 7;
constexpr uint8_t PIN_LED_YELLOW   = 15;
constexpr uint8_t PIN_BUZZER       = 16;
constexpr uint8_t PIN_HAPTIC       = 17;

// I2S Microphone (INMP441)
constexpr uint8_t PIN_I2S_SCK      = 40;
constexpr uint8_t PIN_I2S_WS       = 41;
constexpr uint8_t PIN_I2S_SD       = 42;
constexpr i2s_port_t I2S_PORT      = I2S_NUM_0;
constexpr uint32_t I2S_SAMPLE_RATE = 16000;

// ============================================================================
// STATE MACHINE
// ============================================================================
enum class State : uint8_t { READY = 0, SOS_ACTIVE = 1 };
enum class Mode : uint8_t { ALARM = 0, SILENT = 1 };

State currentState = State::READY;
Mode  currentMode  = Mode::ALARM;

// ============================================================================
// BUTTON DEBOUNCE & CANCEL GUARD
// ============================================================================
constexpr uint32_t DEBOUNCE_MS       = 40;
constexpr uint32_t CANCEL_HOLD_MS    = 3000;

uint32_t btnLastChange   = 0;
bool     btnLastStable   = HIGH;
bool     btnCurrentRaw   = HIGH;
bool     cancelArmed     = false;
uint32_t cancelHoldStart = 0;

// ============================================================================
// TIMING / LED / AUDIO
// ============================================================================
uint32_t lastHeartbeat    = 0;
uint32_t lastMicSample    = 0;
uint32_t ledBlinkTimer    = 0;
uint32_t audioTelemTimer  = 0;

bool     ledGreenOn  = false;
bool     ledRedOn    = false;
bool     ledYellowOn = false;

// Audio
int32_t  micDcOffset   = 0;
uint32_t dcSamples     = 0;
int32_t  micPeak       = 0;
constexpr uint32_t DC_CALIBRATION_SAMPLES = 2000;

// ============================================================================
// SERIAL COMMAND BUFFER
// ============================================================================
String serialCmdBuffer = "";

BLECharacteristic* bleTxCharacteristic = nullptr;
BLECharacteristic* bleRxCharacteristic = nullptr;
bool bleConnected = false;
bool isRecording = false;
bool audioReady = false;
bool audioTransferActive = false;
bool safetyAlertActive = false;
uint8_t safetyAlertPhase = 0;
uint32_t safetyAlertPhaseAt = 0;
uint8_t* audioPcmBuffer = nullptr;
size_t audioPcmCapacity = 0;
size_t audioPcmBytes = 0;
uint32_t audioTransferId = 0;
int32_t audioReadBuffer[128];

void processDeviceCommand(String command);
void startAudioRecording();
void stopAudioRecording();
void sendAudioReady();
void sendNextAudioChunk(uint32_t sequence);
void updateAudioRecording();
void startSafetyAlert();
void updateSafetyAlert(uint32_t now);

void sendSerial(const String& line) {
  Serial.println(line);
  if (!bleConnected || !bleTxCharacteristic) return;

  const String framedLine = line + "\n";
  for (size_t offset = 0; offset < framedLine.length(); offset += 20) {
    const String part = framedLine.substring(offset, offset + 20);
    bleTxCharacteristic->setValue(part.c_str());
    bleTxCharacteristic->notify();
  }
}

class BleRxCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* characteristic) override {
    processDeviceCommand(String(characteristic->getValue().c_str()));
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

  BLEServer* server = BLEDevice::createServer();
  server->setCallbacks(new BleServerCallbacks());
  BLEService* service = server->createService(BLE_SERVICE_UUID);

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
}

// ============================================================================
// I2S CONFIGURATION
// ============================================================================
void initI2S() {
  i2s_config_t i2s_config = {
    .mode                 = (i2s_mode_t)(I2S_MODE_MASTER | I2S_MODE_RX),
    .sample_rate          = I2S_SAMPLE_RATE,
    .bits_per_sample      = I2S_BITS_PER_SAMPLE_32BIT,
    .channel_format       = I2S_CHANNEL_FMT_ONLY_LEFT,
    .communication_format = I2S_COMM_FORMAT_STAND_I2S,
    .intr_alloc_flags     = ESP_INTR_FLAG_LEVEL1,
    .dma_buf_count        = 8,
    .dma_buf_len          = 256,
    .use_apll             = false,
    .tx_desc_auto_clear   = false,
    .fixed_mclk           = 0
  };

  i2s_pin_config_t pin_config = {
    .bck_io_num   = PIN_I2S_SCK,
    .ws_io_num    = PIN_I2S_WS,
    .data_out_num = I2S_PIN_NO_CHANGE,
    .data_in_num  = PIN_I2S_SD
  };

  ESP_ERROR_CHECK(i2s_driver_install(I2S_PORT, &i2s_config, 0, nullptr));
  ESP_ERROR_CHECK(i2s_set_pin(I2S_PORT, &pin_config));
  ESP_ERROR_CHECK(i2s_zero_dma_buffer(I2S_PORT));

  // Warm-up reads
  int32_t dummy[64];
  size_t bytes;
  for (int i = 0; i < 10; ++i) {
    i2s_read(I2S_PORT, dummy, sizeof(dummy), &bytes, pdMS_TO_TICKS(10));
  }
}

// ============================================================================
// HARDWARE INIT
// ============================================================================
void initPins() {
  pinMode(PIN_SOS_BTN,      INPUT_PULLUP);
  pinMode(PIN_MODE_SWITCH,  INPUT_PULLUP);
  pinMode(PIN_LED_GREEN,    OUTPUT);
  pinMode(PIN_LED_RED,      OUTPUT);
  pinMode(PIN_LED_YELLOW,   OUTPUT);
  pinMode(PIN_BUZZER,       OUTPUT);
  pinMode(PIN_HAPTIC,       OUTPUT);

  digitalWrite(PIN_LED_GREEN,  LOW);
  digitalWrite(PIN_LED_RED,    LOW);
  digitalWrite(PIN_LED_YELLOW, LOW);
  digitalWrite(PIN_BUZZER,     LOW);
  digitalWrite(PIN_HAPTIC,     LOW);

  ledcAttachChannel(PIN_BUZZER, 4000, 8, 0);   // Buzzer PWM
  ledcAttachChannel(PIN_HAPTIC, 1000, 8, 1);   // Haptic PWM
}

// ============================================================================
// LED CONTROL
// ============================================================================
inline void setLED(uint8_t pin, bool on) { digitalWrite(pin, on ? HIGH : LOW); }

void updateLEDs(uint32_t now) {
  switch (currentState) {
    case State::READY:
      // Slow green pulse
      if (now - ledBlinkTimer > 2000) { ledBlinkTimer = now; ledGreenOn = !ledGreenOn; }
      setLED(PIN_LED_GREEN, ledGreenOn);
      setLED(PIN_LED_RED,    false);
      setLED(PIN_LED_YELLOW, false);
      break;

    case State::SOS_ACTIVE:
      // Fast red blink
      if (now - ledBlinkTimer > 150) { ledBlinkTimer = now; ledRedOn = !ledRedOn; }
      setLED(PIN_LED_RED, ledRedOn);
      setLED(PIN_LED_GREEN, false);

      // Yellow indicates SILENT mode
      setLED(PIN_LED_YELLOW, currentMode == Mode::SILENT);
      break;
  }
}

// ============================================================================
// BUZZER / HAPTIC FEEDBACK
// ============================================================================
void playStartupChirp() {
  // Three ascending tones
  for (int f : {1000, 1500, 2000}) {
    ledcWriteTone(PIN_BUZZER, f);
    ledcWrite(PIN_HAPTIC, 180);
    delay(80);
    ledcWriteTone(PIN_BUZZER, 0);
    ledcWrite(PIN_HAPTIC, 0);
    delay(40);
  }
}

void playSOSTriggerFeedback() {
  if (currentMode == Mode::ALARM) {
    // Loud dual-tone burst
    for (int i = 0; i < 3; ++i) {
      ledcWriteTone(PIN_BUZZER, 2800); ledcWrite(PIN_HAPTIC, 255); delay(100);
      ledcWriteTone(PIN_BUZZER, 2100); ledcWrite(PIN_HAPTIC, 100); delay(100);
    }
  } else {
    // Silent: double haptic tap
    for (int i = 0; i < 2; ++i) {
      ledcWrite(PIN_HAPTIC, 200); delay(80);
      ledcWrite(PIN_HAPTIC, 0);   delay(80);
    }
  }
  ledcWriteTone(PIN_BUZZER, 0);
  ledcWrite(PIN_HAPTIC, 0);
}

void playDisarmConfirmation() {
  // Double beep + double haptic
  for (int i = 0; i < 2; ++i) {
    ledcWriteTone(PIN_BUZZER, 1500); ledcWrite(PIN_HAPTIC, 200); delay(100);
    ledcWriteTone(PIN_BUZZER, 0);    ledcWrite(PIN_HAPTIC, 0);   delay(80);
  }
}

void updateActuators(uint32_t now) {
  static uint32_t lastActuatorUpdate = 0;
  if (now - lastActuatorUpdate < 50) return;
  lastActuatorUpdate = now;

  if (currentState == State::SOS_ACTIVE) {
    if (currentMode == Mode::ALARM) {
      // Siren: alternating tones
      static bool toneHigh = true;
      toneHigh = !toneHigh;
      ledcWriteTone(PIN_BUZZER, toneHigh ? 2800 : 2100);
      // Pulsing haptic
      static uint8_t hapticLevel = 255;
      hapticLevel = (hapticLevel == 255) ? 100 : 255;
      ledcWrite(PIN_HAPTIC, hapticLevel);
    } else {
      // SILENT: buzzer OFF, steady Red+Yellow LEDs, subtle haptic heartbeat
      ledcWriteTone(PIN_BUZZER, 0);
      static uint32_t hapticTimer = 0;
      if (now - hapticTimer > 1500) {
        hapticTimer = now;
        ledcWrite(PIN_HAPTIC, 160);
        delay(60);
        ledcWrite(PIN_HAPTIC, 0);
      }
    }
  } else {
    ledcWriteTone(PIN_BUZZER, 0);
    if (!safetyAlertActive) ledcWrite(PIN_HAPTIC, 0);
  }
}

void startSafetyAlert() {
  if (currentState == State::SOS_ACTIVE) return;
  safetyAlertActive = true;
  safetyAlertPhase = 1;
  safetyAlertPhaseAt = millis();
  ledcWrite(PIN_HAPTIC, 200);
}

void updateSafetyAlert(uint32_t now) {
  if (!safetyAlertActive) return;
  if (currentState == State::SOS_ACTIVE || safetyAlertPhase >= 4) {
    safetyAlertActive = false;
    ledcWrite(PIN_HAPTIC, 0);
    return;
  }
  if (now - safetyAlertPhaseAt < 160) return;
  safetyAlertPhaseAt = now;
  safetyAlertPhase += 1;
  ledcWrite(PIN_HAPTIC, safetyAlertPhase % 2 == 0 ? 0 : 200);
}

// ============================================================================
// CANCEL-HOLD VISUAL FEEDBACK
// ============================================================================
void updateCancelHoldIndicator(uint32_t now) {
  if (cancelArmed && currentState == State::SOS_ACTIVE) {
    uint32_t held = now - cancelHoldStart;
    // Rapid yellow blink during hold
    if (now - ledBlinkTimer > 80) { ledBlinkTimer = now; ledYellowOn = !ledYellowOn; }
    setLED(PIN_LED_YELLOW, ledYellowOn);
  }
}

// ============================================================================
// MICROPHONE PEAK DETECTION
// ============================================================================
int32_t readMicPeak() {
  int32_t samples[128];
  size_t bytes;
  esp_err_t err = i2s_read(I2S_PORT, samples, sizeof(samples), &bytes, pdMS_TO_TICKS(20));
  if (err != ESP_OK || bytes == 0) return micPeak;

  int count = bytes / 4;
  int32_t peak = 0;

  for (int i = 0; i < count; ++i) {
    int32_t val = samples[i] >> 11;  // 32-bit to ~21-bit
    if (dcSamples < DC_CALIBRATION_SAMPLES) {
      micDcOffset += val;
      dcSamples++;
    } else {
      int32_t centered = val - (micDcOffset / DC_CALIBRATION_SAMPLES);
      int32_t mag = abs(centered);
      if (mag > peak) peak = mag;
    }
  }
  micPeak = peak;
  return peak;
}

void startAudioRecording() {
  if (isRecording) return;
  if (audioReady) {
    sendSerial("AUDIO_ERROR:Previous recording not uploaded");
    return;
  }
  if (!psramFound()) {
    sendSerial("AUDIO_ERROR:PSRAM required");
    return;
  }

  audioPcmCapacity = I2S_SAMPLE_RATE * RECORD_TIME_SEC * 2UL;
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
    return;
  }

  heap_caps_free(audioPcmBuffer);
  audioPcmBuffer = nullptr;
  audioPcmCapacity = 0;
  audioTransferId = 0;
  sendSerial("AUDIO_ERROR:Recording contained no samples");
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

  const size_t sampleCount = bytesRead / sizeof(int32_t);
  for (size_t index = 0; index < sampleCount; index += 1) {
    const int16_t sample = static_cast<int16_t>(audioReadBuffer[index] >> 16);
    if (audioPcmBytes + sizeof(sample) > audioPcmCapacity) break;
    memcpy(audioPcmBuffer + audioPcmBytes, &sample, sizeof(sample));
    audioPcmBytes += sizeof(sample);
  }

  if (audioPcmBytes >= audioPcmCapacity) stopAudioRecording();
}

void sendAudioReady() {
  const uint32_t durationMs = audioPcmBytes * 1000UL / (I2S_SAMPLE_RATE * 2UL);
  sendSerial("AUDIO_READY=" + String(audioTransferId) + "," +
             String(audioPcmBytes) + "," + String(durationMs));
}

void sendNextAudioChunk(uint32_t sequence) {
  if (!audioTransferActive || !audioReady || !audioPcmBuffer ||
      !bleConnected || !bleTxCharacteristic) return;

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
// EVENT JSON SERIALIZATION
// ============================================================================
void sendEvent(const char* type, int32_t mic_peak = -1) {
  uint32_t uptime = millis();
  String line = "EVENT:{\"type\":\"";
  line += type;
  line += "\",\"state\":\"";
  line += currentState == State::READY ? "READY" : "SOS_ACTIVE";
  line += "\",\"mode\":\"";
  line += currentMode == Mode::ALARM ? "ALARM" : "SILENT";
  line += "\",\"mic_peak\":";
  line += String(mic_peak >= 0 ? mic_peak : micPeak);
  line += ",\"uptime_ms\":";
  line += String(uptime);
  line += "}";
  sendSerial(line);
}

void sendHeartbeat() {
  sendEvent("HEARTBEAT");
}

// ============================================================================
// STATE TRANSITIONS
// ============================================================================
void enterSOSActive() {
  currentState = State::SOS_ACTIVE;
  cancelArmed = false;
  sendEvent("SOS_TRIGGERED");
  playSOSTriggerFeedback();
  startAudioRecording();
}

void exitSOSActive() {
  currentState = State::READY;
  cancelArmed = false;
  sendEvent("SOS_DISARMED");
  stopAudioRecording();
  playDisarmConfirmation();
}

void toggleMode() {
  currentMode = (currentMode == Mode::ALARM) ? Mode::SILENT : Mode::ALARM;
  sendEvent("MODE_CHANGED");
}

// ============================================================================
// BUTTON HANDLING (40ms debounce + release-before-cancel)
// ============================================================================
void handleButton(uint32_t now) {
  bool raw = digitalRead(PIN_SOS_BTN);

  // Debounce
  if (raw != btnCurrentRaw) {
    btnCurrentRaw = raw;
    btnLastChange = now;
    return;
  }
  if (now - btnLastChange < DEBOUNCE_MS) return;

  // Stable state changed
  if (raw != btnLastStable) {
    btnLastStable = raw;

    if (raw == LOW) { // Pressed
      if (currentState == State::READY) {
        enterSOSActive();
      } else if (currentState == State::SOS_ACTIVE && !cancelArmed) {
        // First release after SOS trigger arms cancellation
        cancelArmed = true;
        cancelHoldStart = now;
      }
    } else { // Released
      if (cancelArmed && currentState == State::SOS_ACTIVE) {
        uint32_t held = now - cancelHoldStart;
        if (held >= CANCEL_HOLD_MS) {
          exitSOSActive(); // 3-second hold confirmed
        }
        cancelArmed = false; // Abort if released early
      }
    }
  }

  // Continuous hold check while armed
  if (cancelArmed && currentState == State::SOS_ACTIVE && raw == LOW) {
    if (now - cancelHoldStart >= CANCEL_HOLD_MS) {
      exitSOSActive();
    }
  }
}

// ============================================================================
// MODE SWITCH HANDLING
// ============================================================================
static bool lastModeRaw = HIGH;
void handleModeSwitch(uint32_t now) {
  static uint32_t modeLastChange = 0;
  bool raw = digitalRead(PIN_MODE_SWITCH);

  if (raw != lastModeRaw) {
    modeLastChange = now;
    lastModeRaw = raw;
    return;
  }
  if (now - modeLastChange < DEBOUNCE_MS) return;

  // Switch is stable
  Mode newMode = (raw == LOW) ? Mode::SILENT : Mode::ALARM;
  if (newMode != currentMode) {
    currentMode = newMode;
    sendEvent("MODE_CHANGED");
  }
}

// ============================================================================
// SERIAL COMMAND PARSING (from Web App)
// ============================================================================
void processDeviceCommand(String command) {
  command.trim();
  command.toUpperCase();

  if (command == "GET_VERSION") {
    sendSerial("VSAFE_FIRMWARE_VERSION=1.0.0");
  } else if (command == "GET_STATE" || command == "P") {
    sendEvent("STATUS");
  } else if (command == "GET_MODE") {
    sendEvent("MODE_CHANGED");
  } else if (command.startsWith("MODE=")) {
    const String requestedMode = command.substring(5);
    if (requestedMode == "SILENT") currentMode = Mode::SILENT;
    else if (requestedMode == "ALARM") currentMode = Mode::ALARM;
    sendEvent("MODE_CHANGED");
  } else if (command == "SOS_TRIGGER" || command == "S") {
    if (currentState == State::READY) enterSOSActive();
  } else if (command == "SOS_CANCEL" || command == "C") {
    if (currentState == State::SOS_ACTIVE) exitSOSActive();
  } else if (command == "RUN_SELF_TEST" || command == "T") {
    runSelfTest();
  } else if (command == "TOGGLE_MIC" || command == "M") {
    toggleMicVUMeter();
  } else if (command == "SAFETY_ALERT") {
    startSafetyAlert();
  } else if (command == "AUDIO_STATUS") {
    if (audioReady) sendAudioReady();
    else if (isRecording) sendSerial("AUDIO_RECORDING=" + String(audioTransferId));
    else sendSerial("AUDIO_EMPTY");
  } else if (command == "START_RECORDING") {
    startAudioRecording();
  } else if (command == "STOP_RECORDING") {
    stopAudioRecording();
  } else if (command.startsWith("AUDIO_GET:")) {
    const uint32_t requestedId = strtoul(command.substring(10).c_str(), nullptr, 10);
    if (audioReady && requestedId == audioTransferId && bleConnected) {
      audioTransferActive = true;
      sendNextAudioChunk(0);
    } else {
      sendSerial("AUDIO_ERROR:Unavailable");
    }
  } else if (command.startsWith("AUDIO_NEXT:")) {
    const String args = command.substring(11);
    const int separator = args.indexOf(':');
    if (separator > 0) {
      const uint32_t requestedId = strtoul(args.substring(0, separator).c_str(), nullptr, 10);
      const uint32_t sequence = strtoul(args.substring(separator + 1).c_str(), nullptr, 10);
      if (audioTransferActive && requestedId == audioTransferId) sendNextAudioChunk(sequence);
    }
  } else if (command.startsWith("AUDIO_ACK:")) {
    const uint32_t acknowledgedId = strtoul(command.substring(10).c_str(), nullptr, 10);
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
  } else if (command == "GET_GPS") {
    sendSerial("GPS_INVALID");
  } else if (command == "GET_BATTERY") {
    sendSerial("BATTERY_GAUGE_UNAVAILABLE");
  } else if (command == "RESET") {
    ESP.restart();
  }
}

void handleSerialInput() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      if (serialCmdBuffer.length() > 0) {
        processDeviceCommand(serialCmdBuffer);
        serialCmdBuffer = "";
      }
    } else {
      serialCmdBuffer += c;
    }
  }
}

// ============================================================================
// SELF-TEST (unchanged from verified firmware)
// ============================================================================
void runSelfTest() {
  Serial.println("=== VSafe Self-Test ===");

  // 1. LED test
  Serial.println("[1/6] LEDs...");
  setLED(PIN_LED_GREEN, HIGH); delay(200); setLED(PIN_LED_GREEN, LOW);
  setLED(PIN_LED_RED,   HIGH); delay(200); setLED(PIN_LED_RED,   LOW);
  setLED(PIN_LED_YELLOW,HIGH); delay(200); setLED(PIN_LED_YELLOW,LOW);

  // 2. Buzzer
  Serial.println("[2/6] Buzzer...");
  ledcWriteTone(PIN_BUZZER, 1000); delay(150); ledcWriteTone(PIN_BUZZER, 0);

  // 3. Haptic
  Serial.println("[3/6] Haptic...");
  ledcWrite(PIN_HAPTIC, 200); delay(150); ledcWrite(PIN_HAPTIC, 0);

  // 4. SOS Button
  Serial.println("[4/6] SOS Button (press to continue)...");
  while (digitalRead(PIN_SOS_BTN) == HIGH) delay(10);
  while (digitalRead(PIN_SOS_BTN) == LOW)  delay(10);
  Serial.println("      OK");

  // 5. Mode Switch
  Serial.println("[5/6] Mode Switch (toggle to continue)...");
  bool startMode = digitalRead(PIN_MODE_SWITCH);
  while (digitalRead(PIN_MODE_SWITCH) == startMode) delay(10);
  Serial.println("      OK");

  // 6. Microphone
  Serial.println("[6/6] Microphone (sampling 1s)...");
  uint32_t start = millis();
  int32_t maxPeak = 0;
  while (millis() - start < 1000) {
    int32_t p = readMicPeak();
    if (p > maxPeak) maxPeak = p;
  }
  Serial.printf("      Peak: %ld\n", maxPeak);

  Serial.println("=== Self-Test PASSED ===");
  sendEvent("SELF_TEST_COMPLETE");
}

// ============================================================================
// MIC VU METER (serial command 'm')
// ============================================================================
bool micVUMeterActive = false;
void toggleMicVUMeter() {
  micVUMeterActive = !micVUMeterActive;
  Serial.printf("Mic VU Meter: %s\n", micVUMeterActive ? "ON" : "OFF");
}

// ============================================================================
// SETUP
// ============================================================================
void setup() {
  Serial.begin(115200);
  // Wait for USB CDC (max 3s)
  uint32_t start = millis();
  while (!Serial && millis() - start < 3000) delay(10);

  initPins();
  initI2S();
  initBLE();

  playStartupChirp();
  currentMode = (digitalRead(PIN_MODE_SWITCH) == LOW) ? Mode::SILENT : Mode::ALARM;

  sendSerial("VSAFE_FIRMWARE_VERSION=1.0.0");
  sendSerial("VSafe ESP32-S3 Ready");
  sendEvent("BOOT");
}

// ============================================================================
// MAIN LOOP
// ============================================================================
void loop() {
  uint32_t now = millis();

  handleSerialInput();
  handleButton(now);
  handleModeSwitch(now);

  if (isRecording) {
    updateAudioRecording();
  } else if (now - lastMicSample > 20) {
    lastMicSample = now;
    readMicPeak();
  }

  // Actuators & LEDs
  updateActuators(now);
  updateSafetyAlert(now);
  updateLEDs(now);
  updateCancelHoldIndicator(now);

  // Mic VU Meter streaming
  if (micVUMeterActive && now - audioTelemTimer > 100) {
    audioTelemTimer = now;
    Serial.printf("VU:%ld\n", micPeak);
  }

  // Periodic telemetry
  if (currentState == State::SOS_ACTIVE) {
    if (now - audioTelemTimer > 500) {
      audioTelemTimer = now;
      sendEvent("AUDIO_TELEMETRY");
    }
  }

  if (now - lastHeartbeat > 10000) {
    lastHeartbeat = now;
    sendHeartbeat();
  }
}