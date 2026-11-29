/**
 * @file voca_rf_sdk.h
 * @brief SHIBURG Flow Touch - Public Control SDK Interface (Binary Link Header)
 * Copyright (C) 2026 SHIBURG WORKS. Licensed under MIT (Application Layer).
 *
 * Precompiled static control engine (libvoca_rf_sdk.a) provides hardware control,
 * flow telemetry, safety timeouts, and maintenance command execution.
 */
#ifndef VOCA_RF_SDK_H
#define VOCA_RF_SDK_H

#include <Arduino.h>
#include <SPI.h>

#ifndef PIN_SPI_SCK
#define PIN_SPI_SCK 12
#endif
#ifndef PIN_SPI_MISO
#define PIN_SPI_MISO 13
#endif
#ifndef PIN_SPI_MOSI
#define PIN_SPI_MOSI 11
#endif
#ifndef PIN_NRF24_CSN
#define PIN_NRF24_CSN 10
#endif
#ifndef PIN_NRF24_CE
#define PIN_NRF24_CE 9
#endif
#ifndef PIN_RGB_LED
#define PIN_RGB_LED 48
#endif
#ifndef PIN_EMERGENCY_BTN
#define PIN_EMERGENCY_BTN 0
#endif

typedef void (*VocaTelemetryCb)(uint16_t flowCc, uint8_t tempC, bool ackReceived);
typedef void (*VocaFinishedCb)(uint16_t finalFlowCc);

#ifdef __cplusplus
extern "C" {
#endif

bool _voca_abi_begin(uint8_t cePin, uint8_t csnPin, int8_t sck, int8_t miso, int8_t mosi);
bool _voca_abi_dispense(uint16_t volumeCc, uint8_t tempC);
bool _voca_abi_stop(void);
void _voca_abi_loop(void);
void _voca_abi_on_telemetry(VocaTelemetryCb cb);
void _voca_abi_on_finished(VocaFinishedCb cb);
bool _voca_abi_wakeup(void);
bool _voca_abi_is_dispensing(void);
uint16_t _voca_abi_get_flow(void);
uint8_t _voca_abi_get_temp(void);
uint8_t _voca_abi_get_ambient(void);
bool _voca_abi_is_ack(void);
bool _voca_abi_is_timeout_no_response(void);
bool _voca_abi_pair_cstr(const char *sequence);
bool _voca_abi_reset_filter(uint16_t capacityGal);
bool _voca_abi_start_calibration(void);
bool _voca_abi_query_pressure(void);
bool _voca_abi_start_hot_water_test(void);
bool _voca_abi_set_calib_factor(uint8_t factorOrCc);
float _voca_abi_get_dyn_pressure(void);
float _voca_abi_get_stat_pressure(void);
uint8_t _voca_abi_get_error_code(void);
bool _voca_abi_is_ready(void);
bool _voca_abi_is_oem_dispensing(void);
uint16_t _voca_abi_get_oem_flow(void);
uint8_t _voca_abi_get_filter_status(void);
uint8_t _voca_abi_get_filter_bars(void);
uint8_t _voca_abi_get_calib_factor(void);
void _voca_abi_clear_error(void);
bool _voca_abi_get_diagnostics(uint8_t *statusReg, uint8_t *configReg, uint8_t *fifoReg, uint8_t *setupAw);
bool _voca_abi_send_test_burst(uint8_t repeats, uint8_t testType);
bool _voca_abi_is_pairing_ack(void);
bool _voca_abi_is_filter_reset_ack(void);
bool _voca_abi_is_calib_ack(void);
bool _voca_abi_is_temp_comp_ack(void);
const char *_voca_abi_get_last_stop_reason_str(void);

#ifdef __cplusplus
}
#endif

#ifdef __cplusplus
inline bool voca_begin(uint8_t cePin = PIN_NRF24_CE, uint8_t csnPin = PIN_NRF24_CSN,
                       int8_t sck = PIN_SPI_SCK, int8_t miso = PIN_SPI_MISO, int8_t mosi = PIN_SPI_MOSI) {
  return _voca_abi_begin(cePin, csnPin, sck, miso, mosi);
}
inline bool voca_dispense(uint16_t volumeCc, uint8_t tempC = 30) {
  return _voca_abi_dispense(volumeCc, tempC);
}
inline bool voca_stop() { return _voca_abi_stop(); }
inline void voca_loop() { _voca_abi_loop(); }
inline void voca_on_telemetry(VocaTelemetryCb cb) { _voca_abi_on_telemetry(cb); }
inline void voca_on_finished(VocaFinishedCb cb) { _voca_abi_on_finished(cb); }
inline bool voca_wakeup() { return _voca_abi_wakeup(); }
inline bool voca_is_dispensing() { return _voca_abi_is_dispensing(); }
inline uint16_t voca_get_flow() { return _voca_abi_get_flow(); }
inline uint8_t voca_get_temp() { return _voca_abi_get_temp(); }
inline uint8_t voca_get_ambient() { return _voca_abi_get_ambient(); }
inline bool voca_is_ack() { return _voca_abi_is_ack(); }
inline bool voca_is_timeout_no_response() { return _voca_abi_is_timeout_no_response(); }
inline bool voca_pair_cstr(const char *seq) { return _voca_abi_pair_cstr(seq); }
inline bool voca_pair(const String &seq) { return _voca_abi_pair_cstr(seq.c_str()); }
inline bool voca_reset_filter(uint16_t capacityGal = 800) { return _voca_abi_reset_filter(capacityGal); }
inline bool voca_start_calibration() { return _voca_abi_start_calibration(); }
inline bool voca_query_pressure() { return _voca_abi_query_pressure(); }
inline bool voca_start_hot_water_test() { return _voca_abi_start_hot_water_test(); }
inline bool voca_set_calib_factor(uint8_t factorOrCc) { return _voca_abi_set_calib_factor(factorOrCc); }
inline float voca_get_dyn_pressure() { return _voca_abi_get_dyn_pressure(); }
inline float voca_get_stat_pressure() { return _voca_abi_get_stat_pressure(); }
inline uint8_t voca_get_error_code() { return _voca_abi_get_error_code(); }
inline bool voca_is_ready() { return _voca_abi_is_ready(); }
inline bool voca_is_oem_dispensing() { return _voca_abi_is_oem_dispensing(); }
inline uint16_t voca_get_oem_flow() { return _voca_abi_get_oem_flow(); }
inline uint8_t voca_get_filter_status() { return _voca_abi_get_filter_status(); }
inline uint8_t voca_get_filter_bars() { return _voca_abi_get_filter_bars(); }
inline uint8_t voca_get_calib_factor() { return _voca_abi_get_calib_factor(); }
inline void voca_clear_error() { _voca_abi_clear_error(); }
inline bool voca_get_diagnostics(uint8_t &statusReg, uint8_t &configReg, uint8_t &fifoReg, uint8_t &setupAw) {
  return _voca_abi_get_diagnostics(&statusReg, &configReg, &fifoReg, &setupAw);
}
inline bool voca_send_test_burst(uint8_t repeats, uint8_t testType) {
  return _voca_abi_send_test_burst(repeats, testType);
}
inline bool voca_is_pairing_ack() { return _voca_abi_is_pairing_ack(); }
inline bool voca_is_filter_reset_ack() { return _voca_abi_is_filter_reset_ack(); }
inline bool voca_is_calib_ack() { return _voca_abi_is_calib_ack(); }
inline bool voca_is_temp_comp_ack() { return _voca_abi_is_temp_comp_ack(); }
inline const char *voca_get_last_stop_reason_str() { return _voca_abi_get_last_stop_reason_str(); }
#endif

#endif // VOCA_RF_SDK_H
