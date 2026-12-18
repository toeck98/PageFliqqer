# Changelog

## 1.0.0 (2026-12-18)


### Features

* App-Gerüst, PWA-Shell und Einrichtung mit Key-Prüfung (T-101, T-102, T-106) ([1fe3f05](https://github.com/toeck98/PageFliqqer/commit/1fe3f05be133da997582af101c32be3e133f8aa9))
* Bibliothek, Serien, Startseite, Suche, Leselisten und Offline-Spiegel (T-107 bis T-110, T-114) ([c977564](https://github.com/toeck98/PageFliqqer/commit/c97756435e6adc6b6a61604d8c2e76bca20bacea))
* **deploy:** Caddy-Konfiguration und Container-Variante (T-103) ([588ef67](https://github.com/toeck98/PageFliqqer/commit/588ef67b177e1b003df92a8935d203e1971dbd50))
* **epub:** Phase P5 EPUB reader, sanitization, offline download & E2E ([#5](https://github.com/toeck98/PageFliqqer/issues/5)) ([5861e13](https://github.com/toeck98/PageFliqqer/commit/5861e1357bc002a17a79f34960bf8beb128b47cc))
* Kavita-Client, Dexie-Schema und Quellen-Schnittstelle (T-104, T-105, T-113) ([723b390](https://github.com/toeck98/PageFliqqer/commit/723b3901d790a52f446486253414006788f47f13))
* Mock-Kavita-Server und Prüfskript für die API-Verträge (T-010, T-008) ([91e301e](https://github.com/toeck98/PageFliqqer/commit/91e301e08bf0bca8da0d65e79e439873af555663))
* **offline:** add download center, sync sheet, backup reminder, storage & flight check UI (T-303, T-307, T-308, T-310, T-313, T-314) ([41744f0](https://github.com/toeck98/PageFliqqer/commit/41744f098c1b56acd7c8ce992588a3a2c024a8a2))
* **offline:** Offline-Lesen, Outbox-Sync, Integrität, Leselisten-Download, Vorausladen und Backup (T-305, T-306, T-309, T-312 bis T-314) ([25b3afa](https://github.com/toeck98/PageFliqqer/commit/25b3afa00d99076e5d913b2e8f8bf56a36d41b5f))
* **offline:** Storage-Worker, Download-Engine, Wake Lock und Größenabschätzung (T-301, T-302, T-304) ([f70acb2](https://github.com/toeck98/PageFliqqer/commit/f70acb282e75c6b20122964c69594c9ad794a83f))
* **pdf:** implement P4 PDF reader, download handler, format badges, and E2E tests (T-401, T-402) ([#4](https://github.com/toeck98/PageFliqqer/issues/4)) ([afb8f51](https://github.com/toeck98/PageFliqqer/commit/afb8f51b82647797b31226060523a4f072112d47))
* Phase P7 Sprechblasen-Übersetzung (v0.7.0) ([aeb7953](https://github.com/toeck98/PageFliqqer/commit/aeb7953f1d12a7fa874d9b1a2b5202e79d113604))
* Phase P8 Haertung und Version 1.0 (v1.0.0) ([7742b7a](https://github.com/toeck98/PageFliqqer/commit/7742b7a8fb3f9e002dacc623a2aa0592a686bbdd))
* Phase P9 OPDS-Quellen (v1.1.0) ([c63241d](https://github.com/toeck98/PageFliqqer/commit/c63241d567bba1bb0680fbfef3ef2a7a78a37605))
* **qol:** Phase P6 Komfortfunktionen (v0.6.0) ([#6](https://github.com/toeck98/PageFliqqer/issues/6)) ([5f7c361](https://github.com/toeck98/PageFliqqer/commit/5f7c361fcc42b5a340cf4e8520dab0538c671d27))
* **reader:** Bild-Reader mit Viewern, Menü, Fortschritt und Routen (T-204 bis T-207, T-209) ([86885aa](https://github.com/toeck98/PageFliqqer/commit/86885aabdf4980bbd1756f6f06eab61d33f59433))
* **reader:** Reader-Kernlogik und Quellen-Erweiterung (T-201, T-202, T-203, T-209) ([304afcb](https://github.com/toeck98/PageFliqqer/commit/304afcb8e9b1d294f4f9a5bc95cc1dfda62cb81d))
* Staging-Bereitstellung mit Caddy und Compose (T-009) ([beeec82](https://github.com/toeck98/PageFliqqer/commit/beeec8288227abc6c79684f839aff81120370eee))
* SvelteKit-3-Gerüst mit Service Worker und Spike-Seiten (T-003, T-006, T-007) ([6ffd844](https://github.com/toeck98/PageFliqqer/commit/6ffd844bf3a2b5413fa3f71bed3f906512b44f9e))
* v0.3.0 – App-Shell (P1), Bild-Reader (P2) & Offline-Kern (P3) ([5c277cd](https://github.com/toeck98/PageFliqqer/commit/5c277cd66db519579b95963b1dea32c84d6a8045))


### Bug Fixes

* **ci,e2e:** resolve axe label mismatch, search DTO id, and orientation-dependent E2E steps ([639ef77](https://github.com/toeck98/PageFliqqer/commit/639ef77a7f86c96b278cf2470f4c3016e2be447f))
* **ci:** CHANGELOG.md in .prettierignore aufnehmen ([#19](https://github.com/toeck98/PageFliqqer/issues/19)) ([90dc763](https://github.com/toeck98/PageFliqqer/commit/90dc763b9905bb431bd64dd8dc1f14f8bfba3e3f))
* **ci:** release-Workflow für privates Repo und main-Branch absichern ([#17](https://github.com/toeck98/PageFliqqer/issues/17)) ([99b5b89](https://github.com/toeck98/PageFliqqer/commit/99b5b89bf9c1b534722f02d21eb91c844bc8a8e5))
* **deploy:** Typfehler im Caddyfile-Test beheben (T-103) ([284d098](https://github.com/toeck98/PageFliqqer/commit/284d0989def3595b9f12158fc407c8e605e3b47a))
* **mock-kavita:** doublePairs als Objekt, book-page als HTML-Text (T-008) ([8535e95](https://github.com/toeck98/PageFliqqer/commit/8535e95ab482607ce8bca418b46992e9cdea2f7d))
* **storage:** harden worker boundary and OPFS/IDB backends for WebKit ([743ab4a](https://github.com/toeck98/PageFliqqer/commit/743ab4af3f60828f9b644b21114c990f2ae9a8ca))
