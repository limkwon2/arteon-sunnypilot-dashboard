# Arteon × SunnyPilot × Comma4 통합 개발 일지 (`DEV_LOG.md`)

> Antigravity ↔ Codex 간 작업 인계 및 이력 관리를 위한 마스터 개발 일지입니다.
> 새 작업이 끝날 때마다 **가장 위에 최신 항목을 추가**해 주세요.

---

## [현재 상태 요약 · 2026-12-31 20:09 KST]
- **HA 운영서버(Prod)**: `https://homeassistant202604.duckdns.org/arteon-live/0` (`/config/www/sunnypilot_arteon/preview/`) — **커스텀 카메라 서버/콤마4 동기화(`20261231-sync1`) 배포 및 활성화 완료**
- **HA 개발서버(Dev)**: `https://homeassistant202604.duckdns.org/arteon-dev/0` (`/config/www/arteon_card/preview/`) — `20261231-sync1` 배포 완료
- **HA 커스텀 컴포넌트 (`/config/custom_components/sunnypilot_arteon/__init__.py`)**: `import threading` 누락 보완 후 HA Core 재시작 완료 (`/api/sunnypilot_arteon/custom_cams?env=prod|dev` HTTP 200 확인)
- **콤마4 (`limkwon2/sunnypilot` · 브랜치 `james-speedcam`)**:
  - 최신 커밋: **`c06c5d0`** (`kr_speedcam: sync and lookup user-accepted custom_cams.json from HA`) — 원격 터미널 `git pull` + `py_compile` + `sudo reboot` 반영 완료
  - `kr_speedcam.py`: `/data/sunnypilot-collector/custom_cams.json` 15초 주기 자동 동기화 & `v3`/`v1` 실시간 룩업 병합
- **HA 백엔드 (`sunnypilot_receiver.py`, 포트 8100)**: `trips.json` 2.5초 디바운스 + `media-index.json` Lock 최적화 반영 및 단독 재기동 완료 (HA Core 재시작 없음)
- **GitHub (`limkwon2/arteon-sunnypilot-dashboard`)**: 최신 커밋 반영
- **콤마4 실차 DB/업로더**:
  - 실차 단속 DB: `/data/sunnypilot-collector/kr_speedcams_v2.sqlite3` (`MODE=v3`, `PAIR_CAMS=897`, SHA-256 `286e6dc4...`)
  - 실차 업로더: `/data/sunnypilot-collector/sunnypilot_uploader.py` (`trip_meta`→`meta` 오타 수정, `route_segments` 선저장 & HD 예외 격리 패치 완료, 12/31 `00000055` 복구 완료)
- **미완료 / 다음 할 일 (TODO · 2026-12-31 정리, 내일 이어서 진행)**:
  1. **[실차 확인]** 다음 주행 시 고정식 카메라 감속 중 `MAX` 목표 속도 표시(`2b86897`) 및 수용한 커스텀 카메라(`c06c5d0`) 실차 감속 인식 확인.
  2. **[3번 · 자동화] 분기별 공공데이터 자동 갱신 + HA 알림 + 기준일 배지**:
     - 분기마다 최신 공공데이터 CSV → `patch_db.py` + `kr_speedcams_v2.sqlite3` / `kr_speedcams_sim_p2.json` 자동 빌드.
     - HA 알림으로 `"총 N건 / 구간단속 M쌍 갱신 완료"` 발송 + 단속설정/시뮬 탭에 **공공데이터 기준일 배지** 표시.
  3. **[4번 · UX 다듬기] 리플레이 지도 위 `📌 북마크` 핀 표시 / AI 미등록 자동 스캔 배치**:
     - 리플레이 탭 상단 `📌 북마크` 버튼에 더해, **리플레이 지도 경로 위에도 북마크 위치 핀(📌)** 을 함께 표시.
     - 신규 주행분(12/31 이후)도 Gemini 3.1 Flash Lite로 자동 스캔해 `prod_cam_candidates.json`에 후보가 자동으로 쌓이게 배치 스크립트 연결.

---

## 2027-01-02 · 새 대시보드를 다시 열 때 지난 값을 먼저 표시 (Claude Code)

- **내용**: 차량 탭을 다시 열면 지난번에 받은 연료, 주행가능거리, 총 주행거리, 12V 배터리, DPF, 마지막 주행, 주차 주소를 먼저 보여 주고 새 값이 오면 바꾼다. 그동안 상태는 회색 점과 '확인 중'으로 표시한다.
- **저장하지 않는 값**: 문 열림과 주행 여부는 지난 값이 오해를 줄 수 있어 저장하지 않는다. 위치 좌표는 이번에 새로 저장하지 않으며, 주소 조회를 줄이려고 이미 저장하던 주차 주소를 함께 쓴다.
- **그사이 달렸을 때**: 총 주행거리가 지난번과 다르면 지난 마지막 주행을 내리고 새 기록을 기다린다.
- **연결이 안 될 때**: 지난 값을 '오프라인'과 함께 보여 준다. 오늘이 아닌 측정 시각에는 날짜를 붙인다.
- **파일**: `dashboard_next/app/`의 `app.js`, `car_dev.js`, `core.js`, `style.css`, `dashboard_next/card/arteon-next-card.js`.
- **측정(실제 HA, PC 브라우저)**: 파일을 받은 뒤 다시 열 때 주행가능거리와 최근 주행이 0.02~0.26초에 표시됨. 새 상태로 바뀌기까지는 0.26~1.7초.
- **HA 반영**: `20270102-12`로 올리고 해시 일치, 실제 화면 확인. 재시작 없음. 기존 대시보드와 콤마 변경 없음. 휴대폰 실기기는 미확인.

---

## 2027-01-02 · 새 대시보드 첫 화면을 빠르게 표시 (Claude Code)

- **원인**: 로그인 확인, 차량 상태, 전체 주행 목록을 차례로 모두 받은 뒤에야 화면을 그렸다. 그동안 회색 줄 3~4개만 보였다. 서버는 주행 관련 요청마다 `trips.json` 전체를 읽어 요청이 몰리면 가벼운 상태 요청까지 늦어졌다.
- **첫 화면**: 회색 줄을 없애고 차량 화면 틀을 바로 그린다. 아직 받지 못한 자리에는 '불러오는 중'을 표시한다. 다른 탭은 가운데에 작은 표시 하나만 나온다.
- **받는 순서**: 상태, 마지막 주행, 연비, 전체 목록 순으로 받는다. 카드는 로그인 확인을 기다리지 않고 화면을 연다.
- **연비**: 지난 날짜의 연비를 기기에 저장하고 최근 이틀만 다시 받는다.
- **그 밖에**: 숫자가 올라가는 효과의 첫 순간에 음수가 보일 수 있던 문제 수정. 값이 채워질 때 아래 내용이 밀리지 않게 함.
- **파일**: `dashboard_next/app/`의 `app.js`, `car_dev.js`, `core.js`, `index.html`, `pull.js`, `style.css`, `dashboard_next/card/arteon-next-card.js`.
- **측정(실제 HA, PC 브라우저, 3회, `20270102-9` 기준)**: 화면 틀 2.1~2.5초 → 0.03~0.26초, 주행가능거리 2.1~2.5초 → 0.28~0.45초, 최근 주행 2.1~2.5초 → 1.4~1.6초. 전체 목록까지는 2.5~2.9초로 조금 늦어졌다.
- **남은 점**: 저장된 연비가 없는 기기에서 처음 열 때는 주행가능거리가 약 9초 걸린다. 서버가 하루치 센서 파일을 모두 읽어 계산하기 때문이며, 줄이려면 통합 구성요소의 Python 수정과 HA 재시작이 필요하다.
- **HA 반영**: `20270102-10`으로 올리고 해시 일치, 실제 화면 확인. 재시작 없음. 기존 대시보드와 콤마 변경 없음. 휴대폰 실기기는 미확인.

---

## 2027-01-02 · 새 대시보드를 화면 크기별로 다시 맞춤 (Claude Code)

- **원인**: 너드 모드가 화면 폭만 보고 PC용 배치를 골라, 아이패드 가로에서 재생 카드(382px)에 배속 버튼 4개가 들어가 넘쳤다. 계기는 화면이 작아도 항상 원래 크기였다.
- **너드 모드**: 계기 영역을 화면 크기에 맞춰 0.82~1.6배로 표시하고(Carrot HA와 같은 기준), 배속은 누를 때마다 바뀌는 버튼 하나로 바꿈. 폭 1,100px부터 2단 배치. 왼쪽 칸이 화면보다 길면 고정하지 않음.
- **가로로 든 휴대폰**: 영상 옆에 재생 조작을 두고 메뉴를 작게 함. 차량 탭은 주행가능거리와 차량을 나란히 표시.
- **넓은 화면**: 2,200px 이상에서 내용을 최대 2,300px까지 넓히고 메뉴를 내용 옆에 붙임.
- **그 밖에**: 인사이트 엔진 회전수 범례 넘침, 시뮬 탭 글자 겹침, 단어 중간 줄바꿈 수정.
- **파일**: `dashboard_next/app/style.css`, `dashboard_next/app/replay.js`, `dashboard_next/card/arteon-next-card.js`.
- **검증**: 폭 320~3,784px의 화면 크기 30여 가지에서 넘침·겹침 점검, 화면 돌리기와 기존 기능 점검 통과. 실제 아이패드와 휴대폰은 미확인. 320px 폭에서는 긴 이름 일부가 말줄임으로 나온다.
- **HA 반영**: `20270102-6`으로 올리고 해시 일치, 실제 화면을 아이패드 크기로 확인. 재시작 없음. 기존 대시보드와 콤마 변경 없음.

---

## 2027-01-02 · 새 대시보드에 당겨서 새로고침 추가 (Claude Code)

- **내용**: 안드로이드에서 화면 맨 위를 아래로 당기면 새 대시보드의 저장된 파일을 지우고 HA 화면을 다시 연다. Carrot HA 대시보드와 같은 방식이다. 보던 탭과 날짜로 돌아온다.
- **동작**: 지도, 3D 차량, 영상, 팝업 위에서는 켜지지 않는다. 연결이 없으면 보던 화면을 그대로 둔다. 주행 기록과 설정, 다른 화면의 파일은 지우지 않는다.
- **파일**: `dashboard_next/app/pull.js`(신규), `app.js`, `style.css`, `dashboard_next/card/arteon-next-card.js`.
- **검증**: 안드로이드 휴대폰을 흉내 낸 손가락 동작 시험 12개와 기존 화면 점검 통과. 실제 휴대폰은 미확인.
- **HA 반영**: `20270102-5`로 올리고 해시 일치, 실제 화면에서 열리는 것을 확인. 재시작 없음. 기존 대시보드와 콤마 변경 없음.

---

## 2027-01-02 · 새 디자인 대시보드 추가, 소모품을 차계부와 연결 (Claude Code)

- **새 대시보드**: `dashboard_next/`에 새 화면 전체를 추가했다. 개발용으로 다듬던 화면이 기본으로 열리고, 처음 만든 운영 화면은 숨겼다. 기존 대시보드(`preview/`, `ha_dev/`)는 바꾸지 않았다.
- **설정 연결**: 새 화면의 단속 설정과 등록한 카메라는 이제 콤마가 쓰는 운영 설정과 같다.
- **소모품**: 교체 주기와 교체 기록을 Carrot HA 차계부 한 곳에 저장한다. 새 화면, 기존 화면, 차계부 어디서 바꿔도 같은 값이 보인다. 예전 `consumables_config.json`은 처음 한 번만 옮기고 백업으로 남긴다.
- **계산 수정**: 기간이 지나도 거리만 보고 판단하던 문제, 직접 입력한 주행거리가 나중에 한 교체보다 우선하던 문제를 고쳤다. 거리와 기간 중 먼저 도래한 기준으로 알린다.
- **아침 알림**: 자동화(매일 08:30)와 서비스 이름, 설정값은 그대로다. 교체가 끝나면 HA 알림이 스스로 지워진다.
- **현재 주행거리**: 통합이 차계부에 알려 준다. 차계부를 아직 불러오지 못했으면 마지막 값을 보여 주고, 저장은 막고 이유를 안내한다.
- **화면 점검**: 휴대폰 뒤로가기로 팝업 닫기, 불러오는 중 표시(첫 화면, 날짜 변경, 영상, 저장), 폭 360px에서 잘리던 버튼과 범례를 고쳤다.
- **파일**: `dashboard_next/`(신규), `ha_component/sunnypilot_arteon/consumables.py`(신규), `ha_component/sunnypilot_arteon/__init__.py`, `services.yaml`, `ha_component/test_consumables.py`(신규).
- **검증**: 통합 시험 9개. 실제 차계부의 사본으로 옮기기·저장·알림 확인(기록 수 그대로, 원본 변경 없음). 새 화면은 지어낸 저장 응답과 실제 기록 사본으로 폭 360~2560 화면에서 확인. 실제 휴대폰은 미확인.
- **HA 반영**: 파일은 올렸고 해시가 같다. 이전 파일은 `/config/carrot_ha/deployment-backups/a1dc65dd5dd3/before/sunnypilot_arteon`. 사용자 승인으로 HA Core를 재시작했고, 새 메뉴를 `20270102-4`로 바꿨다. 소모품 9개가 차계부로 옮겨졌고(꺼 둔 요소수는 값만 보존), 새 화면과 차계부의 값이 같음을 실제 화면에서 확인했다. 관련 오류 기록 없음. 실제 값을 바꿔 저장하는 확인은 아직 하지 않았다. 콤마 변경 없음.
- **필요 버전**: 소모품은 Carrot HA `main`의 `a1dc65d` 이후가 필요하다.

---

## 2027-01-02 · MQB 추가 신호 36종 소급 수집 (Claude Code)

- **내용**: 콤마가 남긴 원본 로그(rlog)에서 네 바퀴 속도, 목표 기어, 클러치, 발전기, 토크, 연료 사용량, DPF, 경고등 등을 5Hz로 뽑아 조각마다 `ext.json`으로 올린다. 지난 주행도 로그가 남아 있으면 채운다. 차에는 아무 신호도 보내지 않는다.
- **동작**: 업로더가 주차 중에만 오래된 조각부터 한 개씩 `nice 19` 별도 프로세스로 분석한다. 주행이 시작되면 멈추고 다음 주차 때 이어서 한다.
- **파일**: `integration/mqb_extra.py`(신규), `integration/test_mqb_extra.py`(신규), `integration/sunnypilot_uploader.py`(콤마에서 쓰던 최신본 + 호출 10줄), `ha_component/sunnypilot_receiver.py`, `ha_component/sunnypilot_arteon/__init__.py`(`ext.json` 수신·보관·제공).
- **HA 반영**: 수신부 교체·재기동과 HA Core 재시작 완료(사용자 승인). 이전 파일은 `/config/sunnypilot_arteon_backups/20270102-ext`.
- **콤마4 반영**: 커밋 `9d23ec1`의 파일을 받아 `/data/sunnypilot-collector`에 넣고 업로더만 다시 켰다. 이전 업로더는 `sunnypilot_uploader.py.bak_pre_ext`. 지난 주행이 오래된 조각부터 올라오는 것을 HA에서 확인했다.
- **검증**: 단위 시험 14개, 시험용 로그로 소급 업로드, 콤마에서 실제 로그 한 조각을 분석해 기존 `pt.json`과 변속단·연료·DPF 시작 시각 일치 확인. 오토스톱, 타이어 좌우 차이, ABS·TCS·경고등 켜짐은 실제 로그로 아직 확인하지 못했다.
- **주의**: 콤마의 `start.sh`, `sunnypilot_collector.py`, `sunnypilot_terminal.py`, `mqb_adapter.py`는 이 저장소에 없다.

---

## 2027-01-02 01:19 KST · Codex Dev 리플레이 구동 그림과 차체 자세 개편

- ID.4 재생기 원본을 유지하고, 너드 모드에서 기존 WebGL 차량 모델을 레이어 방식의 아테온 구동 그림 및 측면 선화로 교체했다. 반투명 차체 아래에 엔진·DSG·전륜 구동 흐름을 표시하고 전체 제동 압력에 따라 바퀴 재질의 붉은색 강도를 조절한다.
- 차체 자세 패널은 도로 경사, 추정 차량 무게, 회전율, 차체 횡가속도와 종가속도로 구성했다. 해당 녹화에 경사와 중량은 없어 대시로 표시한다. 차체 가속도는 기존 G 값을 m/s²로 변환하고, 회전율은 연속 이동 GPS 표본이 있는 구간에 한해 추정값으로 구분한다. 회전율과 가속도의 작은 그래프는 ID.4의 스파크라인을 사용한다.
- HA Dev 네 파일 배포 및 해시 대조 완료. 버전 `20270102-posture1`, 백업 `/config/arteon_replay_dev_posture_backup_20270102_011758`. 측정 브레이크, GPS 추정의 결측 처리, 단위 변환과 JS 구문 검사 통과. 운영과 수신기 변경 없음.

---

## 2027-01-02 01:07 KST · Codex Dev ID.4 원본 리플레이 적용 및 브레이크 압력 수정

- `helico717/carrot-ha`의 `be0d8df` 리플레이 JS 원본과 MIT 라이선스를 포함했다(원본 JS blob `a13b18333d63c9b54eb6e34c29e76d6dbd5885ae`). 원본의 기본·너드 레이아웃, 재생 제어, 지도, HUD와 전환 효과를 사용하고 `arteon-carrot-replay.js`가 아테온 세그먼트·HUD·파워트레인 형식을 연결한다. 기존 GPS/HUD 그래프 폴백, 단속 표시, 북마크, Dev 전용 너드 설정을 유지한다.
- 12/19 개발 아카이브에 이미 녹화된 아날로그 파워트레인 세그먼트 115개를 독립 파일로 복사했다. 대응 아날로그 파일이 없는 219개 구간은 압력이나 0/100%를 만들지 않고 HUD의 작동 여부만 표시할 수 있다. 브레이크 강도는 기록 압력을 기존 60 bar 표시 스케일로 정규화한다. 바퀴 링은 제거했고 확인된 제동 강도로 아테온 휠 재질을 은은하게 채색한다. 차량 전체 압력 기준이다.
- Dev `ha_dev/preview/`의 `app.js`, `index.html`, `replay-visuals.js`, `arteon-carrot-replay.js`, `carrot-replay.js`, `carrot-replay-LICENSE.txt`만 배포했다. 최종 캐시 `20270102-carrot2`, 백업 `/config/arteon_replay_dev_carrot_backup_20270102_010307`와 `/config/arteon_replay_dev_carrot_polish_backup_20270102_010616`. 운영·HA 수신기·콤마 변경 없음. 차량 데이터 파일은 Git에 포함하지 않았다.
- JS 구문 및 브레이크·파일 형식 테스트 통과. Dev 12/19 세션 8의 10초 지점 14.1 bar → 24%, 20초 지점 0 bar → 0% 확인. 넓은 화면의 좌우 배치, 412 px 화면의 단일 열, 모드 전환 후 20초 위치와 차량 모델 유지 확인.

---

## 2027-01-02 00:53 KST · Codex Dev 아테온 리플레이 HUD 및 구동 그래픽

- 영상 위 HUD를 중앙 속도, MAX·단속 제한, 앞차 거리·속도, 깜빡이·BSD·알림, OP·브레이크·가속 막대로 재배치했다. 기존 아테온 카메라 투영을 사용하고 주행 경로 색과 명암을 조정했다. HUD 끄기는 영상 위 계기와 경로를 함께 숨긴다.
- 너드 모드에서 기존 아테온 GLB로 전륜 구동 컷어웨이와 차체 측면을 표시한다. 주행 중 엔진 토크에 따라 엔진→DSG→전륜 흐름을 강조하고, 전체 제동 신호를 바퀴 링으로 표시한다. 바퀴별 제동 수치가 없는 녹화는 전체 제동 여부와 사용 가능한 조향각·횡종 G를 표시한다.
- Dev 파일 여섯 개를 배포하고 해시를 확인했다. 버전 `20270102-replay2`, 백업 `/config/arteon_replay_dev_graphics_backup_20270102_005003`. 운영, HA 수신기, 콤마 코드는 건드리지 않았다.
- JS 구문 검사 및 HUD·구동 샘플 테스트 통과. 12월 19일 개발 아카이브 세션 8의 실제 영상에서 HUD 켜기/끄기, 컷어웨이·아테온 측면 렌더링, 10초 이동 후 토크·전체 제동·조향각 표시를 확인했다. 12월 30일 일부 개발 아카이브 세션에선 기존 영상 파일이 없어 GPS 재생으로 전환된다.

---

## 2027-01-02 00:41 KST · Codex Dev 리플레이 너드 모드 분리

- 기본 모드의 영상·지도·속도 그래프와 속도·RPM·기어·횡종 G·순간 연비·페달을 유지했다. 너드 모드에서 유체 온도, 엔진 부하·토크·부스트·흡기 온도와 DPF를 추가로 표시한다. 넓은 화면에서 영상·조작·지도를 왼쪽에 배치하고, 좁은 화면은 한 열을 유지한다. 스위치는 Dev 전용 브라우저 키로 저장되며 전환 시 영상 요소를 교체하지 않는다.
- Dev `ha_dev/preview/app.js`, `v4.css`, `index.html`을 수정했고 `20270102-nerd1`로 캐시 버전을 올렸다. 변경 파일 해시와 개발 서버 배포본이 일치한다. 개발 백업은 `/config/arteon_replay_dev_nerd_backup_20270102_004045`다.
- `node --check` 및 렌더링·스위치 테스트 통과. 개발 서버 브라우저에서 2026-12-30 세션 9의 00:10 지점이 전환 후 유지되고, 재생 중 기본 모드로 돌아와도 00:14까지 진행되는 것을 확인했다.
- 운영과 수신기·콤마 소스 또는 설정은 수정하지 않았다. 아테온 구동 그래픽과 새 HUD 외형은 별도 작업이다.

---

## 2026-12-31 19:57 KST · Antigravity 커스텀 카메라 HA ↔ 콤마4 실차 DB 자동 동기화 구현

- **아키텍처 (종단간 파이프라인)**:
  1. **HA 백엔드 (`ha_backend/sunnypilot_arteon/__init__.py`)**: `SunnyPilotCustomCamsView` (`/api/sunnypilot_arteon/custom_cams?env=prod|dev`) 추가. Prod(`custom_cams.json`) / Dev(`custom_cams_dev.json`) 완전 격리, 웹 UI 쿠키 및 콤마4 Bearer 토큰 인증 지원.
  2. **HA 프런트엔드 (`unmapped_cam.js?v=20261231-sync1`)**: `수용`/`삭제` 시 `localStorage`와 함께 HA `/api/sunnypilot_arteon/custom_cams`에 즉시 `POST` 저장 및 서버-로컬 병합 동기화.
  3. **콤마4 (`kr_speedcam.py`)**: `_cfg_sync_loop`에서 약 15초마다 `/api/sunnypilot_arteon/custom_cams?env=prod`를 읽어 `/data/sunnypilot-collector/custom_cams.json` 원자적 저장, `_load_custom_cams_if_changed()`(mtime 감시)로 `v3`/`v1` 룩업에 실시간 병합(분기별 `kr_speedcams_v2.sqlite3` 갱신 시에도 유실 없음).
- **검증/배포**:
  - `node --check`, `py_compile`, `kr_speedcam` v3 커스텀 카메라 단위 테스트(`900001 50`, `900002 100`) 통과.
  - HA Dev/Prod 프런트엔드 배포, HA `__init__.py` 배포, `limkwon2/sunnypilot` `james-speedcam` 푸시 및 `arteon-sunnypilot-dashboard` 푸시 완료. (HA Core 재시작 및 콤마4 `git pull` 후 최종 활성화)

---

## 2026-12-31 11:30 KST · Antigravity 개발서버(Dev) 리플레이 북마크 점프 & 단속지도 검색창 적용

- **수정 파일**: `ha_dev/preview/{app.js,index.html,sim.js,unmapped_cam.js}` (`?v=20261231-bm1`, `?v=20261231-search1`)
- **구현 내용**:
  - **리플레이 `📌 북마크` 점프 버튼**: `hud.json`에서 `userBookmark` 이벤트를 자동 스캔(6초 디바운스 중복 제거). 0개면 숨김, 1개면 해당 시점(-2초)으로 점프, **여러 개면 `1/N (MM:SS)` 형태로 표시되며 클릭 시 현재 시점 다음 북마크로 순차 이동(마지막 이후 1번 순환)**.
  - **전국 단속지도 검색창 (`unmapped_cam.js`)**: 도로명·시군구·설치위치·ID 검색 입력 + Enter/🔍 클릭 시 해당 카메라들로 지도 자동 이동(`fitBounds`/`setView`) 및 건수 표시.
- **검증/배포**: `node --check` 통과, `deploy_dev.sh`로 HA Dev 배포 완료. 11:36 KST 운영서버(Prod)에도 동일 반영 완료(롤백용 `/config/sunnypilot_arteon_data/prod_preview_bak_20261231_bm1.tar.gz` 생성 + GitHub 푸시).

---

## 2026-12-31 11:14 KST · Antigravity `sunnypilot_receiver.py` 디스크 쓰기 최적화

- **수정 파일**: `ha_backend/sunnypilot_receiver.py` (라이브 `/share/CarrotJournalBackup/sunnypilot_arteon/sunnypilot_receiver.py`)
- **최적화 내용**:
  - `trips.json` 2.5초 디바운스(`schedule_publish_live_trips`, `TRIPS_PUB_LOCK`): 연속 세그먼트/주행 업로드 시 5.5MB `trips.json` 반복 전체 쓰기를 1회로 병합해 RPi4/SSD I/O 부하 감소(시작 시 `main()`에서는 즉시 1회 발행 유지).
  - `media-index.json` 스레드 Lock(`MEDIA_IDX_LOCK`): 동시 세그먼트 업로드 시 `media-index.json` 읽기-수정-원자적 쓰기 경합 방지.
  - 기존 라이브 전용이던 `fcamera_hd.mp4` 수신 지원도 `ha_backend/sunnypilot_receiver.py`와 GitHub에 동기화 완료.
- **검증/배포**: `python3 -m py_compile` 통과, 포트 8100 독립 데몬 단독 재기동 완료(HA Core 재시작 없음), GitHub 푸시 완료.

---

## 2026-12-31 11:11 KST · Antigravity `app.js` 공통 기능 모듈 분리 (`park-zoom.js`, `replay-trace.js`)

- **분리 내용**:
  - `park-zoom.js` (Dev & Prod 완전 동일): `renderParkCamHtml`, `openParkZoomModal`, `mountParkCam` — 최종 주차 카드 및 1x~5x 확대/패닝 라이트박스 플레이어 모듈화.
  - `replay-trace.js` (Dev & Prod 완전 동일): `buildSpeedTrack`, `replaySpeedTrack`, `hudSpeedSamples`, `missingSpeedRanges`, `speedTracePlot` — 리플레이 속도 그래프 및 GPS 공백 HUD 보완 로직 모듈화.
  - `ha_dev/preview/app.js` 및 `ha_prod/preview/app.js`에서 중복 코드 약 160줄씩 제거 (`?v=20261231-mod1`).
- **검증/배포**: `node --check` 6개 파일 통과, `deploy_dev.sh` / `deploy_prod.sh` 배포 및 GitHub(`limkwon2/arteon-sunnypilot-dashboard`) 커밋·푸시 완료.

---

## 2026-12-31 10:56 KST · Antigravity Dev `assist-stats.js` 정적 스냅샷 분리 (100% 격리 완성)

- **배경**: Dev(`ha_dev/preview/assist-stats.js`)만 유일하게 읽기 전용으로 Prod API(`/api/sunnypilot_arteon/live/assist_summary.json`, `day_insights.json`)를 참조하고 있었음.
- **작업 내용**:
  - HA `assist_stats.py`로 12/30 기준 스냅샷 2종(`dev_assist_summary_2026-12-30.json`, `dev_day_insights_2026-12-30.json`)을 생성해 `ha_dev/preview/`에 배치.
  - `ha_dev/preview/assist-stats.js`에 `IS_DEV`(`/arteon_card/`) 분기를 추가해 Dev에서는 정적 스냅샷만 읽도록 분리 (`app.js` import `?v=20261231-dev1`).
- **검증/배포**: `node --check` 통과, `deploy_dev.sh`로 HA Dev 배포 완료. 11:36 KST 운영서버(Prod)에도 동일 반영 완료(롤백용 `/config/sunnypilot_arteon_data/prod_preview_bak_20261231_bm1.tar.gz` 생성 + GitHub 푸시). (Dev ↔ Prod 데이터 무접점 격리 100% 완성)

---

## 2026-12-31 01:52 KST · Codex HA DPF 및 대시보드 전환 Git 동기화

- limkwon2/arteon-sunnypilot-dashboard의 master 최신본(9185b32)을 기준으로 20261231-dpfslots1을 Dev/Prod에 동기화. Dev 3D 차량 5연타 운영 전환 주소 /arteon-live/0도 공용 미러와 HA 배포본이 일치해 함께 반영.
- 공유 파일 6개와 DEV_LOG.md만 이번 커밋에 포함. HA 라이브 파일과 SHA-256 일치 및 변경 JS 구문 검사 확인. HA 재배포나 Core 재시작은 수행하지 않음.

---

## 2026-12-31 09:17 KST · Antigravity 개발서버(Dev) 최종 주차 사진·영상 확대 플레이어 적용

- **수정 파일**: `ha_dev/preview/app.js`, `ha_dev/preview/index.html` (`?v=20261231-parkzoom1`)
- **구현 내용**:
  - `여정` 탭 `#parkCamCard`에 `⛶ 확대` 버튼 추가 및 주차 영상/정지컷 클릭 시 전체화면 확대 모달(`#parkZoomModal`) 오픈.
  - **사진(정지컷)·영상 모두** `1x / 2x / 3x / 4x` 버튼, `＋ / －`, 마우스 휠, 모바일 두 손가락 핀치로 `1.0x ~ 5.0x` 확대, 드래그 이동(패닝), 더블클릭 `1x` 초기화 지원.
  - 하단 컨트롤바에 재생/일시정지, `-5초 / +5초`, `1분 처음`, `주차 정지컷`, 탐색 슬라이더 포함.
- **검증/배포**: `node --check` 통과, `deploy_dev.sh`로 HA Dev 배포 완료, 사용자 확인 후 `deploy_prod.sh`로 HA Prod(`?v=20261231-parkzoom1`) 반영 및 GitHub 푸시 완료.

---

## 2026-12-31 08:45 KST · Antigravity 12/31 주행(`00000055`) 여정 누락 원인 규명 및 업로더 패치·복구

- **원인**:
  - 전날 HD `fcamera` 업로드 패치 시 `/data/sunnypilot-collector/sunnypilot_uploader.py`의 `hud.json` 처리 블록에서 `parse_qlog(qlog)` 반환 변수명이 `meta`인데 `_detect_hd_trigger_sec(hud_rows, trip_meta)`로 잘못 호출하여 `NameError`가 발생.
  - `mark_uploaded(seg_key, "hud.json")`가 `route_segments` DB 저장보다 **앞서** 실행되고 예외가 `except Exception: pass`로 삼켜지면서, `qcamera.mp4`/`hud.json`/`pt.json` 세그먼트 파일은 HA에 모두 올라갔으나 `route_segments` 및 `publish_route_trip()`(`/api/sp/trip`)만 매 세그먼트마다 건너뛰어졌음.
  - 또한 `_detect_hd_trigger_sec` 내부에서 `meta["points"]` 대신 `"route"` 키를 참조하고 있었음.
- **수정 및 재발 방지**:
  - `INSERT OR REPLACE INTO route_segments` + `changed_trip = True`를 HD 추출보다 **먼저** 실행하도록 순서 변경.
  - `_detect_hd_trigger_sec(hud_rows, meta)` 변수명 수정 및 `meta.get("points") or meta.get("route")` 지원.
  - HD 추출/업로드 블록을 독립 `try/except`로 격리하고 `[HD_ERR]` / `[HUD_ERR]` 로그 출력 추가.
- **복구 및 검증**:
  - `uploader_state.sqlite3`에서 `00000055--16f0653c0d--%`의 `hud.json` 완료 플래그 19건 초기화 후 업로더 재기동 → HA SQLite `trips`에 `00000055--16f0653c0d` 정상 등록 확인.

---

## 2026-12-31 02:00 KST · Antigravity 운영 대시보드 URL `/arteon-live/0` 전환

- **변경 내역**:
  - Home Assistant UI 설정 → 대시보드에서 운영 대시보드 URL을 기존 `arteon-dev-offline-test` → **`arteon-live`** (`https://homeassistant202604.duckdns.org/arteon-live/0`, 사이드바 `Arteon`, 아이콘 `mdi:car`)로 신규 생성·카드 YAML 이관 후 기존 `arteon-dev-offline-test` 대시보드 삭제(HA Core 재시작 없음).
  - `ha_dev/preview/app.js`의 3D 차량 5연타 Dev → Prod 전환 경로를 `/arteon-dev-offline-test/0` → **`/arteon-live/0`**으로 수정 후 `node --check` 및 `deploy_dev.sh` 배포.
  - `CODEX_HANDOFF.md`, `DEV_LOG.md`, `api_keys_registry.txt` URL 업데이트 및 GitHub(`limkwon2/arteon-sunnypilot-dashboard`) 푸시.

---

## 2026-12-31 01:39 KST · Antigravity 후처리 점검 및 GitHub 일괄 반영

- **점검 결과**:
  - Codex가 수행한 6건(3D 뷰어/ID.4 주행, 리플레이 HUD 자동 폴백, Flow 모션 & iOS 원 그래프 SVG, DPF 현재 주기 & 최종 주차 바로가기, 최종 주차 이동 속도 개선, ID.4 실시간 주차 카메라 읽기 전용 분석) 확인.
  - **이미 완료된 항목**: Dev·Prod 정적 파일 배포 및 브라우저/구문 검증은 모두 완료 상태였음. (HA Core 재시작이 필요한 백엔드 수정은 없음, ID.4 실시간 주차 카메라는 읽기 전용 분석 단계).
  - **누락되었던 후처리**: 공용 작업공간(`arteon-codex-handoff`)에 `.git`이 없어 Codex 및 기존 HA 작업분(12/26 이후)이 `limkwon2/arteon-sunnypilot-dashboard`에 커밋·푸시되지 않은 상태였음.
- **수행 내역**:
  - `node --check` 전체 통과 및 `ha_prod/preview/dev_cam_candidates.json` 잔존 로컬 파일 정리.
  - `limkwon2/arteon-sunnypilot-dashboard` 저장소에 `preview/`(Prod), `ha_dev/preview/`(Dev), `ha_cards/`, `ha_component/`, `scripts/`, `AGENTS.md`, `DEV_LOG.md`, `CODEX_HANDOFF.md` 일괄 커밋 및 푸시.
  - `AGENTS.md`에 HA 변경 시 GitHub 푸시 절차를 명시해 Codex도 이후 Git 반영을 빠뜨리지 않도록 보완.

---

## 2026-12-31 01:41 KST · Codex DPF 현재 주기 칸 정리

- DPF 그래프의 대기/빈 이력 칸을 없애고, 최근 이력 최대 4칸 뒤에 주황색 현재 주기를 배치. 최근 완료 주기 평균 계산은 기존 최대 5개 이력을 사용.
- 변경 파일: HA Dev·Prod 각각 assist-stats.js, app.js, index.html. WSL 정적 배포 완료, 버전 20261231-dpfslots1.
- 검증: 이력 없음/4개/5개 및 평균 테스트, Dev 현재 주기만 표시 확인. 운영에서 기준점, 503 km, 479 km, 480 km, 현재 주기 337 km의 5칸 및 최근 평균 487 km 확인.

---

## 2026-12-31 01:09 KST · Codex ID.4 실시간 주차 카메라 연동 분석

- ID.4 내 차의 360° 카메라 버튼 확인. carrot-ha e71519d17 및 helico717/openpilot 카메라 서비스 소스 대조. Comma 주차 전용 에이전트 → 별도 카메라 인증의 HA WSS 중계 → WLV1/WebCodecs/WebGL 광각·실내·360° 뷰어.
- 운영 sunnypilot_arteon HA 등록 경로를 WSL SSH로 읽기 확인. 일반 상태, 파일 미디어, 업로드 및 터미널은 있으나 실시간 카메라 중계 경로는 없음.
- limkwon2/sunnypilot james-speedcam 2b86897에는 camerad, H.264 stream_encoderd 및 기본 webrtcd가 있음. 두 소스의 cabin 서비스 이름이 다름(SunnyPilot livestreamCabinEncodeData, Carrot livestreamDriverEncodeData). SunnyPilot용 독립 주차 카메라 에이전트와 HA 중계/뷰어 필요. 코어·manager 변경 필요성은 기기 호환 및 종료/주행 전환 검증 후 판단.
- 읽기 전용 분석. 카메라를 열거나 콤마 장치에 접속하지 않았으며 설정 변경, 서비스 시작, 배포 및 재시작 없음.

---

## 2026-12-31 01:03 KST · Codex 최종 주차 이동 속도 개선

- 운영에서 오늘 기록, 날짜 목록, 최근 기록의 순차 조회와 주차 진입 전 차량 미니맵 재구축/여정 전체 범위 설정이 겹쳐 대기 발생.
- 오늘 기록 및 날짜 목록의 짧은 캐시와 동시 요청 공유. 운영 초기화 시 오늘 기록이 없으면 가장 최근 날짜 데이터를 먼저 요청. 주차 진입에서 차량 미니맵 재구축은 차량 복귀까지 지연, 경로 좌표를 세션별 1회 계산하고 지도는 주차 위치로 바로 초기화. 주차 영상 메타데이터는 지도 렌더 뒤 요청.
- 변경 파일: ha_dev/preview 및 ha_prod/preview의 app.js/index.html. WSL Dev·Prod 정적 배포, 최종 캐시버스터 20261231-parkfast2.
- 검증: 캐시 재사용/만료/실패 재시도, 병렬 요청, 최신 날짜 우선, 이동 취소 테스트. Dev·Prod 모두 12/30 세션 9 최종 주차 확인. 운영 브라우저 측정은 변경 전 약 1.67초, 최종본에서 캐시 준비 후 0.13~0.17초, 새로고침 후 주차 카드 준비 상태 첫 이동 0.70초. 페이지 초기화 및 네트워크 상태에 따라 첫 이동 시간은 변동.

---

## 2026-12-31 00:54 KST · Codex DPF 현재 주기 및 최종 주차 바로가기

- DPF 재생 주기 그래프 오른쪽에 현재 주기 주황색 막대 추가. 완료 이력 및 평균은 기존대로 유지하고 현재 거리까지 축 범위에 반영. 실측 dpf_since_regen_km 우선, 누적 주행거리와 재생 ODO가 유효할 때 차이로 보완. 운영 인사이트가 열려 있으면 실시간 수신에 맞춰 카드만 갱신.
- 차량 주차 위치 카드의 동작을 여정 최종 주차로 연결. 한국 시간 기준 오늘 기록 우선, 비어 있으면 최신 기록일을 찾아 마지막 세션 및 최종 주차 위치 자동 선택. 뒤늦게 도착한 요청이 이후 탭 전환을 덮지 않도록 처리.
- 변경 파일: ha_dev/preview 및 ha_prod/preview의 assist-stats.js, app.js, index.html. 캐시버스터 20261231-dpfpark1. WSL Dev·Prod 정적 파일 배포 완료. Git 커밋 및 HA Core 재시작 없음.
- 검증: DPF 실측/0/누락/ODO 차이 및 오늘/과거/기록 없음/탭 전환 테스트. Dev와 운영 브라우저에서 오늘 주행 0건 상태로 12/30 세션 9와 최종 주차 자동 선택 확인. 운영 DPF 현재 주기 337 km 주황색 막대 및 6개 슬롯 확인. Dev는 라이브 DPF 데이터 미연결로 수신 대기 표시 확인.

---

## 2026-12-31 00:48 KST · Codex 원 그래프 수정 및 운영 Flow 배포

- 사용자 보고: iOS 인사이트 주행 보조 도넛 원형 왜곡. 기존 conic-gradient·Flex 크기·내부 100% 높이·회전 조합에서 원형이 CSS 레이아웃에 의존. 실제 iOS WebKit의 원인 단계는 재현하지 못함.
- 정사각형 SVG viewBox + xMidYMid meet 및 실제 원호로 교체. 중앙 텍스트는 독립 오버레이, 도넛 자체는 페이드만 적용. 그래프 비율 및 기존 카드/탭 순차 등장 유지.
- 변경 파일: ha_dev/preview 및 ha_prod/preview의 motion.js, v4.css, app.js, index.html. 양쪽 20261231-flow2. Dev 검증 후 사용자 승인 범위에 따라 WSL deploy_prod.sh로 정적 파일 배포. Git 커밋 및 HA Core 재시작 없음.
- 검증: Dev·Prod JS 문법과 0/100/혼합 원호 검증. Dev 320px/390px에서 링 94.075×94.075px / 122.238×122.238px 확인. 운영에서도 122.638×122.638px, 인사이트 거리 카운트업 최종 334.2 km, 세션 9의 02:10 HUD 보완 속도 11.5 km/h 재확인. 실제 iPhone/Safari 미검증.

---

## 2026-12-31 00:42 KST · Codex HA Dev Flow 모션 적용

- ID.4 Flow 참고: 아테온 주요 탭 방향 슬라이드, 카드 70ms·여정 목록 55ms 간격 등장, 주요 수치 진입 카운트업 및 변경값 보간, 인사이트 막대·분포/도넛과 리플레이 속도 그래프 공개 효과 적용. 시스템 모션 줄이기 설정 시 효과 생략.
- 변경 파일: ha_dev/preview/{motion.js,app.js,index.html,v4.css}. 캐시버스터 20261231-flow1. WSL HA Dev 정적 배포. Prod 배포 및 Git 커밋 없음.
- 검증: JS 문법 검사, 모션 방향·시간차·숫자 상태·모션 줄이기 테스트 통과. HA Dev에서 12/30 인사이트 막대 9개와 거리/시간 전환, 390px 화면의 주행 거리 70.2 → 334.2 km 카운트업 확인. 리플레이 세션 9의 02:10, 11.5 km/h 데스크톱 검증.
- 다음: Dev에서 사용자와 모션 강도·타이밍 검토 후 승인 시 Prod 반영.

---

## 2026-12-31 00:34 KST · Codex ID.4 Flow UI 모션 분석

- 참고: helico717/carrot-ha c0852ec3b1cce904023550887697c340746b8b22의 carrot-dashboard-ko.js 및 carrot-flow-css.js. 운영 ID.4에서 data-ov=flow와 내 차 → 위치 전환 시 data-enter=next 확인.
- 탭 방향 슬라이드, 카드·목록 순차 등장(55~70ms 간격), 주요 숫자 카운트업과 변경값 보간, 차트 왼쪽→오른쪽 공개 및 막대 성장 효과로 구성. 아테온은 motion.js에서 현재 탭 내용 전체를 한 번에 전환하고 assist-stats.js에서 일부 숫자/그래프 애니메이션을 사용.
- 다음 UI 작업 시 아테온 탭 구조와 표시 데이터를 기준으로 해당 모션 이식 검토. 이번에는 분석 및 일지 기록만 수행.

---

## 2026-12-31 00:32 KST · Codex 운영 리플레이 HUD 자동 폴백 배포

- 사용자 승인 후 Dev에서 검증한 리플레이 속도 자동 폴백을 HA Prod에 이식. 기존 Prod 세션·영상·HUD 경로 사용. GPS 속도 공백 시 세션의 원본 HUD 속도 자동 보완. 두 소스 모두 없으면 공백 유지.
- 변경 파일: ha_prod/preview/app.js, index.html. 캐시버스터 20261231-trace3. WSL deploy_prod.sh로 정적 파일 2개 배포. Git 커밋 및 HA Core 재시작 없음.
- 검증: node --check, 운영용 코드에 실측/경계 테스트 통과. 운영 12/30 세션 9의 HUD 보완 76점 및 02:10의 11.5 km/h 확인. 운영 세션 7에서도 별도 HUD 보완선 2개(47점) 생성 확인.

---

## 2026-12-31 00:30 KST · Codex 리플레이 HUD 자동 폴백 범위 확대

- 모든 세션에서 GPS 기록의 시작 전·종료 후, 중간 5초 초과 공백 및 GPS 속도 전체 누락 시 실제 HUD 속도를 재생 시간축 기준으로 자동 적용. 필요한 영상 세그먼트 HUD만 읽고 실제 GPS가 있는 구간은 GPS 우선. 양쪽 기록이 없으면 공백 유지.
- 세션 9의 Dev 아카이브 복사본은 기존 HUD 원본으로 검증하기 위한 것. 새 로직에는 세션 번호나 수동 속도 데이터 없음.
- 변경 파일: ha_dev/preview/app.js, index.html (20261231-trace3). WSL로 HA Dev 배포. Prod 배포 없음.
- 검증: node --check, 시작·종료·전 구간 GPS 누락·연속 GPS 테스트, 12/30 세션 7 GPS 공백 검출. Dev 브라우저에서 세션 9 HUD 보완 76점, 02:10의 11.5 km/h 재확인.

---

## 2026-12-31 00:27 KST · Codex 리플레이 세션 9 속도 그래프 보정

- 12/30 세션 9 (00000054)에서 GPS route 126개 중 98.402초(1.9 km/h)~174.502초(22.7 km/h) 사이에 76.100초 공백. Prod 브라우저에서 같은 공백을 SVG polyline 하나가 직선으로 연결하는 현상 재현.
- HUD는 영상 세그먼트별 20Hz 속도 프레임(a[1])을 별도로 사용해 해당 구간 데이터가 존재. GPS 공백의 수집·필터링 원인은 미확정.
- Dev에서 5초 초과 GPS 공백을 분리하고, 기존 영상 시간 정렬을 적용한 HUD 실측값을 초당 한 점씩 공백에만 청록색으로 표시. 두 기록 모두 없으면 빈 구간 및 계기판 — 유지.
- 변경 파일: ha_dev/preview/app.js, index.html (20261231-trace2). 세션 9의 HUD JSON 4개를 인증 Dev 아카이브 /config/sunnypilot_arteon_data/archive/hud/에 원본 보존 복사. WSL deploy_dev.sh 사용. Git 커밋, Prod 배포 및 HA Core 재시작 없음.
- 검증: node --check, 9개 세션의 원래 GPS 표본·최고속 유지 확인, 세션 9 실제 HUD 자료 테스트. Dev 브라우저에서 GPS 선 75점/51점, HUD 보완선 76점, 02:10 탐색 시 11.5 km/h 확인.
- 다음: 사용자 Dev 확인 후 승인 시 Prod의 app.js/index.html에 동일 로직 적용. Prod는 세션 9 HUD 파일을 이미 보유.

---

## 2026-12-31 00:17 KST · Codex 아테온 운영 3D 반영

- 사용자 승인 후 HA Prod에 3D DPR 상한 2, ID.4 카메라 회전 및 주행 효과, 원판·자동 회전 버튼 제거 반영. 운영용 app.js/index.html의 기존 데이터 및 환경 분기 유지.
- 변경 파일: ha_prod/preview/{vehicle.js,app.js,index.html,v4.css}. 라이브 운영 초기 확인 중 재로딩 뒤 프레임 공백이 보여 초기 렌더링 순서와 버퍼 유지 설정을 보완한 뒤 Dev 검증 후 Dev/Prod 모두 20261231-drive2 반영. Dev 보완 파일은 vehicle.js, app.js, index.html.
- 검증: node --check, WSL deploy_dev.sh/deploy_prod.sh 성공. Dev 78 km/h 주행 시뮬레이션. 운영 사이드바 Arteon의 실제 경로 /arteon-dev-offline-test/0에서 /local/sunnypilot_arteon/preview/?mode=live 계열 iframe, 새 버전, 새로고침 후 주차 3D 표시 및 드래그 회전 확인. 실차 주행은 미검증.
- 공용 작업공간의 HA 프런트엔드는 Git 작업 트리에 속하지 않아 커밋 없음. HA Core 재시작 없이 정적 파일만 배포.

---

## 2026-12-31 00:08 KST · Codex 아테온 Dev ID.4 주행 애니메이션

- 참고: helico717/carrot-ha의 tools/vehicle3d/viewer.src.js (main 563224c13244a49003a9079083acf2c24a6f8919).
- 주행 시 ID.4의 후방 사선 13° 카메라 시점과 전환 감쇠 적용. 아테온 GLB의 -Z 방향에 맞춰 시점·차선 이동·바퀴 방향 조정.
- 기존 도로판과 연속 발광선을 점선으로 교체. 수동 회색, openpilot 초록색 및 주행 시작·정차 시 페이드. 속도 보간, 바퀴 회전과 미세 차체 롤 적용.
- 변경 파일: ha_dev/preview/vehicle.js, app.js, index.html. 캐시버스터 20261231-drive1. WSL deploy_dev.sh로 HA Dev 정적 파일 배포. Git 커밋 및 Prod 배포 없음.
- 검증: node --check 2개 통과. HA Dev 78 km/h 시뮬레이션에서 후방 카메라·회색 점선·OP ON 초록 점선·주차 복귀 확인. 390×844 브라우저 뷰포트에서 주행 화면 확인. 실차 주행은 미검증.
- 다음: 사용자 Dev 검토 및 승인 후 Prod 적용.

---

## 2026-12-31 00:01 KST · Codex 아테온 Dev 차량 3D 개선

- 참고: HA 사이드바 ID.4 (/i-d4/0)의 내 차 화면, https://github.com/helico717/carrot-ha (main 563224c13244a49003a9079083acf2c24a6f8919), tools/vehicle3d/viewer.src.js.
- 원인·수정: 아테온 DPR 상한 1.35 → 2, 기존 차체 즉시 회전을 ID.4와 같은 카메라 목표 추종 감쇠(4.2/s, 수평 .006·수직 .005 rad/px)로 변경. 드래그·핀치·휠·더블클릭 초기화 지원. 원판 및 자동 회전 버튼 제거. 기존 아테온 GLB(27,374,700 bytes), 조명·도어·주행 연출 사용.
- 변경 파일: ha_dev/preview/vehicle.js, app.js, index.html, v4.css. 캐시버스터 20261230-orbit1. HA Dev 정적 파일만 WSL deploy_dev.sh로 반영. Git 커밋 및 Prod 배포 없음.
- 검증: node --check 2개 통과. HA Dev 데스크톱에서 3D 로딩·마우스 드래그 및 원판/버튼 제거 확인. 390×844 브라우저 뷰포트에서 차량 배치와 초기화 확인. 실제 고DPR 모바일·터치 핀치는 미검증.
- 다음: 사용자 Dev 검토 후 승인 시 Prod 프런트엔드의 대응 파일에 반영.

---

## 2026-12-30 23:49 KST · Codex 공용 작업공간 인수인계 확인

- 확인 문서: AGENTS.md, DEV_LOG.md, CODEX_HANDOFF.md, CODEX_START_PROMPT.txt, UNMAPPED_CAM_PLAN.md.
- 문서 기준: 콤마4 james-speedcam의 2b86897은 장치 git pull 및 py_compile 완료, 재부팅 후 MAX HUD 실주행 검증 대기. HA Dev/Prod의 로드뷰·단속지도 관련 모듈은 ?v=20261230-ai6 배포 기록 확인.
- 최신 작업일지는 HD 클립을 수동 북마크 ±30초, 자동 급감속 ±12초로 기록함. 이전 설계서의 10초 표기 및 인수인계서 4.1의 동일 파일 목록은 최신 작업일지와 차이가 있어 관련 변경 전 실제 파일 확인 필요. Dev assist-stats.js의 Prod 통계 읽기 참조는 일지에 남아 있음.
- 변경 파일: DEV_LOG.md. 문서 검토만 수행. 장치/HA 접속, Git 반영, 배포, 재부팅 및 실주행 검증은 수행하지 않음.
- 후속 작업 시 Git 커밋과 장치 적용 여부, HA Dev/Prod 변경·배포, 콤마4 SSH 직접 작업, 검증 결과 및 남은 작업을 작업별로 기록.

---

## 2026-12-30 (오후~밤) · Antigravity 작업 일지

### 6. 콤마4 고정식/구간식 카메라 `MAX` 목표 속도 HUD 표시 수정 및 콤마4 반영 (23:05~23:44)
- **원인 분석**:
  - `openpilot/selfdrive/ui/mici/onroad/hud_renderer.py`의 `_draw_set_speed()`가 `longitudinalPlanSP.longitudinalPlanSource == speedLimitAssist`이고 `vTarget < set_speed - 0.5 m/s`일 때만 `MAX` 박스에 카메라 목표 속도를 표시하고 있었음.
  - 이로 인해 **고정식 카메라** 감속 중 `sccVision`(커브)/`sccMap`/가속 오버라이드/확인 대기 상태가 끼어들면 `MAX` 목표 속도가 화면에서 숨겨졌음.
- **수정 내용**:
  - `hud_renderer.py`에 `_read_kr_cam_target_ms()` 추가: `/dev/shm/kr_speedcam_target.json`을 0.2초 주기로 직접 읽어 `ts < 3.0s`이고 `0 < target_ms < set_speed * KPH_TO_MS - 0.2`이면 주행 소스와 무관하게 고정식·신호·스쿨존·구간단속 모두 `MAX` 목표 속도를 유지 표시(카메라 통과 후 SHM 파일 해제 시 자동 소멸, HA `show_hud_target` 설정 준수).
- **배포/검증**:
  - 로컬 WSL `python3 -m py_compile` 통과 → GitHub `limkwon2/sunnypilot` `james-speedcam` 푸시 (`2b86897`).
  - HA 내부 콤마4 원격 터미널에서 `git pull origin james-speedcam` (`Fast-forward 25f5f5d..2b86897`) 및 `PY_COMPILE_OK` 확인 완료. (재부팅 후 UI 반영)

### 5. 영상 리플레이 모달에 로드뷰 & 네이버 지도 원큐 버튼 추가 (23:03~23:06)
- **수정 파일**: `ha_dev/preview/unmapped_cam.js`, `ha_prod/preview/unmapped_cam.js`, `ha_dev/preview/app.js`, `ha_dev/preview/sim.js`, `ha_prod/preview/app.js` (`?v=20261230-ai6`)
- **구현 내용**:
  - 네이버 지도 웹은 좌표만으로 거리뷰를 바로 여는 공식 URL 파라미터를 지원하지 않아 **두 버튼을 병렬 배치**:
    1. `🛣 로드뷰 바로가기 (카카오)`: `https://map.kakao.com/link/roadview/{lat},{lon}` (원클릭 360° 로드뷰)
    2. `🗺 네이버 지도 열기`: `https://map.naver.com/p/search/{lat},{lon}?c=17.00,0,0,0,dh`
  - AI 후보 검토 모달에서는 영상 재생/일시정지/스크럽 시 현재 프레임 GPS에 맞춰 두 링크가 실시간 갱신되며, 커스텀 카메라 모달 및 전국 단속지도 마커 팝업에도 추가.
- **배포/검증**: `node --check` 통과, HA Dev & Prod 배포 완료.

### 4. 운영서버(Prod) 전국 단속지도 적용 & Dev ↔ Prod 데이터/DB 전수 격리 (22:45~22:57)
- **Prod 전국 과속 단속카메라 지도**:
  - Prod `여정` 탭 버튼을 `🗺 단속지도`로 변경하고, Dev와 동일하게 **전국 34,523건 + 노란 도로 추종 구간단속선 608개(`kr_section_paths.json`) + `📍 AI 후보` + `⭐ 내 커스텀` + `⬇ 커스텀 JSON`** 전체 표시 (`unmapped_cam.js` `openCustomCamsModal` 업그레이드).
- **Dev ↔ Prod 전수조사 및 격리 내역**:
  - `unmapped_cam.js`: `IS_DEV` 기반 분리 — Dev(`sp_custom_cams_dev_v1`, `sp_dismissed_cands_dev_v1`, `./dev_cam_candidates.json`) vs Prod(`sp_custom_cams_prod_v1`, `sp_dismissed_cands_prod_v1`, `./prod_cam_candidates.json`). Prod에 잘못 올라갔던 `dev_cam_candidates.json` 삭제.
  - `ha_dev/preview/consumables.js`: 운영 `/api/sunnypilot_arteon/consumables` GET/POST 경로 제거 및 `sp_consumables_cfg_dev_v1` 로컬 전용 키로 분리.
  - `ha_dev/preview/app.js`: 12/30 테스트 데이터가 운영 API를 호출하지 않도록 Dev 전용 정적 스냅샷 `dev_trips_2026-12-30.json` (9세션, 1.2 MB) 연결.
  - `replay-speedcam.js` (Dev & Prod): `CAMS_P2_URL`을 `./kr_speedcams_sim_p2.json?v=20261230-p2v6`로 통일·격리 배포.
  - `speedcam.js`: 기존 `env=dev` / `env=prod` 및 `sp_speedcam_cfg_dev_v1` / `sp_speedcam_cfg_v1` 격리 유지 확인.
  - 참고: `assist-stats.js`는 쓰기 없이 읽기 전용으로 운영 `assist_summary.json` / `day_insights.json` 참조 중.

### 3. VW MQB(아테온) vs MEB(ID.4) 옆차선 레이더 정보 조사 (22:30)
- `opendbc_repo/opendbc/car/volkswagen/radar_interface.py` 및 `values.py` 확인 결과, 옆차선 차량 거리·속도를 6트랙(`Same/Left/Right ×2`)으로 제공하는 `MEB_Distance_01`은 **MEB 플랫폼 전용(`Bus.radar`)**임.
- 아테온(MQB)은 `radarUnavailable = True`이며 비전 기반 `leadOne`/`leadTwo` + 불리언 `leftBlindspot`/`rightBlindspot`만 로깅됨을 검증.

### 2. 미등록 카메라 AI 자동 판독 파이프라인 & 콤마4 HD `fcamera` 업로더 구축 (21:10~22:25)
- **API 키 발급 및 레지스트리**: Google AI Studio 무료 등급(`gemini-3.1-flash-lite`) API 키 발급(`arteon-speedcam-vision`, 프로젝트 `carbide-server-445111-g1`) 및 모든 프로젝트 API 키를 `C:\Users\james\Documents\API_Keys\api_keys_registry.txt`에 통합 저장.
- **AI 판독 & 백필**: 12/30 북마크/급감속 클립 6건 분석 → 실제 카메라 5건(50/100/100/100 + 무북마크 자동감지 80 km/h) 검출, 오탐 1건(BM #5) 정확히 제외.
- **콤마4 업로더 개조 (`/data/sunnypilot-collector/sunnypilot_uploader.py`)**:
  - 수동 북마크 `±30s`(60초), 자동 `vCruise` 급감속 `±12s`(24초) 구간 인접 세그먼트 `ffmpeg concat` → 고화질 `_hd.mp4` 업로드 (일일 15건 쿼터, `nice -n 19`).
  - HA 수신기 `/share/CarrotJournalBackup/sunnypilot_arteon/sunnypilot_receiver.py` (포트 8100)에 `fcamera_hd.mp4` → `_hd.mp4` 저장 활성화(HA Core 재시작 없음).
- **리플레이 검토 모달 (`unmapped_cam.js`)**: 최상단 모달(`z-index: 20000`), HD/qcam 전환, 통과 속도 배지, 영상 일시정지/스크럽 시 `track_pts` 1Hz GPS 보간 핀 실시간 이동, 전체화면 모드(`⛶ 전체화면` / `✕ 전체화면 나가기`), 수용/불수용 저장 구현 및 Dev 브라우저 QA 통과.

### 1. 12/30 실주행 북마크 6건 정밀 분석 & 전국 v3 단속 DB 패치 (20:40~21:05)
- 12/30 주행 세션 `00000051`·`00000052`의 `userBookmark` 6건 전수 분석(`C:\Users\james\.gemini\antigravity\scratch\kr-speedcam-patch\patch_db.py`):
  - **BM #4, #5, #6**: DB 빌더의 구간단속 m↔km 단위 오류(`len > 50` 82건), 시·종점 역전(`sec=1→2` 17건, `2→1` 3건), 시점 누락(`0→1` 73건), 종점 누락(`0→2` 73건) 수정 및 **구간 페어 +264쌍 추가(226 → 490쌍)**.
  - **BM #1, #2, #3**: 2026-11-23 공공DB 미등재 신규 카메라 확인.
- 패치된 `kr_speedcams_sim_p2.json` HA Dev/Prod 배포 및 콤마4 `/data/sunnypilot-collector/kr_speedcams_v2.sqlite3` 업데이트 완료 (`SHA-256: 286e6dc4...`, `MODE=v3`, `PAIR_CAMS=897`).

---

## 2026-12-26 ~ 2026-12-30 (오전/초저녁) · 이전 누적 완료 내역 요약
- 상세 명세는 `CODEX_HANDOFF.md` 3절 참고:
  - 차계부 & 주유 자동화 (`refuel_auto.py`, 결제금액/최근접 주유소 단가 계산, 전국 주유소 검색)
  - 한국 과속단속 v3 (OSM 사전 맵매칭) + v1 자동 폴백 (`kr_speedcam.py`)
  - 리플레이 HUD 오버레이 & 단일 마스터 클럭 (`alignClock`)
  - 5탭 UI 개편, ID.4 스타일 단속설정 팝오버, 3D 차량 5연타 Dev↔Prod 전환, 창문 20% 썬팅, 모바일 두 손가락 지도 & HA 앱 안전영역 보정
  - Dev 전용 3-Way 시뮬레이터 + 608개 도로 추종 노란 구간단속선
  - *(확정 보류)* 테슬라 FSD 3D 주행 UI는 미적용 확정 (`arteon-driving-ui-concepts`, `arteon-fsd-replay-proto` 보관만 유지)
