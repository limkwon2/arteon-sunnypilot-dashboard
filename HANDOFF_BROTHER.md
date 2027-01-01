# Arteon × SunnyPilot × Comma4 통합 개발 & UI 개편 완전 인수인계서

> **작성일**: 2027-01-02 KST  
> **대상**: 동생 (프런트엔드 UI 처음부터 끝까지 재구축 및 `carrot_ha` 차계부 연동)  
> **범위**: 2026-12-19 초기 구축(Git 커밋 이전 포함) ~ 2027-01-02 새벽 Codex(GPT) 최신 작업까지 **Antigravity + Codex 전체 작업 내역**

---

## 1. Git 저장소 및 접속/배포 환경

| 항목 | URL / 경로 | 비고 |
| --- | --- | --- |
| **대시보드 Git (Public)** | `https://github.com/limkwon2/arteon-sunnypilot-dashboard` (`master`) | 총 84+ 커밋, 프런트엔드(`ha_dev`, `ha_prod`)·HA 백엔드(`ha_component`)·수신기·일지(`DEV_LOG.md`, `CODEX_HANDOFF.md`) 포함 |
| **콤마4 펌웨어 Git (Public)** | `https://github.com/limkwon2/sunnypilot` (브랜치 `james-speedcam`) | 한국 과속단속 v3/v1(`kr_speedcam.py`), `mici` HUD `MAX` 목표속도 유지(`hud_renderer.py`) |
| **HA 운영 대시보드 (Prod)** | `https://homeassistant202604.duckdns.org/arteon-live/0` | `/config/www/sunnypilot_arteon/preview/` (`env=prod`, 사이드바 `Arteon` 노출) |
| **HA 개발 대시보드 (Dev)** | `https://homeassistant202604.duckdns.org/arteon-dev/0` | `/config/www/arteon_card/preview/` (`env=dev`, 사이드바 숨김, 차량 5연타 전환) |
| **HA 커스텀 컴포넌트** | `/config/custom_components/sunnypilot_arteon/` | `__init__.py`, `assist_stats.py`, `refuel_auto.py`, `services.yaml` |
| **HA 텔레메트리 수신기** | `/share/CarrotJournalBackup/sunnypilot_arteon/sunnypilot_receiver.py` | 포트 `8100` 독립 데몬 (HA Core 재시작 없이 단독 재기동 가능) |
| **차계부 SQLite DB** | `/config/carrot_ha/vehicle_journal/journal-d5ec9e6c-15ca-4521-a153-97504a955997.sqlite3` | `carrot_ha` 차계부 DB (아테온 백엔드에서 읽기 전용 조회 + 자동 주유 기입) |

---

## 2. 전체 시스템 아키텍처 (UI를 새로 짜도 유지할 백엔드 경계)

UI를 처음부터 끝까지 새로 만들어도 **콤마4 ↔ HA 8100 수신기 ↔ HA 커스텀 컴포넌트(`__init__.py`)** 파이프라인은 이미 실차 검증까지 끝나 안정적으로 동작합니다. 새 프런트엔드는 아래 API 계약만 그대로 호출하면 됩니다.

```text
[2019 VW 아테온 2.0 TDI DSG7 + comma 4 (james-speedcam)]
   ├─ 실시간 텔레메트리 / 주행 세그먼트 (qcam, fcamera_hd.mp4, pt.json.gz, hud.json.gz)
   │     └─▶ [HA 8100 수신기: sunnypilot_receiver.py]
   │             ├─ SQLite (sunnypilot_arteon.sqlite3, 주행 기록 영구 보관)
   │             ├─ live/state.json (15초 주기 갱신)
   │             └─ live/trips.json (최근 50건 캐시, 2.5초 디바운스)
   └─ 단속 설정(3초) · 커스텀 카메라(15초) 폴링 ◀── [HA 컴포넌트: sunnypilot_arteon/__init__.py]
                                                       ├─ sp_arteon_sess 쿠키 / Bearer 토큰 인증
                                                       ├─ carrot_ha 차계부 DB 조회 (consumables)
                                                       └─ 자동 주유 감지 (refuel_auto.py)
```

---

## 3. 프런트엔드가 호출하는 HA 백엔드 API 명세

Lovelace 카드(`sunnypilot-arteon-card.js` / `arteon-dashboard-card.js`)가 먼저 `POST /api/sunnypilot_arteon/session`으로 `sp_arteon_sess` 쿠키를 발급받은 뒤 iframe 내부 UI가 아래 API를 호출합니다.

| 엔드포인트 | 메서드 | 용도 및 응답/비고 |
| --- | --- | --- |
| `/api/sunnypilot_arteon/session` | `POST` | HA 인증 기반 iframe 세션 쿠키(`sp_arteon_sess`) 발급 |
| `/api/sunnypilot_arteon/live/state.json` | `GET` | 실시간 차량 상태(GPS, 속도, 누적주행거리 `odometer_km`, DPF, 온도, 온라인 여부) |
| `/api/sunnypilot_arteon/live/trips.json?day=dates` | `GET` | 주행 날짜 목록 배열 (`["2027-01-01", ...]`) |
| `/api/sunnypilot_arteon/live/trips.json?day=YYYY-MM-DD` | `GET` | 해당 날짜 주행 목록 *(※ 현재 50건 캐시 기반이라 12/25 이전 미표시 → DB 온디맨드 패치 예정)* |
| `/api/sunnypilot_arteon/live/day_insights.json?day=YYYY-MM-DD` | `GET` | 일별/세션별 주행보조·연비·RPM·개입률 통계 (`인사이트` 탭) |
| `/api/sunnypilot_arteon/live/assist_summary.json` | `GET` | 누적 주행보조 요약 (`인사이트` 탭) |
| `/api/sunnypilot_arteon/media/{filename}` | `GET` | 세그먼트 미디어 (`media-index.json`, `qcam`, `fcamera_hd.mp4` Range 지원, `pt.json.gz`, `hud.json.gz`) |
| `/api/sunnypilot_arteon/archive/{bucket}/{filename}` | `GET` | Dev 오프라인 아카이브 에셋 (`index`, `hud`, `media`) |
| `/api/sunnypilot_arteon/consumables` | `GET/POST` | `carrot_ha` 차계부 DB의 `consumable_tags` 10종 + 사용자 기준 주행거리(`consumables_config.json`) |
| `/api/sunnypilot_arteon/speedcam_config?env=prod\|dev` | `GET/POST` | 과속단속 감속 설정 ↔ 콤마4 3초 양방향 동기화 (`rev`/`ack_rev`) |
| `/api/sunnypilot_arteon/custom_cams?env=prod\|dev` | `GET/POST` | AI 미등록 카메라 수용/삭제 ↔ 콤마4 `custom_cams.json` 15초 동기화 |
| `/api/sunnypilot_arteon/sim_log` | `GET/POST` | Dev 시뮬레이션 실행 로그 저장/조회 |
| `/api/sunnypilot_arteon/upload` | `POST` | 콤마4 업로드 프록시 (`127.0.0.1:8100/api/sp/...`) |
| `/api/sunnypilot_arteon/terminal/device` | `GET/WS` | Prod 전용 콤마4 원격 터미널 Reverse-WSS (2차 PIN `457800` + 주차 검증) |

---

## 4. 전체 개발 타임라인 (Git 커밋 이전 포함 · 2026-12-19 ~ 2027-01-02)

### Phase 0. 초기 구축 & 차계부 / 과속단속 엔진 기반 (12/19 ~ 12/23, Git 초기 커밋 이전 포함)
> *이 시기 작업 상당수는 Git 저장소(`2026-12-20 15:50 UTC` 최초 커밋) 생성 전후로 로컬(`E:\comma4\...`)과 HA 서버(`/config/www/...`)에 직접 반영되었기 때문에 Git 초기 커밋 수가 적습니다.*

1. **대시보드 & 텔레메트리 수집 기반 구축**:
   - HA 8100 수신기(`sunnypilot_receiver.py`) 및 SQLite DB 구축, 콤마4 업로더(`sunnypilot_uploader.py`)·수집기(`sunnypilot_collector.py`)·`mqb_adapter.py` 연동.
   - Three.js 기반 아테온 3D 모델(`arteon-lite.glb`, 27MB) 뷰어 구축, `style.css` → `v2.css` → `v3.css` → `v4.css` 스타일 계층 구성.
2. **차계부 & 자동 주유 / 소모품 태깅 연동 (`refuel_auto.py`, `__init__.py`, `consumables.js`)**:
   - **자동 주유 기록 (`refuel_auto.py`)**: S23 Ultra 결제 알림(`sensor.s23_ultra_last_notification`) 파싱 + 차량 GPS→KATEC 변환 + 오피넷 API 인근 주유소/단가 조회 → `결제금액 / 최근접 주유소 단가`로 정확한 주유량을 계산해 `carrot_ha` 차계부에 자동 기입. 수동 주유소 검색 시 서울 고정 뷰포트 제한 제거(전국 검색).
   - **소모품 태깅 연동 (`__init__.py` `SunnyPilotConsumablesView`)**: `carrot_ha` SQLite DB(`expenses`, `records`, `mobility`)에서 `status='active'` & `category IN ('maintenance','tuning')` 내역을 읽어, `extra_json.input.consumable_tags` (1순위 명시적 태그) 또는 `subcategory + memo` 키워드(2순위 폴백)로 10개 소모품(`engine_oil`, `fuel_filter`, `dsg_oil`, `cabin_filter`, `tires`, `wiper`, `brake_pad_front`, `brake_fluid`, `drive_belt`, `adblue`) 교체 시점 및 잔여 수명 계산 → **진단 탭(`#health`)**에 표시.
3. **초기 HUD 렌더링 개선 (12/20 최초 커밋 `8a1d250` ~ `1aab0b6`)**:
   - 콤마4 네이티브 `model_renderer` 스타일을 반영한 Catmull-Rom 스무딩 경로, 에메랄드 주행 리본, 앞차(Lead) 박스, 2019 VW/R-Line 로고, DSG7 라벨, `HA_DEV` 실데이터 전용 가드.

---

### Phase 1. 텔레메트리·DPF·인사이트·리플레이 계기판 고도화 (12/24 ~ 12/26)
- **진단 탭 DPF 실시간 이력 (`109c9eb`)**: 누적 포집량, 재생 이후 주행거리, 재생 이력 그래프.
- **리플레이 스튜디오 확장 (`02d33a3`, `e0f0190`)**:
  - 5Hz `pt.json` 확장 컬럼(RPM, 기어, 부스트, 냉각수/오일/DSG 온도, 횡·종 G, 엔진 부하/토크, 흡기 온도) 매핑.
  - 상단 아날로그/아크 계기판 + 하단 4개 모터스포츠 텔레메트리 카드 구성, Brake/Accel % 및 Assetto Corsa 스타일 페달 바(`c16671f`).
- **리플레이 HUD & 단일 마스터 클럭 (`d5112d9`, `9767452`, `03e7206`, `hud.js`, `sunnypilot-hud-overlay.js`)**:
  - 계기판 속도 대신 GPS/`vEgo` 우선 표시, OP 가감속 바, 논블로킹 AEB HUD, 앞차 거리/속도 수직 카드, 단속 감속 중 카메라 표지판 원형 배지.
  - 1D 속도 곡선 자동정렬(`alignClock`, MAE 0.39~0.77 km/h)로 영상-HUD-지도 핀 오차를 1초 미만으로 동기화.
- **인사이트 탭 (`55f0b85` ~ `e1e5cad`, `assist-stats.js`)**:
  - 일별 전체 & 세션별 전환 뷰, 조향/가속 개입 횟수(`steer_overrides`, `gas_overrides`) 및 주행보조 개입률(%) 파이 차트, 연비·RPM 카드.
- **HA 백엔드 컴포넌트 정식 커밋 (`67a9020`)**: `__init__.py`, `assist_stats.py`, `refuel_auto.py`, Lovelace 카드 래퍼 통합.

---

### Phase 2. 5탭 UI 개편 · 3D 아테온 · 전국 단속지도 & 3-Way 시뮬 (12/25 ~ 12/30)
- **5탭 내비게이션 & ID.4 스타일 팝오버**:
  - 하단바 6탭 넘침 해결 → `차량(0)`, `여정(1)`, `리플레이(2)`, `인사이트(3)`, `진단(4)` 5탭 확정.
  - 단속설정은 상단 우측 `⚙` 원형 버튼 팝오버(`speedcam.js`), Dev 전용 `시뮬` 버튼(`#simBtn`) 및 `DEV` 배지 분리.
  - HA 사이드바는 운영(`Arteon`)만 노출, 차량 탭 3D 모델 **2초 내 5연타**로 운영 ↔ 개발 전환.
- **차량 탭 & 3D 아테온 (`vehicle.js`, `app.js`)**:
  - 창문(앞·측면4·후면·썬루프, 라이트 제외) **20% VLT 썬팅** 적용 (`v=tint20`).
  - 날씨/낮밤 수동 토글 잠금 → 실시간 Open-Meteo API만 추종.
  - `주차 위치 / 현위치` 카드 (주행 중 3초 `panTo` + 궤적 + 카카오 역지오코딩, 클릭 시 `여정` 탭 `#park` 직행) 및 `최근 주행` 미니맵.
  - *(실험 후 보류)* 로컬 테슬라 FSD 3D 주행 UI(`arteon-driving-ui-concepts`, `arteon-fsd-replay-proto`)는 검토 후 대시보드 미적용 확정(아테온 MQB는 옆차선 레이더 트랙이 없고 비전 `leadOne`/`leadTwo` + BSM 불리언만 존재).
- **모바일 & HA Companion App 호환 (`arteon-dashboard-card.js`, `sunnypilot-arteon-card.js`)**:
  - 터치 기기 지도 **두 손가락 이동 강제**(`makeMap`), Edge-to-Edge 노치 대응 `visualViewport.height` 동적 iframe 높이 계산 + 하단 `nav` 여백 보정.
- **여정 탭 마지막 주차 확인 (`b35fd9f`, `19cc6a9`, `park-zoom.js`)**:
  - 마지막 주차 프레임 스냅샷 + 마지막 1분 영상 표시, 핀치/휠 확대·드래그 패닝 플레이어 추가.
- **한국 과속단속 v3 (OSM 사전 맵매칭) & Dev 3-Way 시뮬 (`sim.js`, `kr_speedcam.py`)**:
  - 34,523건 전국 실DB(`patch_db.py`로 m↔km 단위 오류/시종점 역전/누락 패치 → 구간단속 +264쌍 추가, 총 490쌍/608개 OSM 도로 추종 노란선 `kr_section_paths.json`).
  - v1(부채꼴) / v2(휴리스틱) / v3(OSM 사전매칭) 3-Way 비교 시뮬 + 전국 단속지도 팝업(전체/구간단속/OSM 일방통행/어린이보호 필터).
  - 콤마4 `kr_speedcam.py` v3+v1 폴백 적용, Airbus/Boeing/Bombardier 경보음, `-` 버튼 감속 확인, `mici` HUD `MAX` 목표속도 상시 표시(`2b86897`).
- **AI 미등록 카메라 판독 & 콤마4 HD 업로더 (`unmapped_cam.js`, `sunnypilot_uploader.py`)**:
  - 수동 북마크 `±30s`, 자동 급감속 `±12s` 구간 `fcamera_hd.mp4` 자동 concat 업로드.
  - Gemini 3.1 Flash Lite 판독 말풍선 + 통과 속도 + 1Hz GPS 핀 동기화 + 전체화면 + 카카오 로드뷰/네이버 지도 원큐 버튼 + 수용/불수용.
- **운영 URL 전환 & Dev/Prod 100% 격리 (`d3e1f33`, `11f8a76`)**:
  - Prod URL `/arteon-dev-offline-test/0` → `/arteon-live/0` 전환.
  - `assist-stats.js` Dev 정적 스냅샷 분리, `unmapped_cam.js`/`consumables.js`/`speedcam.js` 환경 완전 분리.

---

### Phase 3. 모듈 리팩터링 · 백엔드 최적화 · 커스텀 카메라 실차 동기화 (12/31)
- **공통 모듈 분리 (`a6e9095`)**: `app.js`에서 `park-zoom.js`, `replay-trace.js` 분리해 Dev/Prod 파일 공유.
- **8100 수신기 디스크 I/O 최적화 (`4093199`)**: `trips.json` 2.5초 디바운스(`TRIPS_PUB_LOCK`) + `media-index.json` 스레드 Lock(`MEDIA_IDX_LOCK`).
- **UX 소기능 (`4940bee`, `36adb0a`)**: 리플레이 상단 `📌 북마크` 다중 순차 점프 버튼 + 전국 단속지도 도로명/시군구/ID 검색창.
- **커스텀 카메라 HA ↔ 콤마4 실차 DB 자동 동기화 (`40cc320`, `7658564`, `c151c45`, `c06c5d0`)**:
  - HA `__init__.py`에 `/api/sunnypilot_arteon/custom_cams?env=prod|dev` 추가(`import threading` 보완 및 HA Core 재시작 HTTP 200 검증).
  - `unmapped_cam.js` 수용/삭제 시 서버 동기화 → 콤마4 `kr_speedcam.py`가 15초마다 `custom_cams.json`을 받아 `v3`/`v1` 룩업에 실시간 병합 (`sudo reboot` 반영 완료).
- **12/31 주행 누락 원인 수정**: `sunnypilot_uploader.py`의 `trip_meta`→`meta` 오타 수정, `route_segments` 선저장 & HD 예외 격리 패치.

---

### Phase 4. 2027-01-02 새벽 Codex(GPT) 작업 내역 (`DEV_LOG.md` 기준)
> *Antigravity 작업 이후 Codex(GPT)가 수행해 `DEV_LOG.md`와 Git에 반영한 최신 내역입니다.*

1. **텔레메트리 수신기 동시 쓰기 `.tmp` 충돌 수정 (`9f57336`, 운영 8100 반영 완료)**:
   - 웹훅 POST 스레드와 15초 주기 `state.json` 갱신 스레드가 같은 `state.tmp`를 공유해 `FileNotFoundError`가 발생하던 문제를 쓰기마다 고유 임시 파일을 생성·원자적 교체하도록 수정.
2. **Dev 리플레이 스튜디오 대규모 개편 (`ha_dev` 전용, 운영 Prod 미반영)**:
   - **`48b3395` (`20270102-nerd1`)**: 기본 모드(영상·지도·핵심 지표) vs 너드 모드(유체 온도·부하·토크·부스트·흡기 온도·DPF, 와이드 2열 배치, 전환 시 영상 시점 유지) 분리.
   - **`c253def` (`20270102-replay2`)**: HUD 재배치(중앙 속도, MAX/단속, 앞차, 깜빡이·BSD, OP/브레이크/가속 바).
   - **`de873c5` (`20270102-carrot2`)**: `helico717/carrot-ha` `be0d8df`의 ID.4 원본 리플레이 엔진(`carrot-replay.js`, MIT 라이선스) 이식 + `arteon-carrot-replay.js` 어댑터 연결 + 아날로그 파워트레인 115개 세그먼트 매칭 및 실측 브레이크 압력 60 bar 스케일 정규화.
   - **`28ba091` (`20270102-posture1`)**: 레이어 방식 아테온 전륜구동 컷어웨이/측면 선화(엔진→DSG→전륜 흐름, 제동 압력별 바퀴 붉은색 채색) + 차체 자세 패널(도로 경사, 추정 중량, 회전율, 횡·종 가속도 m/s² 스파크라인).

---

## 5. 전체 Git 커밋 히스토리 요약

### A. 대시보드 (`limkwon2/arteon-sunnypilot-dashboard` · `master`, 총 83+ 커밋)
- `28ba091` (2027-01-01) Simplify Arteon Dev replay vehicle and posture graphics *(Codex)*
- `de873c5` (2027-01-01) Reuse ID.4 Dev replay player and display measured brake pressure *(Codex)*
- `c253def` (2027-01-01) Add Arteon Dev replay HUD and front-wheel-drive visualization *(Codex)*
- `48b3395` (2027-01-01) Split Arteon Dev replay into basic and nerd modes *(Codex)*
- `9f57336` (2027-01-01) Prevent concurrent telemetry JSON writes from sharing a temp file *(Codex)*
- `c6ad7a0` (2026-12-31) docs(DEV_LOG): add 2026-12-31 TODO items 3 and 4
- `c151c45` / `7658564` / `40cc320` (2026-12-31) Custom speedcam HA API + Dev/Prod UI sync + `threading` fix
- `36adb0a` / `4940bee` (2026-12-31) Multi-bookmark jump & nationwide speedcam map search
- `4093199` / `a6e9095` / `11f8a76` (2026-12-31) `sunnypilot_receiver.py` optimization, `park-zoom.js`/`replay-trace.js` refactor, Dev isolation
- `19cc6a9` / `d3e1f33` / `6657bc4` / `9185b32` (2026-12-30~31) Park zoom player, `/arteon-live` URL switch, Dev/Prod UI sync
- `67a9020` ~ `e0f0190` (2026-12-26) HA `custom_component` backend, 4-card telemetry cockpit
- `109c9eb` ~ `b35fd9f` (2026-12-24~25) DPF history, PT/HUD mapping, AEB HUD, Insights intervention %, park camera replay
- `8a1d250` ~ `1aab0b6` (2026-12-20) Initial `gemini-local-v1`, Catmull-Rom HUD smoothing, 2019 VW/R-Line logos, `HA_DEV` no-mock guards

### B. 콤마4 (`limkwon2/sunnypilot` · `james-speedcam`)
- `c06c5d0` (2026-12-31) `kr_speedcam`: HA `custom_cams.json` 15초 동기화 & 실시간 병합
- `2b86897` (2026-12-30) `mici` HUD: 고정식/구간단속 감속 중 `MAX` 목표속도 박스 유지
- `25f5f5d` / `ca74b6d` (2026-12-29) `kr_speedcam` v3 OSM 사전 맵매칭 엔진 + 1Hz 안전 종점 통과 판정
- `f6858a5` ~ `8f9b68c` (2026-12-26~27) `KrSpeedCamLookup` 연동, Airbus 과속음, `-` 감속 확인, 양방향 설정 동기화

---

## 6. UI 개편 시 꼭 지킬 규칙 & 남은 백엔드 TODO

1. **Dev/Prod 완전 격리**: 새 UI 작업은 반드시 `ha_dev`(`env=dev`) 또는 로컬 개발 환경에서 검증한 뒤 `ha_prod`(`env=prod`)에 반영하세요. (`sim.js`, `#devBadge`, `#simBtn` 등 Dev 전용 요소 혼입 금지)
2. **캐시 버스팅**: HA 모바일 앱 캐시가 강하므로 수정 시 `?v=YYYYMMDD-n` 쿼리를 반드시 갱신하세요.
3. **HA Core 재시작 금지**: 정적 UI 파일(`/config/www/...`) 수정에는 HA Core 재시작이 필요 없습니다(`__init__.py` 수정 시에만 필요).
4. **미완료 / 다음 백엔드 TODO (`DEV_LOG.md` 기준)**:
   - **과거 날짜 리플레이 조회 (`12/25` 이전)**: DB에는 12/19부터 94건이 모두 있으나, `trips.json`이 최근 50건만 캐시하고 `__init__.py`가 파일만 필터링해 `12/19~12/25`가 목록에 안 보임 → `__init__.py`가 `?day=dates` 및 `?day=YYYY-MM-DD`를 SQLite 읽기 전용으로 조회하도록 개선 예정.
   - **분기별 공공데이터 자동 갱신 + HA 알림 + 기준일 배지**.
   - **리플레이 지도 경로 위 `📌 북마크` 핀 표시 + 신규 주행 AI 자동 스캔 배치**.
