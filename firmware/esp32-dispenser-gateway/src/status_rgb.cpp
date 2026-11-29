/*
 * SHIBURG WORKS - Flow Touch
 * Status RGB LED Controller (ESP32-S3 Onboard WS2812B @ GPIO 48)
 * 
 * Copyright (C) 2026 SHIBURG WORKS. All Rights Reserved.
 * Open-Source License: MIT
 */

#include "status_rgb.h"

StatusRGBController StatusRGB;

StatusRGBController::StatusRGBController()
    : _pin(PIN_RGB_LED),
      _current_mode(RGB_MODE_BOOT_RESET),
      _state_start_ms(0),
      _last_tick_ms(0),
      _step_counter(0),
      _max_brightness(64),
      _enabled(true) {}

void StatusRGBController::setEnabled(bool enabled) {
    _enabled = enabled;
    if (!_enabled) {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
        rgbLedWrite(_pin, 0, 0, 0);
#else
        neopixelWrite(_pin, 0, 0, 0);
#endif
    }
}

void StatusRGBController::writeColor(uint8_t r, uint8_t g, uint8_t b) {
    if (!_enabled) {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
        rgbLedWrite(_pin, 0, 0, 0);
#else
        neopixelWrite(_pin, 0, 0, 0);
#endif
        return;
    }

    // Scale color by max_brightness (0-255)
    uint8_t sc_r = (uint8_t)(((uint16_t)r * _max_brightness) / 255);
    uint8_t sc_g = (uint8_t)(((uint16_t)g * _max_brightness) / 255);
    uint8_t sc_b = (uint8_t)(((uint16_t)b * _max_brightness) / 255);

#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
    // Arduino-ESP32 v3.0+ recommended unified RGB LED API (replaces deprecated neopixelWrite)
    rgbLedWrite(_pin, sc_r, sc_g, sc_b);
#elif defined(ESP32) && defined(CONFIG_IDF_TARGET_ESP32S3)
    // Arduino-ESP32 v2.x native neopixelWrite built-in
    neopixelWrite(_pin, sc_r, sc_g, sc_b);
#elif defined(RGB_BUILTIN)
    neopixelWrite(_pin, sc_r, sc_g, sc_b);
#else
    // Fallback standard call
    neopixelWrite(_pin, sc_r, sc_g, sc_b);
#endif
}

void StatusRGBController::begin(uint8_t pin, uint8_t brightness) {
    _pin = pin;
    _max_brightness = brightness;
    _state_start_ms = millis();
    _last_tick_ms = millis();
    _step_counter = 0;
    pinMode(_pin, OUTPUT);
    setMode(RGB_MODE_BOOT_RESET);
}

void StatusRGBController::setMode(RGBStatusMode mode) {
    if (_current_mode == mode && mode != RGB_MODE_EMERGENCY_STOP) return;
    _current_mode = mode;
    _state_start_ms = millis();
    _step_counter = 0;
}

void StatusRGBController::update() {
    if (!_enabled) return;
    uint32_t now = millis();
    if (now - _last_tick_ms < 20) return; // 50 Hz smooth refresh
    _last_tick_ms = now;

    uint32_t elapsed = now - _state_start_ms;

    switch (_current_mode) {
        case RGB_MODE_OFF:
            writeColor(0, 0, 0);
            break;

        case RGB_MODE_BOOT_RESET: {
            // Purple pulse 3 times (period 400ms: 200ms on, 200ms off)
            uint32_t cycle = elapsed % 400;
            if (elapsed < 1200) {
                if (cycle < 200) {
                    writeColor(140, 0, 220); // Purple
                } else {
                    writeColor(0, 0, 0);
                }
            } else {
                // Done boot reset pulses, transition to connecting or standby
                writeColor(0, 80, 180);
            }
            break;
        }

        case RGB_MODE_WIFI_CONNECTING: {
            // Slow Breathing Blue (sine wave 0..255 over 2000ms)
            float phase = (float)(elapsed % 2000) / 2000.0f * 3.14159f * 2.0f;
            float val = (sin(phase - 1.57f) + 1.0f) * 0.5f; // 0.0 to 1.0
            uint8_t b = (uint8_t)(40 + val * 215);
            uint8_t g = (uint8_t)(val * 50);
            writeColor(0, g, b);
            break;
        }

        case RGB_MODE_WIFI_AP: {
            // Amber / Cyan slow alternation (period 1600ms)
            if ((elapsed % 1600) < 800) {
                writeColor(255, 120, 0); // Amber
            } else {
                writeColor(0, 180, 200); // Cyan
            }
            break;
        }

        case RGB_MODE_STANDBY: {
            // Elegant Ice Cyan solid / very gentle breathing (R:0, G:180, B:230)
            float phase = (float)(elapsed % 4000) / 4000.0f * 3.14159f * 2.0f;
            float val = (sin(phase) + 1.0f) * 0.5f; // subtle pulsation
            uint8_t g = (uint8_t)(140 + val * 40);
            uint8_t b = (uint8_t)(180 + val * 55);
            writeColor(0, g, b);
            break;
        }

        case RGB_MODE_DISPENSE_COOL: {
            // Ambient water: Dynamic Cyan wave pulsation (period 800ms)
            float phase = (float)(elapsed % 800) / 800.0f * 3.14159f * 2.0f;
            float val = (sin(phase) + 1.0f) * 0.5f;
            uint8_t g = (uint8_t)(100 + val * 155);
            writeColor(0, g, 255);
            break;
        }

        case RGB_MODE_DISPENSE_HOT: {
            // Hot water (>=45C): Scarlet/Gold warning pulse (period 600ms)
            float phase = (float)(elapsed % 600) / 600.0f * 3.14159f * 2.0f;
            float val = (sin(phase) + 1.0f) * 0.5f;
            uint8_t r = 255;
            uint8_t g = (uint8_t)(30 + val * 80); // scarlet to warm orange
            writeColor(r, g, 0);
            break;
        }

        case RGB_MODE_EMERGENCY_STOP: {
            // Fast Red Strobe 5 times (total 500ms: 50ms ON, 50ms OFF)
            if (elapsed < 600) {
                if ((elapsed % 100) < 50) {
                    writeColor(255, 0, 0); // Pure Scarlet Red
                } else {
                    writeColor(0, 0, 0);
                }
            } else {
                // Return to standby after emergency burst
                setMode(RGB_MODE_STANDBY);
            }
            break;
        }

        case RGB_MODE_WATCHDOG_ALARM: {
            // Red / Blue rapid police beacon (period 200ms)
            if ((elapsed % 200) < 100) {
                writeColor(255, 0, 0);
            } else {
                writeColor(0, 0, 255);
            }
            break;
        }

        case RGB_MODE_ERROR: {
            // Solid Red warning with slow blinking (period 1000ms: 800ms on, 200ms off)
            if ((elapsed % 1000) < 800) {
                writeColor(255, 10, 10);
            } else {
                writeColor(40, 0, 0);
            }
            break;
        }
    }
}
