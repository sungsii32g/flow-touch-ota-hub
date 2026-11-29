/*
 * SHIBURG WORKS - Flow Touch
 * Status RGB LED Controller (ESP32-S3 Onboard WS2812B @ GPIO 48)
 * 
 * Copyright (C) 2026 SHIBURG WORKS. All Rights Reserved.
 * Open-Source License: MIT
 * 
 * DISCLAIMER & AS-IS NOTICE:
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.
 */

#ifndef STATUS_RGB_H
#define STATUS_RGB_H

#include <Arduino.h>

#ifndef PIN_RGB_LED
#define PIN_RGB_LED 48
#endif

enum RGBStatusMode {
    RGB_MODE_OFF = 0,
    RGB_MODE_BOOT_RESET,      // Boot/Stop burst: Purple pulse 3x
    RGB_MODE_WIFI_CONNECTING,  // WiFi STA connecting: Slow Breathing Blue
    RGB_MODE_WIFI_AP,          // SoftAP fallback: Amber / Cyan slow alternation
    RGB_MODE_STANDBY,          // System Ready: Elegant Ice Cyan solid / gentle glow
    RGB_MODE_DISPENSE_COOL,    // Ambient water dispense (<45C): Dynamic Cyan wave
    RGB_MODE_DISPENSE_HOT,     // Hot water dispense (>=45C): Scarlet/Gold warning breathing
    RGB_MODE_EMERGENCY_STOP,   // Emergency STOP: Fast Red Strobe 5x
    RGB_MODE_WATCHDOG_ALARM,   // Heartbeat timeout: Red/Blue police alternate beacon
    RGB_MODE_ERROR             // System Error (E01-E07): Solid Red warning
};

class StatusRGBController {
private:
    uint8_t _pin;
    RGBStatusMode _current_mode;
    uint32_t _state_start_ms;
    uint32_t _last_tick_ms;
    uint8_t _step_counter;
    uint8_t _max_brightness; // 0-255 scaling for comfortable ambient glow
    bool _enabled;

    void writeColor(uint8_t r, uint8_t g, uint8_t b);

public:
    StatusRGBController();
    void begin(uint8_t pin = PIN_RGB_LED, uint8_t brightness = 64);
    void setMode(RGBStatusMode mode);
    RGBStatusMode getMode() const { return _current_mode; }
    void setEnabled(bool enabled);
    bool isEnabled() const { return _enabled; }
    void update(); // Non-blocking tick called inside loop()
};

extern StatusRGBController StatusRGB;

#endif // STATUS_RGB_H
