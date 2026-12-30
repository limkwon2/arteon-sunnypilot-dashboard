# 미등록 단속카메라 자동 탐지 + fcamera HD + Gemini Vision + 수동 매핑 운영 반영 설계서

- **작성일**: 2026-12-30
- **목적**: 개발서버(`arteon-dev`) 및 콤마4 실차에서 검증된 전체 아키텍처를 추후 **운영서버(`arteon`)**에 그대로 반영하기 위한 기준 문서.

---

## 1. 전체 End-to-End 아키텍처
1. **콤마4 (`sunnypilot_uploader.py`) — 비침습 HD 클립 선별 업로드**
   - 기존 업로더가 세그먼트별 `rlog`를 파싱할 때 추가 수집 없이 아래 2가지 트리거만 확인:
     - **Track A**: `userBookmark` 이벤트 발생 세그먼트
     - **Track B**: `vCruise` 15 km/h 이상 급하향 후 60초 내 원복 (속도 ≥ 65 km/h)
   - 콤마4 로컬 `kr_speedcams_v2.sqlite3`로 반경 550m 내 등록 카메라 유무를 즉시 조회 → **미등록 구간일 때만** 진행
   - `nice -n 19` + `ffmpeg -threads 2`로 해당 `fcamera.hevc`에서 **핵심 10초 구간만 H.264(`1280x800` 또는 `1928x1208`, CRF 24, `faststart`) `.mp4`(약 3~5 MB)**로 컷팅
   - 일일 상한 가드: **하루 최대 15건 (~60~75 MB/일)** → LTE(셀룰러) 상시 업로드 가능
   - 기존 HA 업로드 API(`/api/sunnypilot_arteon/upload`)로 `<route8>_<seg>_hd.mp4` 업로드 → **HA 백엔드 수정/재시작 불필요**

2. **HA 라즈베리파이 4 — Gemini 3.1 Flash Lite 자동 판독**
   - API 키: `C:\Users\james\Documents\API_Keys\api_keys_registry.txt` (`arteon-speedcam-vision`, `gemini-3.1-flash-lite` 무료 티어)
   - `ffmpeg` 없이 **클립 `.mp4` 자체**를 `inline_data (video/mp4)`로 Gemini에 전송 (건당 3~7초, 라베파4 CPU 부하 0%)
   - 응답 JSON: `{has_camera, pass_sec, limit_kph, cam_kind, confidence, reason}`
   - `has_camera: false`는 자동 폐기, `true`인 건만 `pass_sec` 기준 **실제 통과 GPS 좌표·방위각·통과 속도(`pass_spd_kph`)**를 자동 역산해 후보 목록에 저장

3. **프런트엔드 검수 UX (`unmapped_cam.js` — Dev & Prod 100% 동일 모듈)**
   - **여정 탭 지도(`#atlas`)**: 해당 날짜 주행 경로 위 주황색 펄스 마커(`AI 50/80/100`) + 상단 `📸 AI 미등록 (N)` + `🗺 단속지도` 버튼
   - **전국 OSM 단속·커스텀 지도(`openAllCamsModal`)**: `📍 AI 후보 (N)` + `⭐ 내 커스텀 (M)` + `⬇ 커스텀 JSON` 칩
   - **최상단 모달(`z-index: 20000`)**:
     - `_hd.mp4` 존재 시 자동 HD 재생(`HD` 배지 + `HD / qcam` 전환 토글), 미존재 시 `qcam` 폴백
     - `🚗 통과 속도 XX.X km/h` 배지 표시
     - Gemini 판독 근거 + 신뢰도 + 속도 칩(`30~110`) + 단속 종류(`고정식/신호/구간시점/종점`)
     - 핀 드래그 위치 미세조정 + **`[✓ 수용 · DB 저장]`** / **`[✕ 불수용 (무시)]`**

4. **추후 운영 반영 시 남은 1가지 (HA 백엔드 영구 저장 API)**
   - 현재 개발서버 테스트 단계에서는 HA Core 재시작을 피하기 위해 수동 매핑 저장을 브라우저 `localStorage` + `JSON 내려받기`로 동작.
   - 운영 최종 반영 시 HA `/config/custom_components/sunnypilot_arteon/__init__.py`에 `/api/sunnypilot_arteon/custom_cams` (GET/POST → `/config/sunnypilot_arteon_data/custom_cams.json` 저장 + `kr_speedcams_v2.sqlite3` 자동 병합)만 추가하면 완전 자동화 완료.
