# Arteon × SunnyPilot × Comma4 UI 개편 인수인계서

> **작성일**: 2027-01-02 KST  
> **목적**: 아테온(Arteon) 대시보드 프런트엔드 UI를 처음부터 끝까지 새로 개편할 수 있도록, 지금까지 구현된 전체 기능·백엔드 API 계약·Git 커밋 히스토리(Antigravity + Codex/GPT 작업 포함)를 정리한 인수인계 문서입니다.

---

## 1. Git 저장소 및 서버 주소

| 항목 | 경로 / URL | 비고 |
| --- | --- | --- |
| **대시보드 Git (Public)** | `https://github.com/limkwon2/arteon-sunnypilot-dashboard` (`master`) | HA 프런트엔드·백엔드·수신기·개발 일지(`DEV_LOG.md`) 포함 |
| **콤마4 펌웨어 Git (Public)** | `https://github.com/limkwon2/sunnypilot` (브랜치 `james-speedcam`) | 한국 과속카메라 룩업(`kr_speedcam.py`), HUD `MAX` 표시 |
| **HA 운영 대시보드 (Prod)** | `https://homeassistant202604.duckdns.org/arteon-live/0` | `/config/www/sunnypilot_arteon/preview/` (`env=prod`) |
| **HA 개발 대시보드 (Dev)** | `https://homeassistant202604.duckdns.org/arteon-dev/0` | `/config/www/arteon_card/preview/` (`env=dev`) |
| **HA 커스텀 컴포넌트** | `/config/custom_components/sunnypilot_arteon/` | `__init__.py`, `assist_stats.py`, `refuel_auto.py` |
| **HA 텔레메트리 수신기** | `/share/CarrotJournalBackup/sunnypilot_arteon/sunnypilot_receiver.py` | 포트 `8100` 독립 데몬 (HA Core 재시작 없이 단독 재기동 가능) |

---

## 2. 전체 아키텍처 (UI 개편 시 유지해야 할 경계)

UI를 처음부터 새로 설계하더라도 **콤마4 ↔ HA 백엔드(`8100` 및 `custom_components`)** 데이터 파이프라인은 이미 안정화되어 있으므로, 프런트엔드(`preview/` 또는 새 번들)는 아래 백엔드 API를 그대로 호출해 연결하면 됩니다.

```text
[콤마4 (james-speedcam)]
   ├─ 실시간 텔레메트리 / 주행 세그먼트(qcam/fcam_hd/pt/hud) ──▶ [HA 8100 수신기: sunnypilot_receiver.py]
   │                                                                   ├─ SQLite (sunnypilot_arteon.sqlite3)
   │                                                                   ├─ live/state.json (15초 갱신)
   │                                                                   └─ live/trips.json (최근 50건 캐시)
   └─ 단속 설정/커스텀 카메라 3~15초 폴링 ◀──────────────────────── [HA 컴포넌트: sunnypilot_arteon/__init__.py]
                                                                       ├─ 인증 쿠키(sp_arteon_sess) / Bearer 토큰
                                                                       └─ 차계부 DB(carrot_ha sqlite3) 읽기 전용 조회
```

---

## 3. 프런트엔드가 사용하는 HA 백엔드 API 명세

모든 `/api/sunnypilot_arteon/*` API는 `POST /api/sunnypilot_arteon/session` 으로 발급된 `sp_arteon_sess` 쿠키 인증을 사용합니다.

| 엔드포인트 | 메서드 | 용도 / UI 탭 |
| --- | --- | --- |
| `/api/sunnypilot_arteon/session` | `POST` | HA 대시보드 세션 쿠키 발급 |
| `/api/sunnypilot_arteon/live/state.json` | `GET` | 차량 실시간 상태(위치, 속도, 누적주행거리, DPF, 온도, 온라인 여부) |
| `/api/sunnypilot_arteon/live/trips.json?day=dates` | `GET` | 주행 기록이 있는 날짜 목록 (`["2027-01-01", ...]`) |
| `/api/sunnypilot_arteon/live/trips.json?day=YYYY-MM-DD` | `GET` | 특정 날짜의 주행 세션 목록 *(※ 현재 50건 파일 캐시 기반이라 DB 온디맨드 조회 패치 필요)* |
| `/api/sunnypilot_arteon/live/day_insights.json?day=YYYY-MM-DD` | `GET` | 일별/세션별 주행보조·연비·RPM·개입률 통계 (`인사이트` 탭) |
| `/api/sunnypilot_arteon/live/assist_summary.json` | `GET` | 누적 주행보조 요약 (`인사이트` 탭) |
| `/api/sunnypilot_arteon/media/{filename}` | `GET` | 세그먼트 미디어 (`media-index.json`, `qcam`, `fcamera_hd.mp4`, `pt.json.gz`, `hud.json.gz`) |
| `/api/sunnypilot_arteon/archive/{bucket}/{filename}` | `GET` | 개발/오프라인 아카이브 에셋 (`ha_dev` 전용) |
| `/api/sunnypilot_arteon/consumables` | `GET/POST` | `carrot_ha` 차계부 DB의 `consumable_tags` 기반 소모품 교체 주기 조회/설정 (`진단` 탭) |
| `/api/sunnypilot_arteon/speedcam_config?env=prod\|dev` | `GET/POST` | 과속단속 감속 설정 ↔ 콤마4 실시간 양방향 동기화 (`시뮬` 탭) |
| `/api/sunnypilot_arteon/custom_cams?env=prod\|dev` | `GET/POST` | AI 미등록 카메라 수용/삭제 ↔ 콤마4 `custom_cams.json` 15초 동기화 (`단속지도`) |
| `/api/sunnypilot_arteon/terminal/device` | `GET/WS` | 2차 PIN(`457800`) 인증 콤마4 원격 터미널 (`진단` 탭) |

---

## 4. 지금까지 개발된 기능 전체 내역 (탭별)

### ① 차량 탭 (3D Garage)
- **3D 아테온 모델(`arteon-lite.glb`)**: 앞·측면 4개·썬루프 20% 썬팅 반영, 주행 상태 및 실시간 날씨·낮/밤 연동(수동 토글 제거).
- **빠른 이동**: `주차 위치` 클릭 → `여정` 탭 최종 주차 위치로 바로 이동 / `최근 주행` 미니 지도 클릭 → `여정` 탭 이동.

### ② 여정 탭 (Journey)
- **일별 세션 목록 + 지도 경로**: 카카오내비/실제 경로 폴리라인(9번째 이상 세션 색상 순환 보완).
- **최종 주차 확인**: 마지막 주차 프레임 스냅샷 + 마지막 1분 영상 카드, **핀치/휠 확대·드래그 패닝 전용 플레이어(`park-zoom.js`)**.
- **AI 미등록 단속카메라 판독(`unmapped_cam.js`)**: 주행 북마크(±30초 `fcamera_hd.mp4`) + Gemini Vision 판독 말풍선, 통과 속도 표시, 네이버 로드뷰 원클릭 연동, 전체화면 재생, **수용/불수용** 시 HA `custom_cams` API 저장 → 콤마4 자동 반영.

### ③ 리플레이 스튜디오 (Replay Studio)
- **영상 + 5Hz 파워트레인(`pt.json.gz`) + 20Hz HUD(`hud.json.gz`) 동기화**:
  - 영상 위 HUD: 중앙 속도, `MAX`/단속 제한, 앞차 거리·속도, 깜빡이/BSD/AEB 경고, OP 가감속·브레이크/가속 막대.
  - 속도/단속 그래프(`replay-trace.js`), 상단 `📌 북마크` 다중 순차 점프 버튼.
- **2027-01-02 새벽 Codex(GPT) Dev 리플레이 대규모 개편 (`ha_dev` 전용 적용 중)**:
  - **기본 / 너드(Nerd) 모드 분리**: `20270102-nerd1` — 너드 모드에서 유체 온도·엔진 부하·토크·부스트·흡기 온도·DPF 추가, 와이드 화면 2열 배치, 전환 시 영상 재생 시점 유지.
  - **ID.4 원본 리플레이 엔진(`carrot-replay.js`, MIT) 이식**: `20270102-carrot2` (`arteon-carrot-replay.js` 어댑터) + 60 bar 기준 실측 제동 압력 정규화.
  - **아테온 전륜 구동 그림 & 차체 자세 패널**: `20270102-posture1` — 레이어 방식 아테온 컷어웨이/측면 선화(엔진→DSG→전륜 흐름, 제동 강도별 바퀴 붉은색 채색), 도로 경사·추정 중량·회전율·횡/종 가속도(m/s²) 스파크라인.

### ④ 인사이트 탭 (Insights)
- 일별/세션별 주행보조 개입률(조향·가속 개입 횟수 및 파이 차트), 연비·RPM, DPF 재생 이후 주행거리/평균 그래프.

### ⑤ 진단 탭 (Diagnostics)
- 실시간 DPF 포집량/재생 이력, 콤마4 원격 터미널(2차 PIN 인증).
- **차계부 소모품 주기 카드(`consumables.js`)**: `carrot_ha` SQLite DB(`expenses`, `records`, `mobility`)의 `extra_json.consumable_tags` 10종(`engine_oil`, `fuel_filter`, `dsg_oil`, `cabin_filter`, `tires`, `wiper`, `brake_pad_front`, `brake_fluid`, `drive_belt`, `adblue`) + 키워드 폴백 매칭.
- **자동 주유 기록(`refuel_auto.py`)**: S23 Ultra 결제 알림 + KATEC/오피넷 유가 조회로 `carrot_ha` 차계부 자동 기입.

### ⑥ 시뮬 탭 & 단속지도
- **전국 34,523건 실DB 기반 단속 시뮬**: v1 vs v3(OSM 사전 매칭) 비교 시뮬, 구간단속 시점-종점 노란색 도로 경로 연결.
- **전국 과속 단속카메라 팝업 지도(`unmapped_cam.js`)**: 전체/구간단속/OSM 일방통행/어린이보호 필터 + **도로명·시군구·ID 검색창**.
- **단속 설정 양방향 동기화**: HA 대시보드 설정 변경 → 3초 이내 콤마4 반영(`rev`/`ack_rev` 핸드셰이크).

### ⑦ 백엔드 안정화 및 최적화
- `trips.json` 2.5초 디바운스 + `media-index.json` Lock (`4093199`).
- `atomic_write_json` 스레드 간 `.tmp` 파일명 충돌(`FileNotFoundError`) 수정 (`9f57336`, 2027-01-02 새벽 Codex 수정 및 운영 8100 반영 완료).

---

## 5. 주요 Git 커밋 히스토리

### A. 대시보드 저장소 (`limkwon2/arteon-sunnypilot-dashboard` · `master`)
| 커밋 | 일시(UTC) | 작업자 | 요약 |
| --- | --- | --- | --- |
| `28ba091` | 2027-01-01 16:19 | Codex | Dev 리플레이 아테온 구동 그림(컷어웨이/측면) 및 차체 자세(스파크라인) 개편 (`20270102-posture1`) |
| `de873c5` | 2027-01-01 16:07 | Codex | Dev 리플레이 ID.4 원본(`carrot-replay.js`) 이식 및 실측 브레이크 압력(60 bar) 수정 (`20270102-carrot2`) |
| `c253def` | 2027-01-01 15:53 | Codex | Dev 리플레이 HUD 재배치 및 전륜구동 시각화 (`20270102-replay2`) |
| `48b3395` | 2027-01-01 15:42 | Codex | Dev 리플레이 기본/너드 모드 분리 (`20270102-nerd1`) |
| `9f57336` | 2027-01-01 15:25 | Codex | `sunnypilot_receiver.py` `atomic_write_json` 동시 쓰기 `.tmp` 충돌 수정 (운영 반영) |
| `c6ad7a0` | 2026-12-31 11:15 | Antigravity | `DEV_LOG.md` 12/31 TODO(3번 공공데이터 자동화, 4번 북마크 핀/스캔 배치) 기록 |
| `c151c45` | 2026-12-31 11:13 | Antigravity | HA Core `custom_cams` HTTP 200 및 콤마4 `c06c5d0` 재부팅 확인 기록 |
| `7658564` | 2026-12-31 11:13 | Antigravity | `ha_component/sunnypilot_arteon/__init__.py` `import threading` 누락 보완 |
| `40cc320` | 2026-12-31 10:56 | Antigravity | HA `custom_cams` API 및 Dev/Prod UI 수용/삭제 동기화 |
| `36adb0a` | 2026-12-31 02:35 | Antigravity | 리플레이 다중 북마크 점프 & 단속지도 검색창 운영(Prod) 배포 |
| `4940bee` | 2026-12-31 02:29 | Antigravity | Dev 리플레이 다중 북마크 점프 & 단속지도 검색창 구현 |
| `4093199` | 2026-12-31 02:14 | Antigravity | `sunnypilot_receiver.py` `trips.json` 2.5초 디바운스 & `media-index.json` Lock 최적화 |
| `a6e9095` | 2026-12-31 02:11 | Antigravity | `app.js` 공통 모듈(`park-zoom.js`, `replay-trace.js`) 분리 |
| `11f8a76` | 2026-12-31 01:56 | Antigravity | Dev `assist-stats.js` 12/30 정적 스냅샷 격리 완성 |
| `19cc6a9` | 2026-12-31 00:21 | Antigravity | 최종 주차 사진 & 1분 영상 확대/패닝 플레이어 추가 (Dev/Prod) |
| `d3e1f33` | 2026-12-30 17:01 | Antigravity | 운영 대시보드 URL `/arteon-live` 로 전환 |
| `9185b32` | 2026-12-30 16:39 | Antigravity | UI/3D 주행/DPF/AI 카메라 후보 등 대규모 동기화 |
| `67a9020` | 2026-12-26 08:24 | Antigravity | HA 커스텀 컴포넌트 백엔드·카드 래퍼 최초 커밋 |
| `109c9eb` ~ `e0f0190` | 2026-12-24~26 | Antigravity | PT/HUD 매핑, DPF 실시간 이력, AEB HUD, 인사이트 개입률, 리플레이 4카드 계기판 등 |

### B. 콤마4 저장소 (`limkwon2/sunnypilot` · `james-speedcam`)
| 커밋 | 일시(UTC) | 요약 |
| --- | --- | --- |
| `c06c5d0` | 2026-12-31 10:56 | HA `custom_cams.json` 15초 동기화 & `kr_speedcam` v3/v1 실시간 룩업 병합 |
| `2b86897` | 2026-12-30 14:08 | 고정식/구간단속 감속 중 `mici` HUD `MAX` 목표 속도 박스 상시 표시 |
| `25f5f5d` | 2026-12-29 13:08 | 구간단속 종료 게이트 1Hz 안전 판정 및 `max_m` 보정 |
| `ca74b6d` | 2026-12-29 10:26 | `kr_speedcam` v3 OSM 사전 맵매칭 엔진 이식 (v1 자동 폴백) |
| `f6858a5` ~ `8f9b68c` | 2026-12-26~27 | `KrSpeedCamLookup` 연동, Airbus 과속 경고음, `-` 버튼 감속 확인, 양방향 설정 동기화 |

---

## 6. UI 개편 시 주의사항 & 남아 있는 개선 포인트
1. **Dev / Prod 완전 격리 유지**: UI 개편 작업은 반드시 `ha_dev`(`env=dev`) 또는 별도 로컬/개발 경로에서 검증한 뒤, 안정화되면 `ha_prod`(`env=prod`)에 반영하세요.
2. **캐시 버스팅**: HA Lovelace/모바일 앱 캐시가 매우 강하므로 JS/CSS 수정 시 `index.html` 및 모듈 import의 `?v=YYYYMMDD-n` 쿼리를 반드시 올리세요.
3. **남아 있는 백엔드/TODO 항목**:
   - **과거 날짜 리플레이 조회(`12/25` 이전)**: 현재 `trips.json`이 최근 50건만 담아 `12/19~12/25` 주행이 목록에서 안 보입니다(DB에는 94건 이상 모두 보관됨). `__init__.py`의 `SunnyPilotLiveView`가 `?day=dates` 및 `?day=YYYY-MM-DD`를 SQLite 읽기 전용으로 직접 조회하도록 바꾸는 작업이 예정되어 있습니다.
   - **분기별 공공데이터 자동 갱신 + HA 알림** / **리플레이 지도 위 `📌 북마크` 핀 표시** (`DEV_LOG.md` TODO 참고).
4. **상세 작업 이력**: 각 작업의 세부 테스트 결과와 파일별 변경 내역은 같은 저장소의 [DEV_LOG.md](DEV_LOG.md)에서 시간순으로 확인할 수 있습니다.
