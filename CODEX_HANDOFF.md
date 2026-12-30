# Arteon SunnyPilot HA 대시보드 프런트엔드 인수인계서 (Codex용)

- **작성일**: 2026-12-30
- **인수인계 목적**: 기존 대화에서 완료된 전체 기능(차계부, 한국 과속단속 v3, 리플레이 HUD/동기화, 3D 아테온 UI, 5탭/팝오버 개편, 3-Way 시뮬레이터 등)의 맥락을 온전히 유지한 상태에서 **Codex가 프런트엔드 UI/UX 다듬기 작업을 바로 이어갈 수 있도록** 정보와 최신 라이브 파일을 정리함.
- **최신 의사결정 사항**:
  - **테슬라 FSD 스타일 3D 주행 UI 및 실시간 앞차 연동은 진행하지 않기로 최종 확정함.** (로컬 실험 폴더 `arteon-driving-ui-concepts`, `arteon-fsd-replay-proto`는 참고/폐기 상태이며 대시보드에 반영하지 않음.)
  - 이제 기존 Liquid Glass 기반 아테온 HA 대시보드의 **프런트엔드 완성도 다듬기**에 집중함.

---

## 1. 시스템 전체 개요 및 환경 정보

### 1.1 하드웨어 / 소프트웨어 스택
- **차량**: 2019 폭스바겐 아테온 2.0 TDI DSG7 (Pyrite Silver, VW MQB 플랫폼)
- **ADAS 장치**: comma 4 (`mici`)
  - GitHub 원격 저장소: `limkwon2/sunnypilot` / 브랜치: `james-speedcam` (최신 적용 커밋 `2b86897` — 고정식/구간식 `MAX` 속도 HUD 유지)
  - 장치 내 단속 DB/수집기 경로: `/data/sunnypilot-collector/` (`kr_speedcams_v2.sqlite3` v3 패치본 `PAIR_CAMS=897`, `sunnypilot_uploader.py`, `sunnypilot_collector.py`, `mqb_adapter.py`)
  - 실차 엔진 상태: `ENGINE_MODE=v3` (OSM 사전 맵매칭) + v1 자동 폴백, `PAIRS=490` (패치 후), `UpdateFailedCount=0`
- **Home Assistant 서버**:
  - OS/Core: Home Assistant OS 18.1 / Core 2026.12.2
  - LAN IP: `192.168.0.140` / 외부 URL: `https://homeassistant202604.duckdns.org`
  - 대시보드 URL:
    - **운영 (Prod)**: `https://homeassistant202604.duckdns.org/arteon-dev-offline-test/0` (사이드바 노출, 아이콘 `mdi:car`)
    - **개발 (Dev)**: `https://homeassistant202604.duckdns.org/arteon-dev/0` (사이드바 숨김, 3D 차량 5연타로 진입)
  - 텔레메트리 수신 데몬: HA 내부 `python3 /share/CarrotJournalBackup/sunnypilot_arteon/sunnypilot_receiver.py` (포트 `8100`, SQLite WAL + `/config/sunnypilot_arteon_data/live/state.json`, `trips.json` 발행)
  - HA 커스텀 컴포넌트: `/config/custom_components/sunnypilot_arteon/`

### 1.2 SSH 접속 및 배포 주의사항 (필수)
- **Windows 기본 `ssh` 사용 금지**: 현재 PC 네트워크 환경에서 Windows OpenSSH는 `Corrupted MAC on input` 오류로 끊김.
- **반드시 WSL SSH 사용**:
  ```bash
  cp /mnt/c/Users/james/.ssh/id_ed25519 /tmp/.k && chmod 600 /tmp/.k
  ssh -i /tmp/.k -o StrictHostKeyChecking=no -T hassio@192.168.0.140 '<명령어>'
  ```
- **참고 (외장 드라이브)**: 기존 콤마4 로컬 백업/시뮬 번들(`E:\comma4\kr-speedcam-dev-bundle`, `E:\comma4\sunnypilot-ha-backup`)은 외장 `E:` 드라이브에 있으나, 현재 시점에는 `E:` 드라이브가 연결되어 있지 않음. **프런트엔드 개발에 필요한 최신 라이브 파일 전부는 본 인수인계 폴더(`C:\Users\james\.gemini\antigravity\scratch\arteon-codex-handoff\`)에 동기화 완료됨.**

---

## 2. 절대 준수 운영 규칙 (Guardrails)

1. **Home Assistant Core 무단 재시작 절대 금지**:
   - 프런트엔드 파일(`/config/www/...`의 `.html`, `.js`, `.css`)은 순수 정적 파일이므로 **HA Core 재시작이 전혀 필요 없음**.
   - `/config/custom_components/sunnypilot_arteon/*.py` 수정이 필요한 경우 반드시 사용자에게 사전 승인을 받은 뒤 재시작할 것.
2. **Dev 먼저 검증 → 사용자 컨펌 후 Prod 반영**:
   - 모든 UI/JS 수정은 먼저 **개발서버(`/config/www/arteon_card/preview/`)**에 배포하고 테스트/확인 후, 사용자가 승인하면 **운영서버(`/config/www/sunnypilot_arteon/preview/`)**에 반영.
3. **Dev ↔ Prod 데이터 완전 분리 유지**:
   - 개발서버의 단속설정·시뮬레이션은 `env=dev` 설정을 사용하고, 운영서버는 `env=prod` 설정을 사용함. 서로 덮어쓰지 않도록 `speedcam.js`와 `app.js`의 환경 분기 유지 필수.
4. **캐시버스터(`?v=...`) 반드시 갱신**:
   - HA 모바일 앱(Android/iOS Companion App)과 크롬 캐시가 강하므로, 파일 수정 시 `index.html`의 `app.js?v=...`, `v4.css?v=...` 및 `app.js` 내부 `import`의 `?v=...` 버전을 반드시 올려야 반영됨.
5. **날씨/주야간 버튼 잠금 유지**:
   - 차량 탭의 날씨(`#weather`)와 낮/밤(`#sunlight`) 버튼은 사용자가 수동으로 건드리지 못하도록 잠겨 있으며, 실시간 Open-Meteo API만 따르도록 유지해야 함.

---

## 3. 본 채팅방에서 완료한 전체 개발 내역

### 3.1 차계부 & 주유 자동화 (`ha_backend/sunnypilot_arteon/refuel_auto.py`)
- 주유 금액 누락 원인 분석 및 수정, 주유량을 추정치가 아닌 **`결제 금액 / 최근접 주유소 단가`**로 계산하도록 개선.
- 주유소 자동 위치 기록 개선 및 수동 주유소 검색 시 서울 고정 뷰포트 제한 제거(현재 지도 영역 밖 전국 주유소 검색 가능).

### 3.2 한국 과속단속 v3 (OSM 사전 맵매칭) & 콤마4 실차 적용
- **94건 다대일 `section_pairs` ID 덮어쓰기 버그 수정** + 전방 방위각(`<= 95°`) 필터 + 1Hz 안전 종점 통과 판정(전방 65m, 후방 45m/135°, 선분거리 25m, `max_m = 1.08x`).
- DB: 34,523건 실DB (`kr_speedcams_v2.sqlite3`, `kr_speedcams_sim_p2.json`), 확정 구간단속 페어 226개 / 다중종점 133개 / 불일치 0건.
- 콤마4 `kr_speedcam.py`에 **v3 + v1 자동 폴백** 포팅 (JS v3 vs Python v3 83,803스텝 0건 불일치 검증), `limkwon2/sunnypilot` `james-speedcam` 푸시 및 콤마4 실차 적용 완료.
- 실주행 로그 분석 완료(구간단속 종점 좌표 오차 원인, 공공DB 미등재 신규 카메라, 상하행 `route_dir` 규칙 분석).

### 3.3 리플레이 HUD & 단일 마스터 클럭 시간 동기화
- 관련 파일: `sunnypilot-hud-overlay.js`, `hud.js?v=20261229-cam2`, `replay-speedcam.js?v=20261229-cam1`, `app.js`
- **속도 표시 기준 정정**: 차량 계기판 대신 **GPS/`vEgo`(`a[1]`) 속도** 우선 표시, 단속 감속 중 OP 목표 `MAX` 속도 초록색 표출.
- **단속 카메라 HUD 오버레이**: 카메라가 실제로 인지된 구간에서만 `MAX` 속도 옆에 빨강 테두리 흰 원(`60` / `구간 90`) 표출.
- **시간 동기화**: 영상/HUD를 단일 마스터 클럭으로 고정하고 1D 속도 곡선 자동정렬(`alignClock`, MAE 0.39~0.77 km/h)로 지도 핀과 단속 표지판의 어긋남을 1초 미만으로 해결.

### 3.4 프런트엔드 UI/UX 대개편 (Prod & Dev 공통 반영)
- **5탭 내비게이션 구조로 개편**:
  - 기존 6탭에서 모바일 하단바 넘침 문제 해결을 위해 `차량(0)`, `여정(1)`, `리플레이(2)`, `인사이트(3)`, `진단(4)` 5개 탭으로 정리.
- **ID.4 스타일 단속설정 팝오버 (`speedcam.js?v=20261229-pop1`)**:
  - 단속설정을 상단 헤더 우측 원형 `⚙` 버튼(`<details class="o-settings" id="scPop">`) 클릭 시 말풍선 팝오버로 표시.
  - 전역 아코디언 화살표(`::after`) 제거 및 38×38 원형 정중앙 정렬 (`index.html`의 `#scPopBtnCss`).
- **Dev 전용 시뮬 버튼 & DEV 배지**:
  - Dev에서는 `시뮬` 탭도 상단 우측 원형 버튼(`#simBtn`)으로 이동해 하단 5탭 유지.
  - `#net` 왼쪽에 클릭 불가 빨간색 `DEV` 배지(`#devBadge`) 표시.
- **HA 사이드바 정리 & 3D 차량 5연타 Prod↔Dev 전환**:
  - HA 사이드바에는 운영 `Arteon` (`mdi:car`)만 표시, `Arteon (Dev)`는 숨김 처리.
  - 차량 탭에서 3D 아테온(`#car`)을 **2초 이내 5회 클릭**하면 운영 ↔ 개발 대시보드로 양방향 이동.
- **차량 탭 하단 카드 개편 (`주차 위치 / 현위치` & `최근 주행`)**:
  - `주차 위치 / 현위치`: 주차 시 최종 주차 위치, 주행 시 `현위치`로 전환되어 3초 주기 실시간 지도 이동(`panTo`) + 이동 궤적 + 카카오 역지오코딩 표시. 클릭 시 `여정` 탭의 최종 주차위치(`#park`)까지 바로 점프.
  - `최근 주행`: 최신 주행 경로 미니맵 표시. 클릭 시 `여정` 탭으로 이동.
- **3D 아테온 창문 20% 썬팅 (`vehicle.js?v=tint20`)**:
  - `Windows_*` 재질(전면, 측면 4개, 후면, 썬루프 — 헤드라이트/테일라이트 제외)에 20% VLT(`opacity: 0.80`, `#060a0e`, `roughness: 0.06`, `metalness: 0.15`) 적용 완료(Dev & Prod 동일).
- **모바일 & HA Companion App 버그 수정**:
  - 터치 기기에서 `여정`/`리플레이` 지도가 한 손가락 스크롤을 가로채지 않도록 **두 손가락 이동 강제**(`makeMap`).
  - HA 앱 Edge-to-Edge 노치로 하단 바가 잘리는 문제를 `arteon-dashboard-card.js`와 `sunnypilot-arteon-card.js`에서 `visualViewport.height - getBoundingClientRect().top` 동적 iframe 높이 계산으로 해결 + 모바일 하단 `nav` 상향 조정(`+28px`).

### 3.5 개발서버 전용 3-Way 과속단속 시뮬레이터 & 전국 지도 (`sim.js?v=20261229-3way14`)
- `v1 · 부채꼴 감지식` / `v2 · 휴리스틱` / `v3 · OSM 사전매칭` 3단 비교 지도 + 단독 주행 체크박스 + 각 버전별 `i` 설명 팝오버(SVG 도식 포함).
- 출발/도착지 검색(카카오내비 경로) + 드롭다운 z-index 최상단 수정(`simBar z:3000`, `simDrop z:9999`).
- 재생 제어: `-500m / -100m / +100m`, 이벤트 발생 시 자동 1x 감속 + 수동 배속 변경 후 이벤트 종료 시 원래 배속 자동 복귀, 시뮬 로그 서버 자동 저장(`/api/sunnypilot_arteon/sim_log`) 및 완료 시 JSON 다운로드 체크박스.
- 버전별 독립 과속 경보음(v1 Airbus WAV, v2 Boeing Clacker, v3 Bombardier 합성음 — 스피커 아이콘 `🔊`만 표시).
- **전국 34,523건 과속단속카메라 지도 팝업 (`🗺 지도`)**: 필터(`전체`, `구간단속`, `OSM 일방통행`, `어린이보호(≤30)`) + **608개 OSM 도로 추종 노란색 구간단속 경로**(`kr_section_paths.json`, 확정 219개 실선 / 추정 389개 점선).
- 모바일 반응형 오버플로우 수정 완료.

### 3.6 미등록 카메라 AI 자동 판독 · 콤마4 HD 업로더 · 리플레이 검토 모달 (`unmapped_cam.js?v=20261230-ai6`)
- **Gemini 3.1 Flash Lite 파이프라인**: Google AI Studio API 키(`C:\Users\james\Documents\API_Keys\api_keys_registry.txt`)로 북마크/급감속 클립을 자동 판독해 `dev_cam_candidates.json` / `prod_cam_candidates.json` 생성.
- **콤마4 HD 업로더 (`/data/sunnypilot-collector/sunnypilot_uploader.py`)**: 수동 북마크 `±30s`, 자동 급감속 `±12s` 구간 `ffmpeg concat` → `_hd.mp4` 업로드 + HA `sunnypilot_receiver.py` 저장.
- **리플레이 검토 모달 (`unmapped_cam.js`)**: 최상단 모달, HD/qcam 전환, 통과 속도 배지, 일시정지/스크럽 1Hz GPS 실시간 동기화, 전체화면 모드, **카카오 로드뷰(`link/roadview`) & 네이버 지도 원큐 버튼**, 수용/불수용 저장.

### 3.7 운영서버(Prod) 전국 단속지도 & Dev ↔ Prod 데이터 완전 격리
- Prod `여정` 탭 `🗺 단속지도`에서 전국 34,523건 + 노란 도로 추종 구간단속선 608개(`kr_section_paths.json`) + `📍 AI 후보` + `⭐ 내 커스텀` 전체 표시.
- Dev/Prod 완전 격리: `unmapped_cam.js`(`IS_DEV` 키/JSON 분리), `ha_dev/preview/consumables.js`(로컬 전용 키 `sp_consumables_cfg_dev_v1`), `ha_dev/preview/app.js`(`dev_trips_2026-12-30.json` 정적 스냅샷), `speedcam.js`(`env=dev` / `env=prod`).

### 3.8 콤마4 고정식/구간식 `MAX` 목표 속도 HUD 유지 (`hud_renderer.py`, 커밋 `2b86897`)
- `longitudinalPlanSource`가 커브/앞차/오버라이드 등으로 바뀌더라도 `/dev/shm/kr_speedcam_target.json`이 활성 상태이면 고정식·구간식 모두 카메라 통과 전까지 `MAX` 목표 속도를 HUD에 유지 표시. 콤마4 `git pull` & `py_compile` 완료.

---

## 4. 인수인계 폴더 및 HA 라이브 파일 맵

본 폴더 경로: `C:\Users\james\.gemini\antigravity\scratch\arteon-codex-handoff\`

```text
arteon-codex-handoff/
├── AGENTS.md                        # Antigravity ↔ Codex 공용 작업/일지 업데이트 규칙
├── DEV_LOG.md                       # 최신 통합 개발 일지 (작업마다 업데이트 필수)
├── CODEX_HANDOFF.md                 # 본 문서 (시스템 아키텍처/API/파일맵)
├── CODEX_START_PROMPT.txt           # Codex / Antigravity 이어하기 시작 프롬프트
├── scripts/
│   ├── pull_from_ha.sh              # 라이브 HA → 로컬 미러 최신화
│   ├── deploy_dev.sh                # 로컬 ha_dev/ → HA Dev 배포 (--card 옵션 지원)
│   ├── deploy_prod.sh               # 로컬 ha_prod/ → HA Prod 배포 (컨펌 후 사용)
│   └── diff_dev_vs_prod.sh          # Prod vs Dev 파일 차이 요약
├── ha_dev/                          # HA Dev (/config/www/arteon_card/) 미러
│   ├── arteon-dashboard-card.js     # Dev Lovelace iframe 래퍼 카드
│   └── preview/                     # Dev 프런트엔드 소스 전체
│       ├── index.html               # v4.css?v=20261227-1, app.js?v=20261230-tint2
│       ├── app.js                   # 메인 앱, 탭/상태/지도/리플레이/5연타 전환
│       ├── vehicle.js               # Three.js 3D 아테온 뷰어 (?v=tint20)
│       ├── speedcam.js              # 단속설정 팝오버 (?v=20261229-pop1, env=dev)
│       ├── sim.js                   # Dev 전용 3-Way 시뮬 + 전국 단속지도 (?v=20261229-3way14)
│       ├── sim_v2_engine.js         # v2 휴리스틱 단속 엔진
│       ├── sim_p2_engine.js         # v3 OSM 사전매칭 단속 엔진
│       ├── boeing_clacker.js        # v2 Boeing 경보음 합성
│       ├── hud.js                   # 리플레이 HUD 마운트 (?v=20261229-cam2)
│       ├── replay-speedcam.js       # 리플레이 단속 표지판 룩업 (?v=20261229-cam1)
│       ├── replay-cache.js          # 리플레이 세그먼트 캐시/커서
│       ├── sunnypilot-hud-overlay.js # 리플레이 캔버스 HUD 오버레이 렌더러
│       ├── assist-stats.js          # 주행 보조/DPF/인사이트 통계 (?v=20261225-5)
│       ├── consumables.js           # 소모품 관리 (?v=20261226-1)
│       ├── weather.js               # 실시간 날씨 효과 (?v=20261221-7)
│       ├── motion.js                # 네비게이션 모션
│       ├── brand.js                 # 브랜드 로고/SVG
│       └── style.css, v2.css, v3.css, v4.css  # 스타일시트 계층 (v4.css가 최신 오버라이드)
├── ha_prod/                         # HA Prod (/config/www/sunnypilot_arteon/) 미러
│   ├── sunnypilot-arteon-card.js    # Prod Lovelace iframe 래퍼 + 원격 터미널 모달
│   └── preview/                     # Prod 프런트엔드 소스 전체 (sim.js 제외)
└── ha_backend/                      # 백엔드 API 참고용 (읽기 전용 레퍼런스)
    ├── sunnypilot_arteon/           # __init__.py, assist_stats.py, refuel_auto.py, services.yaml
    └── sunnypilot_receiver.py       # 포트 8100 실시간 텔레메트리 수신기
```

### 4.1 현재 Dev vs Prod 파일 차이 (매우 깔끔함)
- **완전 동일 파일**: `vehicle.js`, `hud.js`, `replay-speedcam.js`, `replay-cache.js`, `assist-stats.js`, `consumables.js`, `weather.js`, `motion.js`, `brand.js`, `sunnypilot-hud-overlay.js`, `style.css`, `v2.css`, `v3.css`, `v4.css`
- **의도적 차이 파일 (3개 + Dev 전용 2개)**:
  - `index.html` (19줄 차이): Dev의 `#devBadge`, `#simBtn`, `<section hidden id="sim">`
  - `app.js` (42줄 차이): Dev의 시뮬 탭 마운트, 오프라인/아카이브 기본 모드, 5연타 전환 대상 URL(`/arteon/0` vs `/arteon-dev/0`)
  - `speedcam.js` (10줄 차이): `env=dev` vs `env=prod` API 파라미터
  - Dev 전용: `sim.js`, `boeing_clacker.js` (+ HA 서버에만 있는 대용량 에셋: `arteon-lite.glb`, `kr_speedcams_sim*.json`, `kr_section_paths.json`, `airbus_overspeed.wav`, `PretendardVariable.woff2`, `lighting.js`, `three.module.min.js`, `leaflet.js`, `lucide.min.js`, `loaders/`, `utils/`)

---

## 5. 백엔드 API 엔드포인트 명세 (`ha_backend/sunnypilot_arteon/__init__.py`)

프런트엔드는 Lovelace 카드가 먼저 `POST /api/sunnypilot_arteon/session`을 호출해 `sp_arteon_sess` 쿠키를 발급받은 뒤 iframe 내부에서 아래 API를 호출합니다.

| 엔드포인트 | 용도 |
| :--- | :--- |
| `POST /api/sunnypilot_arteon/session` | HA 인증 기반 iframe용 세션 쿠키(`sp_arteon_sess`) 발급 |
| `GET /api/sunnypilot_arteon/live/{filename}` | 실시간 `state.json`, `trips.json` (`?day=YYYY-MM-DD` 또는 `?day=dates` 지원) |
| `GET /api/sunnypilot_arteon/media/{filename}` | 실차 리플레이 `.mp4` (HTTP Range), `.hud.json(.gz)`, `.pt.json` |
| `GET /api/sunnypilot_arteon/archive/{bucket}/{filename}` | Dev 오프라인 아카이브(`index`, `hud`, `media`) |
| `GET/POST /api/sunnypilot_arteon/speedcam_config` | 단속설정 읽기/저장 (`?env=prod` / `?env=dev` 분리 저장) |
| `GET/POST /api/sunnypilot_arteon/consumables` | 소모품 설정 및 이력 읽기/저장 |
| `GET/POST /api/sunnypilot_arteon/sim_log` | Dev 시뮬레이션 실행 로그 저장/조회 |
| `POST /api/sunnypilot_arteon/upload` | 콤마4 업로드 프록시 (`127.0.0.1:8100/api/sp/...`) |
| `WS /api/sunnypilot_arteon/terminal/*` | Prod 전용 콤마4 원격 터미널 Reverse-WSS (2차 PIN + 주차 상태 검증) |

---

## 6. 개발 & 배포 워크플로우 (Codex 실행 가이드)

1. **작업 시작 전 최신화** (선택):
   ```bash
   wsl bash /mnt/c/Users/james/.gemini/antigravity/scratch/arteon-codex-handoff/scripts/pull_from_ha.sh
   ```
2. **수정 작업**:
   - `ha_dev/preview/` 내 파일 수정 (CSS는 주로 `v4.css`, 로직은 `app.js` / `vehicle.js` / `speedcam.js` 등).
   - 수정한 파일의 `?v=...` 캐시버스터 문자열을 `index.html` 또는 `app.js`에서 갱신.
   - 문법 검사: `node --check <수정한.js>` 실행.
3. **개발서버(Dev) 배포 및 확인**:
   ```bash
   # 특정 파일만 배포 (권장)
   wsl bash /mnt/c/Users/james/.gemini/antigravity/scratch/arteon-codex-handoff/scripts/deploy_dev.sh index.html app.js v4.css
   ```
   - 브라우저에서 `https://homeassistant202604.duckdns.org/arteon-dev/0` 강력 새로고침(`Ctrl+Shift+R`)으로 데스크톱/모바일 뷰 확인.
4. **운영서버(Prod) 반영 (사용자 컨펌 후)**:
   - `ha_dev/preview/` 변경 사항 중 공통 부분만 `ha_prod/preview/`에 반영(Dev 전용 `sim.js`, `#devBadge`, `#simBtn`, `env=dev`가 섞이지 않도록 `scripts/diff_dev_vs_prod.sh`로 반드시 확인!).
   - 배포:
     ```bash
     wsl bash /mnt/c/Users/james/.gemini/antigravity/scratch/arteon-codex-handoff/scripts/deploy_prod.sh index.html app.js v4.css
     ```

---

## 7. 프런트엔드 다듬기 시 알아두면 좋은 기술 메모

- **CSS 계층 구조**: `style.css` → `v2.css` → `v3.css` → `v4.css` → `index.html` 인라인 `<style id="scPopBtnCss">` 순으로 로드됨. 전역 스타일 충돌을 피하려면 새 오버라이드는 `v4.css` 하단에 명시적으로 작성하고 `v4.css?v=...` 버전을 올릴 것.
- **3D 아테온 스테이지 (`vehicle.js`)**:
  - Three.js 기반, `arteon-lite.glb` (27MB). 모델 전방은 `-Z`, 후방 `+Z`.
  - 주차 시 회전 턴테이블(`disk`), 주행 시 도로(`road`, 현재 `PlaneGeometry(3.86, 28)` + `strokes`).
  - 창문 썬팅은 `o.material?.name?.startsWith('Windows')` 블록에서 제어.
- **iframe 높이 & 모바일 안전영역**:
  - Lovelace 카드(`arteon-dashboard-card.js`, `sunnypilot-arteon-card.js`)가 `visualViewport.height - top`으로 iframe 높이를 맞추고, 내부 `v4.css`에서 모바일 하단 `nav` 여백을 보정함. 하단 바 높이나 패딩 수정 시 HA 모바일 앱(Android Companion App) 기준으로도 확인 필요.
- **실시간 상태 폴링 (`app.js`)**:
  - `LIVE_MODE`에서 3초 간격(`page===4` 또는 주행 중 `page===0`은 매 3초, 그 외 9초)으로 `/api/sunnypilot_arteon/live/state.json` 폴링.
- **외부 날씨 API**: Open-Meteo (`syncLiveWeather`), 역지오코딩: Kakao REST/Local API (기존 `app.js` 내 구현 유지).

## 8. ID.4 UI 참고 소스와 아테온 Dev 3D 뷰어

- 사용자 지정 참고 저장소는 https://github.com/helico717/carrot-ha 입니다. 브라우저 참조 화면은 HA 사이드바의 ID.4 대시보드(/i-d4/0) 내 차 탭입니다.
- 3D 원본 뷰어: tools/vehicle3d/viewer.src.js. 모델 제작·텍스처 압축 설명: docs/VEHICLE_3D_MODEL.md.
- 아테온 Dev의 20261230-orbit1은 ID.4의 DPR 상한 2와 카메라 드래그·감쇠를 적용했습니다. 주차 원판과 자동 회전 버튼을 제거했습니다.
- 아테온 Dev의 20261231-drive1은 ID.4 후방 사선 13° 주행 시점, 회색/초록 이동 점선, 속도 보간, 바퀴 회전과 차체 롤을 적용했습니다. 아테온 모델이 정면 -Z를 향하는 점을 반영했습니다.
- 현재 Dev/Prod 모두 20261231-drive2를 사용합니다. 운영 사이드바 Arteon은 /arteon-dev-offline-test/0에서 운영 정적 파일과 mode=live를 사용합니다.
