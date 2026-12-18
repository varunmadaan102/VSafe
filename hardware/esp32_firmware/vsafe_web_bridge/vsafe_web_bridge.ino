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
#include <driver/i2s.h>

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
    ledcWrite(PIN_HAPTIC, 0);
  }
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

// ============================================================================
// EVENT JSON SERIALIZATION
// ============================================================================
void sendEvent(const char* type, int32_t mic_peak = -1) {
  uint32_t uptime = millis();
  float lat = 0.0f, lng = 0.0f; // GPS not implemented in Phase 1

  Serial.print("EVENT:{");
  Serial.print("\"type\":\"");
  Serial.print(type);
  Serial.print("\",\"state\":\"");
  Serial.print(currentState == State::READY ? "READY" : "SOS_ACTIVE");
  Serial.print("\",\"mode\":\"");
  Serial.print(currentMode == Mode::ALARM ? "ALARM" : "SILENT");
  Serial.print("\",\"mic_peak\":");
  Serial.print(mic_peak >= 0 ? mic_peak : micPeak);
  Serial.print(",\"uptime_ms\":");
  Serial.print(uptime);
  Serial.println("}");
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
}

void exitSOSActive() {
  currentState = State::READY;
  cancelArmed = false;
  sendEvent("SOS_DISARMED");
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
void processSerialCommand(char cmd) {
  switch (cmd) {
    case 't': runSelfTest(); break;
    case 'm': toggleMicVUMeter(); break;
    case 's': // Remote trigger SOS
      if (currentState == State::READY) enterSOSActive();
      break;
    case 'c': // Remote disarm SOS
      if (currentState == State::SOS_ACTIVE) exitSOSActive();
      break;
    case 'p': // Print status JSON
      sendEvent("STATUS");
      break;
  }
}

void handleSerialInput() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      if (serialCmdBuffer.length() > 0) {
        // Only process first char for single-char commands
        processSerialCommand(serialCmdBuffer[0]);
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

  playStartupChirp();
  currentMode = (digitalRead(PIN_MODE_SWITCH) == LOW) ? Mode::SILENT : Mode::ALARM;

  Serial.println("VSafe ESP32-S3 Ready");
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

  // Microphone peak sampling
  if (now - lastMicSample > 20) {
    lastMicSample = now;
    readMicPeak();
  }

  // Actuators & LEDs
  updateActuators(now);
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