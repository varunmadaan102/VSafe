# VSafe Hardware Integration Guide

## Overview
This document describes the hardware architecture for the VSafe ESP32-S3 device, including schematics, component selection, PCB layout guidelines, and firmware integration.

---

## System Architecture

```
┌─────────────────────────────────────────────────────────────────┐
                        VSafe ESP32-S3 Device
└─────────────────────────────────────────────────────────────────┘
                              │
        ┌─────────────────────┼─────────────────────┐
        ▼                     ▼                     ▼
┌───────────────┐    ┌───────────────┐    ┌───────────────┐
│   Power &     │    │  Sensors &    │    │  Connectivity │
│   Management  │    │  Actuators    │    │               │
├───────────────┤    ├───────────────┤    ├───────────────┤
│ • LiPo 3.7V   │    │ • GNSS (UART) │    │ • USB-C (CDC) │
│ • MAX17048    │    │ • MEMS Mic    │    │ • BLE 5.0     │
│ • USB-C PD    │    │ • Buzzer      │    │ • (Optional)  │
│ • 3.3V LDO    │    │ • Haptic      │    │   LTE/NB-IoT  │
└───────────────┘    │ • Buttons     │    └───────────────┘
                     │ • SD Card     │
                     └───────────────┘
                              │
                              ▼
                   ┌─────────────────────┐
                   │   ESP32-S3          │
                   │   (Dual-core,       │
                   │   240MHz, 512KB SRAM,│
                   │   8MB PSRAM,        │
                   │   16MB Flash,       │
                   │   USB OTG, BLE 5.0) │
                   └─────────────────────┘
```

---

## Pin Assignments (ESP32-S3 DevKitC-1 / Custom PCB)

| Function | GPIO | Pin | Notes |
|----------|------|-----|-------|
| **USB-CDC** | 19/20 | D+/D- | Native USB PHY |
| **SOS Button** | 0 | BOOT | Active LOW, internal pull-up |
| **Mode Toggle** | 9 | GPIO9 | SPDT switch, Active LOW = SILENT |
| **Buzzer** | 4 | GPIO4 | Active HIGH, PWM capable |
| **Haptic Motor** | 5 | GPIO5 | Active HIGH, PWM capable |
| **Status LED** | 48 | GPIO48 | Built-in RGB (WS2812) |
| **SD Card CS** | 10 | GPIO10 | SPI |
| **SD Card MOSI** | 11 | GPIO11 | SPI |
| **SD Card MISO** | 13 | GPIO13 | SPI |
| **SD Card SCK** | 12 | GPIO12 | SPI |
| **GNSS RX** | 17 | GPIO17 | UART1 RX |
| **GNSS TX** | 18 | GPIO18 | UART1 TX |
| **I2C SDA** | 8 | GPIO8 | Battery gauge, sensors |
| **I2C SCL** | 9 | GPIO9 | Shared with mode toggle! |
| **I2S WS** | 41 | GPIO41 | MEMS Mic |
| **I2S SD** | 42 | GPIO42 | MEMS Mic |
| **I2S SCK** | 40 | GPIO40 | MEMS Mic |
| **Battery ADC** | 1 | GPIO1 | VBAT divider (if no gauge) |

> ⚠️ **Note**: GPIO9 is used for both Mode Toggle AND I2C SCL. Use GPIO8/18 for I2C instead, or add level shifter.

---

## Component Selection

### Power Management
| Component | Part | Specs | Purpose |
|-----------|------|-------|---------|
| Battery | LiPo 3.7V 1000mAh+ | 3.7V, ≥1Ah, JST-PH 2.0 | Main power |
| Fuel Gauge | MAX17048 | I2C, 1% accuracy, 3μA | Battery % & voltage |
| USB-C PD | IP2721 / IP5306 | 5V/3A, CC logic | USB-C charging + 5V out |
| LDO | AMS1117-3.3 | 3.3V, 1A | 3.3V rail (if not using IP5306) |
| Protection | BQ24074 | LiPo charge + protection | Alternative all-in-one |

### GNSS (Choose One)
| Option | Part | Interface | Pros | Cons |
|--------|------|-----------|------|------|
| **u-blox MAX-M10S** | MAX-M10S-0-10 | UART 9600 | Ultra-low power, 1.5m accuracy | Needs external antenna |
| **Quectel L76K** | L76K | UART 9600 | Low cost, built-in LNA | Higher power |
| **SIM7080G** | SIM7080G | UART + AT | LTE-M/NB-IoT + GNSS | Complex, higher power |
| **u-blox ZOE-M8Q** | ZOE-M8Q | I2C + UART | Tiny, low power | Limited availability |

### Audio (MEMS Microphone)
| Part | Interface | Sample Rate | SNR | Notes |
|------|-----------|-------------|-----|-------|
| **INMP441** | I2S | 16-48kHz | 61dB | Bottom port, 2.5V |
| **ICS43434** | I2S | 16-48kHz | 65dB | Top port, 1.8-3.3V |
| **SPH0645LM4H** | I2S | 16-48kHz | 65dB | Popular, good docs |

### Actuators
| Function | Part | Drive | Notes |
|----------|------|-------|-------|
| Buzzer | PKM13EPYH4000-A0 | 3.3V PWM | 4kHz, 85dB @ 10cm |
| Haptic | DRV2605L + LRA | I2C | Rich haptics, licensed effects |
| Haptic (simple) | 10mm ERM motor | GPIO + MOSFET | Simple vibration |

### Storage
| Part | Interface | Capacity | Speed |
|------|-----------|----------|-------|
| MicroSD | SPI (SDIO better) | 2GB-32GB | Class 10/U1 minimum |

---

## Power Budget (Estimated)

| Component | Active Current | Sleep Current | Duty Cycle | Avg Current |
|-----------|---------------|---------------|------------|-------------|
| ESP32-S3 (active) | 80mA | - | 10% | 8mA |
| ESP32-S3 (light sleep) | - | 800μA | 85% | 680μA |
| ESP32-S3 (deep sleep) | - | 50μA | 5% | 2.5μA |
| GNSS (MAX-M10S) | 18mA | 15μA | 10% | 1.8mA |
| MEMS Mic (I2S) | 1.5mA | - | 5% | 75μA |
| MAX17048 | - | 3μA | 100% | 3μA |
| Buzzer (active) | 30mA | - | 1% | 300μA |
| Haptic (ERM) | 50mA | - | 1% | 500μA |
| SD Card (write) | 50mA | - | 1% | 500μA |
| **Total (Active)** | **~250mA** | | | |
| **Total (Sleep)** | | **~900μA** | | |

**Battery Life Estimates (1000mAh LiPo):**
- Active tracking (GPS + BLE): ~4 hours
- Standby (BLE advertising): ~45 days
- Deep sleep (wake on button): ~2 years

---

## Schematic Guidelines

### USB-C Connector
```
USB-C Receptacle (Type-C, 16-pin)
├── VBUS ────→ IP2721 VIN (5V input)
├── GND ────→ GND plane
├── D+ ─────→ ESP32 GPIO19 (USB_D+)
├── D- ─────→ ESP32 GPIO20 (USB_D-)
├── CC1 ─────→ IP2721 CC1 (5.1kΩ to GND)
├── CC2 ─────→ IP2721 CC2 (5.1kΩ to GND)
├── SBU1/2 ──→ NC (or ESD protection)
└── Shield ──→ GND (via 0Ω resistor)
```

### ESP32-S3 Power
```
3.3V Rail:
├── USB 5V ──→ IP2721/AMS1117 ──→ 3.3V ──→ ESP32 VDD_3V3
├── Battery ──→ IP5306 BAT ──→ 3.3V ──→ ESP32 VDD_3V3 (backup)
├── 10μF + 0.1μF decoupling at each VDD pin
└── Ferrite bead on analog VDDA

RTC/Backup:
├── 3.3V ──→ 100Ω ──→ ESP32 VDD_RTC (for RTC retention)
└── Optional: CR2032 + diode ORing
```

### GNSS (MAX-M10S)
```
MAX-M10S:
├── VCC ────→ 3.3V (with 10μF + 0.1μF)
├── GND ────→ GND
├── RXD ─────→ ESP32 GPIO18 (UART1 TX) via level shift if 1.8V
├── TXD ─────→ ESP32 GPIO17 (UART1 RX) 
├── PPS ─────→ GPIO (optional, for time sync)
├── RST ─────→ GPIO (optional, active LOW)
├── ANT ─────→ u.FL → Patch antenna (28dB LNA)
└── V_BCKP ──→ 3.3V (backup for hot start)
```

### MEMS Microphone (I2S)
```
INMP441:
├── VDD ────→ 3.3V
├── GND ────→ GND
├── SD ──────→ ESP32 GPIO42 (I2S_DATA_IN)
├── WS ──────→ ESP32 GPIO41 (I2S_WS)
├── SCK ─────→ ESP32 GPIO40 (I2S_BCK)
├── L/R ─────→ GND (Left channel)
└── Decoupling: 0.1μF + 10μF near VDD
```

### SD Card (SPI Mode)
```
MicroSD Socket:
├── VCC ────→ 3.3V (10μF + 0.1μF)
├── GND ────→ GND
├── CLK ─────→ ESP32 GPIO12 (SPI_SCK)
├── CMD ─────→ ESP32 GPIO11 (SPI_MOSI)
├── DAT0 ────→ ESP32 GPIO13 (SPI_MISO)
├── DAT3 ────→ ESP32 GPIO10 (SPI_CS) with 10kΩ pull-up
├── CD ──────→ GPIO (card detect, optional)
└── WP ──────→ GND (write protect disabled)
```

### Buttons & Switches
```
SOS Button (Boot):
├── One side → ESP32 GPIO0
├── Other side → GND
├── 10kΩ pull-up (internal OK)
└── Debounce: 100nF to GND

Mode Toggle (SPDT):
├── Center → ESP32 GPIO9
├── Position 1 → GND (SILENT)
├── Position 2 → 3.3V (ALARM) or NC with pull-up
└── 10kΩ pull-up to 3.3V
```

### Actuators
```
Buzzer (PKM13EPYH4000):
├── + ────→ ESP32 GPIO4 via 100Ω
├── - ────→ GND
└── Optional: NPN transistor if >3.3V needed

Haptic ERM Motor:
├── + ────→ 3.3V
├── - ────→ NPN (2N2222) Collector
├── Base ──→ ESP32 GPIO5 via 1kΩ
├── Emitter → GND
├── Flyback diode (1N4148) across motor
└── 0.1μF across motor terminals
```

### Battery Gauge (MAX17048)
```
MAX17048:
├── VDD ────→ 3.3V
├── GND ────→ GND
├── SDA ─────→ ESP32 GPIO8 (I2C) + 4.7kΩ pull-up
├── SCL ─────→ ESP32 GPIO18 (I2C) + 4.7kΩ pull-up  (NOT GPIO9!)
├── ALRT ────→ GPIO (optional, low-battery interrupt)
└── Decoupling: 0.1μF at VDD
```

---

## PCB Layout Guidelines

### Layer Stack (4-layer recommended)
```
Layer 1: Top (Signals + Components)
Layer 2: GND Plane (Solid)
Layer 3: Power Plane (3.3V, VBAT, 5V)
Layer 4: Bottom (Signals + Components)
```

### Critical Rules
1. **GNSS Antenna**: Keep-out zone 10mm around antenna, no copper pours
2. **USB D+/D-**: 90Ω differential pair, length-matched <0.1mm
3. **I2S Lines**: Keep SCK/WS/SD together, away from noisy signals
4. **SPI SD Card**: Short traces, series termination (33Ω) on CLK/CMD
5. **I2C**: 4.7kΩ pull-ups near master, route as differential-ish pair
4. **Power**: Star grounding at battery connector, separate analog/digital
5. **Decoupling**: 0.1μF at every VDD pin, 10μF bulk per rail
6. **ESD**: TVS diodes on USB, buttons, SD card, antenna

### Thermal
- ESP32-S3: Thermal vias under chip to GND plane
- LDO/Charger: Large copper pours, thermal relief on pads
- Motor driver: Adequate copper for current

---

## Firmware Integration

### Build Options
| Method | Command | Best For |
|--------|---------|----------|
| **PlatformIO** | `pio run --target upload` | Generic ESP32-S3 DevKitC-1 |
| **ESP-IDF** | `idf.py flash monitor` | Production, OTA, size optimization |
| **Arduino IDE** | Open `hardware/esp32_firmware/vsafe_web_bridge/vsafe_web_bridge.ino` | YD-ESP32-23 board firmware |

The Arduino IDE sketch matches the YD-ESP32-23 pinout above and supports BLE NUS plus up to 30 seconds of audio buffered in PSRAM. Audio transfer uses Web Bluetooth and does not require an SD card. Enable the board's 8 MB OPI PSRAM and 16 MB flash in the Arduino IDE board settings before uploading.

### Flash Commands
```bash
# PlatformIO (auto-detect port)
pio run --target upload

# ESP-IDF (manual port)
idf.py -p /dev/ttyUSB0 flash monitor

# Erase flash (if needed)
esptool.py --chip esp32s3 --port /dev/ttyUSB0 erase_flash
```

### Partition Table (16MB)
| Partition | Size | Purpose |
|-----------|------|---------|
| nvs | 16KB | WiFi/BLE credentials |
| otadata | 8KB | OTA metadata |
| phy_init | 4KB | RF calibration |
| factory | 3MB | Main firmware |
| ota_0 | 3MB | OTA slot 0 |
| ota_1 | 3MB | OTA slot 1 |
| storage (FAT) | ~7MB | Audio logs, config |

### OTA Updates
```cpp
// In firmware - check for OTA
#include <esp_ota_ops.h>
#include <esp_https_ota.h>

// Trigger from web dashboard via BLE/Serial command
// "OTA_START" → download from HTTPS → verify → swap → reboot
```

---

## Testing & Debugging

### Bring-up Checklist
- [ ] 3.3V rail stable (no ripple >50mV)
- [ ] ESP32 boots, serial console at 115200
- [ ] USB-CDC enumerates on host (Web Serial works)
- [ ] BLE advertises "VSafe-S3" and the website connects using Web Bluetooth
- [ ] SOS button triggers serial event
- [ ] Mode toggle changes MODE=SILENT/ALARM
- [ ] Buzzer/haptic respond to SOS
- [ ] GNSS gets fix (indoor: may need 5-10min)
- [ ] MEMS mic records 16 kHz mono audio in PSRAM; website receives and uploads the WAV
- [ ] MAX17048 reports voltage + SOC
- [ ] Deep sleep + wake on button works
- [ ] OTA update via HTTPS works

### Debug Interfaces
| Interface | Purpose |
|-----------|---------|
| USB-CDC (Serial) | Primary debug, Web Serial protocol |
| JTAG (ESP-Prog) | Breakpoints, register inspection |
| BLE NUS | Wireless debug, Android app |
| GPIO48 LED | Visual status (boot/ready/SOS/error) |

### Common Issues
| Symptom | Cause | Fix |
|---------|-------|-----|
| No USB serial | GPIO19/20 not connected | Check USB-C D+/D- |
| BLE not advertising | Antenna not connected | Check RF path |
| GPS no fix | Indoor / antenna | Move outside, check antenna |
| SD card fail | SPI wiring / CS pin | Check GPIO10, level shift |
| I2S no audio | Clock config / wiring | Check WS/SCK/SD pins |
| Brownout reset | Insufficient power | Larger cap, check LDO current |

---

## Enclosure Design

### Requirements
- IP65 minimum (dust + water jets)
- USB-C accessible (charging + data)
- SOS button tactile, raised
- Mode toggle visible/feelable
- Buzzer port open (acoustic mesh)
- GPS antenna clear view of sky
- BLE antenna clear (no metal near)
- Battery replaceable (optional)

### Suggested Dimensions
- **PCB**: 50mm × 35mm × 1.6mm (4-layer)
- **Enclosure**: 60mm × 45mm × 18mm
- **Battery**: 55mm × 35mm × 8mm (1000mAh pouch)
- **Weight target**: <50g without battery

---

## Bill of Materials (BOM) - Estimated Cost

| Qty | Part | Unit Cost (USD) | Total |
|-----|------|-----------------|-------|
| 1 | ESP32-S3-WROOM-1 (16MB Flash, 8MB PSRAM) | $4.50 | $4.50 |
| 1 | MAX17048G+U | $1.20 | $1.20 |
| 1 | IP2721 / IP5306 | $0.80 | $0.80 |
| 1 | MAX-M10S GNSS | $8.00 | $8.00 |
| 1 | INMP441 MEMS Mic | $0.60 | $0.60 |
| 1 | PKM13EPYH4000 Buzzer | $0.30 | $0.30 |
| 1 | 10mm ERM Motor | $0.50 | $0.50 |
| 1 | MicroSD Socket | $0.40 | $0.40 |
| 1 | Tactile Switch (SOS) | $0.10 | $0.10 |
| 1 | SPDT Slide Switch | $0.20 | $0.20 |
| 1 | USB-C Receptacle | $0.30 | $0.30 |
| 1 | LiPo 1000mAh | $3.00 | $3.00 |
| 1 | PCB (4-layer, 50×35mm) | $2.00 | $2.00 |
| 10 | Passives (caps, resistors, diodes) | $0.05 | $0.50 |
| 1 | Enclosure + hardware | $3.00 | $3.00 |
| **Total** | | | **~$26.00** |

> Volume pricing (1k+) can reduce to ~$15/unit

---

## Regulatory Considerations

| Region | Requirements |
|--------|--------------|
| **FCC (US)** | Part 15B (unintentional radiator), Part 15.247 (BLE) |
| **CE (EU)** | EN 55032, EN 55035, EN 300 328 (BLE), RoHS, REACH |
| **IC (Canada)** | RSS-247 (BLE), RSS-Gen |
| **Bluetooth** | Qualification (use ESP32's qualified controller) |
| **Battery** | UN38.3 (transport), IEC 62133 (safety) |

---

## Next Steps

1. **Schematic Capture** → KiCad / Eagle / Altium
2. **PCB Layout** → Follow guidelines above
3. **Prototype** → JLCPCB / PCBWay (5-10 units)
4. **Bring-up** → Test each subsystem
5. **Enclosure** → 3D print → Injection mold
6. **Certification** → Pre-compliance → Full certification
7. **Production** → Panelize PCB, SMT assembly, testing jig

---

## Resources

- [ESP32-S3 Datasheet](https://www.espressif.com/sites/default/files/documentation/esp32-s3_datasheet_en.pdf)
- [ESP32-S3 Hardware Design Guidelines](https://www.espressif.com/sites/default/files/documentation/esp32-s3_hardware_design_guidelines_en.pdf)
- [MAX17048 Datasheet](https://www.analog.com/media/en/technical-documentation/data-sheets/max17048-max17049.pdf)
- [u-blox MAX-M10S Integration Manual](https://content.u-blox.com/sites/default/files/MAX-M10S_IntegrationManual_UBX-20019652.pdf)
- [INMP441 Datasheet](https://www.invensense.com/wp-content/uploads/2015/02/DS-000069-INMP441-v1.1.pdf)
- [TinyGPS++ Library](https://github.com/mikalhart/TinyGPSPlus)
- [ESP-IDF Programming Guide](https://docs.espressif.com/projects/esp-idf/en/latest/esp32s3/)