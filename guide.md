# SunnyPilot · Arteon R-Line 로컬 프리뷰

브라우저에서 http://127.0.0.1:18348/ 을 엽니다. PC 재시작 후에는 start.cmd를 실행하고 창을 유지합니다. Node.js와 기존 E 드라이브 자료가 필요합니다. 로컬 서버는 GET과 HEAD만 허용합니다. 동영상 탐색을 위해 HTTP Range를 지원합니다. 기존 빌더와 HA는 실행하지 않습니다.

## 원본 구조와 새 화면의 대응

| 원본 | 확인한 데이터와 처리 | 프리뷰 |
|---|---|---|
| web/sunnypilot-arteon-card.js | live/state.json의 values, live/trips.json 배열을 별도 HA 어댑터에 연결합니다. 변동 시각과 진단 전용 키를 분리하고 같은 값이면 렌더를 생략합니다. 연결 표시에는 원본 상태를 씁니다. | 차량의 연결 상태와 진단값은 모의 상태로 분리했습니다. 실제 네트워크 연결은 없습니다. |
| web/arteon-dev-offline-card.js | 별도 카드가 일별 주행과 이벤트, 미디어 인덱스를 읽습니다. 내연기관 예시값, 주차 좌표 인덱스, 재생 배속 및 구간 탐색을 제공합니다. | 여정과 리플레이가 같은 세션을 공유합니다. 연비, DPF 이력 등은 오프라인 카드 예시입니다. 주차 전압과 전압 그래프는 디자인용 모의 값입니다. |
| scripts/build_arteon_dev_offline.py | 외부 프런트엔드 복제, Git 과거 버전 추출, 원본 카드 다시 쓰기, 리소스 복사 및 문자열 패치를 수행합니다. | 이 빌더를 실행하지 않고 새 프런트엔드에 로컬 라이브러리만 포함했습니다. |
| server/sunnypilot_receiver.py | 인증된 telemetry, trip, segment 업로드를 처리합니다. SQLite WAL로 latest_state, telemetry_log, trips를 보관하며 세그먼트는 별도 저장합니다. 기본 90초 내 수신 여부로 온라인 상태를 정하고 최신 50건을 observed_at과 data로 내보냅니다. | 수신기 실행, DB 접속, 업로드 없이 E 드라이브 원본을 읽습니다. 원격 터미널의 subscribe, acquire, input, release는 실제 호출하지 않습니다. |
| web/models/arteon_rline_v7.glb | 479개 노드에 MONTEVIDEO 20 휠 4개, 안팎 도어와 트렁크, DRL 및 후미등 재질이 있습니다. | 기존 캔버스에서 회전과 발광만 갱신합니다. 주차 상태에서 변경이 없으면 렌더링을 생략합니다. |

## 기록과 동기화

- 2026년 12월 19일의 8개 세션을 시간순으로 표시합니다. 합계 335.2 km입니다. 주행 보조 비율은 assist.assistDurationS를 세션 전체 시간으로 나눈 값입니다. 기어 분포는 표본 수 기준입니다.
- today-trips.json에서 route와 session_telemetry의 길이와 속도가 대응합니다. GPS timestamp를 기준으로 연속 값을 선형 보간합니다. 앞뒤 GPS가 없는 구간에서는 가까운 끝값을 유지합니다. 첫 세션의 첫 GPS는 출발 약 230초 뒤입니다.
- legacy/outputs/media/index.js의 starts와 parts가 334개 일반 주행 MP4의 기준입니다. HUD를 합성한 동영상 파일을 사용하지 않습니다.
- today-events.json의 566개 이벤트 모두 sec를 120으로 나눈 나머지가 61초 이하입니다. 60초 구간이 두 번 누적된 것으로 추정해 floor(sec/120)번 영상 시작 시각에 나머지를 더했습니다. 목록에서는 보정 시간을 표시하며 마우스를 올리면 원본 초를 확인할 수 있습니다. 점프는 2초 전부터 시작합니다. 개별 이벤트의 프레임 일치 여부는 검증되지 않았습니다.
- 세션 DPF 값은 원본에 없어 빈칸으로 두었습니다. 진단의 DPF는 모의 값입니다. 진단 화면은 실차 고장 코드 판독이나 정비 판단에 사용할 수 없습니다.
- 차량의 여정 카드, 여정 지도, 리플레이는 OpenStreetMap 배경 타일을 자동 요청합니다. 인터넷이 필요하며 타일 좌표로 대략적인 지역이 전달됩니다. 네이버 지도와 카카오맵 링크는 누를 때 도착 좌표를 전달합니다.

## 점검 순서

1. 차량에서 드래그, 확대, 시점 초기화를 확인합니다. 주차 중 버튼으로 주행을 전환하고 도어 잠김 버튼에서 각 패널과 연결 모드를 바꿉니다.
2. 여정에서 경로, 세션 목록, 최종 주차를 번갈아 선택합니다. 도착지 버튼으로 해당 지점을 확대합니다.
3. 주행 리플레이에서 HUD 켜짐을 눌러 카메라 원본과 비교합니다. 배속, 10초 이동과 이벤트 필터를 확인합니다.
4. 인사이트에서 주행 집계와 예시 연비를 구분합니다. 진단에서 모의 주행 전환 후 터미널의 status, sensors, clear, exit를 확인합니다.

## 두 번째 디자인 시안

- 차량에서 주차 중을 누르면 주행 시뮬레이션이 시작됩니다. OP OFF를 누르면 OP ON으로 바뀌고 차선이 초록색으로 바뀝니다. 운행과 보조 상태는 로컬에서만 변경됩니다. 실제 차량 제어와 연동되지 않습니다.
- 보조 주행 전환은 모의 상태입니다. 도로는 외부 지도 데이터 없이 WebGL 공간에 그립니다. 트랙의 진행 속도와 휠의 회전량은 동일한 축척을 사용합니다.
- 메뉴의 유리 표시가 세로와 가로 방향으로 이동합니다. OS의 동작 줄이기 설정을 켜면 메뉴 이동과 화면 전환 애니메이션을 건너뜁니다.
- 리플레이의 속도 그래프에서 시점을 누르거나 그래프를 선택하고 좌우 방향키로 10초씩 이동할 수 있습니다. 상세 센서에서 온도와 부하 등을 확인합니다.
- 인사이트의 거리와 시간 전환 및 세션 선택을 지원합니다. 진단에서는 모의 차량 상태를 먼저 확인하고 각 장치 항목을 펼쳐 볼 수 있습니다.

### 시각 자료 및 라이선스

- [sunnypilot 공식 심볼](https://github.com/sunnypilot/sunnypilot/blob/master/openpilot/sunnypilot/selfdrive/assets/logo.png) — 흰색 원본을 라이트 모드에서 CSS로 파란색 처리했습니다. 워드마크는 Pretendard 소문자 조판입니다.
- [Home Assistant 공식 심볼](https://www.home-assistant.io/images/favicon-192x192.png) — 두 서비스의 결합을 설명하는 개인용 표기입니다.
- [VW 2019 로고](https://commons.wikimedia.org/wiki/File:Volkswagen_logo_2019.svg) — Volkswagen.
- [Volkswagen R 심볼](https://commons.wikimedia.org/wiki/File:Volkswagen_R_brand_logo.png)에 기울인 LINE 글자를 조합한 프리뷰용 2D 배지입니다.
- [Liquid Glass Nav](https://github.com/dev-okazawa/liquid-glass-nav) — Okazawa, MIT. 바닐라 JS 선택 표시 위치 계산과 누름 반응을 응용했습니다. 사본은 preview/glass-license.txt에 있습니다.
- [Studio Small 08](https://polyhaven.com/a/studio_small_08) — Poly Haven 스튜디오 HDRI. 프리뷰에 내장되어 실행 시 외부 다운로드가 없습니다.


## 차량과 전시대

- 기본 날씨는 모의 비입니다. 날씨를 누르면 눈과 맑음으로 바뀝니다. 옆의 자동 버튼은 한국 시각 06시부터 18시 전까지를 낮으로 설정하며, 누르면 낮과 밤을 직접 고를 수 있습니다.
- 승인 후 Gemini에 전달할 기상 연동 요구사항으로 차량의 최근 유효 GPS를 기준으로 한 현지 날씨, 일출·일몰과 현지 시간대, 비·눈·맑음 전환, 위치 또는 관측 갱신 실패 시 마지막 갱신 시각과 데이터 없음 표시를 기록합니다. 현재 기상 데이터를 요청하거나 전송하지 않습니다.
- 첫 로드 시 셰이더 준비가 끝나면 차량이 진입합니다. 기기의 동작 줄이기 설정으로 생략됩니다. 원본 V7은 그대로 유지하고 프리뷰에서는 내부 부품을 줄인 경량 사본을 사용합니다.
- 주차 중 회전을 누르면 차량과 전시대가 함께 돌아갑니다. 좌우로 드래그하면 자동 회전이 멈추고 손으로 돌릴 수 있습니다. 마지막 버튼은 원래 시점으로 돌아갑니다.

## Onroad HUD

- WSL Ubuntu-24.04의 sunnypilot-replay a5e55a4 표준 Onroad, 기본 openpilot 렌더러와 mici를 참고했습니다. 2160×1080 기준의 속도·MAX·경로·알림에 mici 조향 휠을 조합했습니다. 내장된 원본 아이콘과 Inter를 사용합니다. 원본 qcamera의 화면비와 브라우저 글꼴 렌더링으로 네이티브와 차이가 있습니다.
- 주행 리플레이 카드에서 세션 7의 02분 03초로 이동합니다. HUD 버튼으로 원본 영상과 비교할 수 있습니다. 중앙 속도는 계기 속도 우선이며 하단 주행 속도는 vEgo입니다. MAX는 크루즈 설정값입니다. 영상은 재인코딩하지 않으며 브라우저가 지원하면 requestVideoFrameCallback으로 동기화합니다.
- 8개 세션 334개 구간의 396,218개 표본을 frames에 저장했습니다. 384,950개 표본에 경로와 보정이 모두 있습니다. 표시 위치는 카메라 투영과 로그 표본 간격에 따른 오차가 있을 수 있습니다. 보정이나 모델이 없으면 경로를 생략합니다.
- 수집기는 qlog에서 시간과 차량 상태를 가져옵니다. modelV2가 없을 때만 같은 디렉터리의 rlog에서 카메라 프레임 번호가 맞는 모델을 보완합니다. 기존 17개 열 다음에 version 2 객체를 붙입니다. 새 형식에서 경로 높이는 원시 z값에 렌더링 시 카메라 높이를 더합니다. 구형 오프라인 JS는 기존 높이를 유지하고 누락된 상세 상태는 표시가 제한됩니다. 프리뷰 서버는 확장 구간이 없을 때 기존 JS와 cluster.json을 읽습니다.
- 로컬 백업의 web/sunnypilot-hud-overlay.js와 collector/sunnypilot_uploader.py에 대응하는 사본은 integration에 있습니다. 업로더 실행, 기존 업로드 재처리, HA 반영은 하지 않았습니다. 향후 실기 적용 전 rlog 처리 부하와 HUD 전송량, 모듈 캐시 버전 및 아래 고지의 표시 여부를 확인합니다.

This project uses software from Haibin Wen and SUNNYPILOT LLC and is licensed under a custom license requiring permission for use.

This software is licensed under a custom license requiring permission for use.

라이선스 원문은 integration/sunnypilot-hud-overlay.js 앞부분에 포함했습니다.
