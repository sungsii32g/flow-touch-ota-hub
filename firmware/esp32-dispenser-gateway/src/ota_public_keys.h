/**
 * @file ota_public_keys.h
 * @brief SHIBURG WORKS - Embedded Studio OTA ECDSA P-256 Public Keys (Read-Only)
 *
 * Only PUBLIC keys live here; PRIVATE keys remain strictly offline in Studio Key Vault.
 * Supports primary key (k1) and offline disaster-recovery standby key (k2).
 */
#ifndef VOCA_OTA_PUBLIC_KEYS_H
#define VOCA_OTA_PUBLIC_KEYS_H

#define SHIBURG_OTA_SIG_ALG "ES256"
#define SHIBURG_OTA_PAYLOAD_PREFIX "SHIBURG-OTA-V1"
#define SHIBURG_OTA_ACTIVE_KEY_ID "k1"

static const char SHIBURG_OTA_PUBKEY_K1_ID[] = "k1";
static const char SHIBURG_OTA_PUBKEY_K1_PEM[] = R"PEM(-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEo6h9NLzZ1kFnKAF9HDahKaT4oQFk
CUpWUmyvLKFIeNff/f27931vI5h8n9gTjBb4gDXbYhBaaXCQs4gZcllaKg==
-----END PUBLIC KEY-----
)PEM";

static const char SHIBURG_OTA_PUBKEY_K2_ID[] = "k2";
static const char SHIBURG_OTA_PUBKEY_K2_PEM[] = R"PEM(-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEC12fLI0RLatbtiLIsMWJxogBrMvh
5Q+U9ijCtNlS/x/8rf49Hl6SaVSk5YKArbcZqEb5KdU/2UAZe3UJWFcfIg==
-----END PUBLIC KEY-----
)PEM";

#endif // VOCA_OTA_PUBLIC_KEYS_H
