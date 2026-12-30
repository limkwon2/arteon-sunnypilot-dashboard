# Arteon × SunnyPilot × Home Assistant 프로젝트 작업 규칙 (Antigravity ↔ Codex 공용)

이 폴더(`C:\Users\james\.gemini\antigravity\scratch\arteon-codex-handoff`)는 **아테온(2019 VW MQB) + comma 4(sunnypilot) + Home Assistant 대시보드** 프로젝트의 단일 기준 작업공간(Workspace)입니다.
Antigravity에서 토큰 소진 시 Codex로, 또는 Codex에서 Antigravity로 넘어와도 맥락이 끊기지 않도록 아래 규칙을 반드시 따르세요.

## 1. 세션 시작 시 필수 확인
1. `DEV_LOG.md`의 최신 기록과 `[현재 상태 / 미완료 TODO]`를 먼저 읽습니다.
2. 전체 아키텍처, 파일 맵, API, 배포 스크립트 확인이 필요하면 `CODEX_HANDOFF.md`를 읽습니다.
3. HA 라이브 파일이 바뀌었을 가능성이 있으면 `wsl bash scripts/pull_from_ha.sh`로 동기화 여부를 확인합니다.

## 2. 세션/작업 종료 시 필수 기록 (`DEV_LOG.md` 업데이트)
- **모든 유의미한 코드 수정·배포·콤마4 반영·분석이 끝나면 반드시 `DEV_LOG.md` 최상단(또는 최신 날짜 섹션)에 일지를 추가**합니다.
- 기록 항목:
  - 일시 (`YYYY-MM-DD HH:MM KST`) & 작업 주체 (`Antigravity` 또는 `Codex`)
  - 작업 요약 및 원인/결과
  - 수정한 파일 경로 (`ha_dev/`, `ha_prod/`, `comma4` GitHub 커밋 해시 등)
  - 배포/검증 여부 (`node --check`, `py_compile`, 브라우저 확인, 콤마4 `git pull` 등)
  - 다음 세션에 넘길 TODO / 주의사항

## 3. 절대 준수 안전·운영 규칙
1. **Home Assistant Core 무단 재시작 절대 금지**:
   - `/config/www/...` 정적 파일(`.html`, `.js`, `.css`, `.json`) 배포만으로는 HA Core 재시작이 불필요합니다.
   - `/config/custom_components/sunnypilot_arteon/*.py` 수정이 필요할 때는 **반드시 사용자 사전 승인** 후 진행하세요.
   - 단, `/share/CarrotJournalBackup/sunnypilot_arteon/sunnypilot_receiver.py`는 포트 8100 독립 데몬이므로 HA Core 재시작 없이 단독 재기동 가능합니다.
2. **Dev 먼저 검증 → 사용자 컨펌 후 Prod 반영**:
   - 모든 프런트엔드 변경은 `ha_dev/preview/` → `scripts/deploy_dev.sh`로 개발서버에 먼저 반영·검증한 뒤, 사용자 확인 후 `ha_prod/preview/` → `scripts/deploy_prod.sh`로 반영합니다.
3. **Dev ↔ Prod 데이터·DB·키 완전 격리 유지**:
   - Dev(`/arteon_card/`, `/arteon-dev/`)와 Prod(`/sunnypilot_arteon/`, `/arteon/`)가 같은 설정/DB/`localStorage`/주행 데이터를 읽고 쓰지 않도록 유지하세요.
   - `localStorage` 키: Dev는 `*_dev_v1`, Prod는 `*_prod_v1` 또는 `*_v1` 분리.
   - `speedcam.js`는 `env=dev` / `env=prod`, `unmapped_cam.js`는 `IS_DEV` 분기, `ha_dev/preview/consumables.js`는 로컬 전용 키(`sp_consumables_cfg_dev_v1`) 사용.
4. **캐시버스터(`?v=...`) 갱신**:
   - `.js` / `.css` 수정 시 `index.html`, `app.js`, `sim.js` 등의 import/script `?v=` 쿼리 문자열을 반드시 올립니다.
5. **HA SSH 접속은 반드시 WSL 사용**:
   - Windows OpenSSH는 `Corrupted MAC on input` 오류가 발생하므로 `scripts/*.sh` 또는 `wsl bash` + `/tmp/.k`를 사용합니다.
6. **HA 변경분 GitHub 반영 (`limkwon2/arteon-sunnypilot-dashboard`)**:
   - 본 작업공간 폴더 자체에는 `.git`이 없으므로, HA 프런트엔드/백엔드 수정 후에는 반드시 `limkwon2/arteon-sunnypilot-dashboard` 저장소에 동기화해 커밋·푸시합니다 (`preview/` ← `ha_prod/preview/`, `ha_dev/preview/` ← `ha_dev/preview/`, `ha_cards/`, `ha_component/`, `DEV_LOG.md`, `CODEX_HANDOFF.md`, `AGENTS.md`).
   - Windows에 `git`이 없고 `gh`만 있으므로, PowerShell에서 `$tok = (gh auth token).Trim()`으로 토큰을 얻어 WSL `git clone` → 파일 복사 → `git commit` & `git push`를 수행하면 됩니다.
7. **API 키 보관 위치**:
   - 모든 API 키(Google AI Studio Gemini, Kakao REST/Navi, Open-Meteo, HA DuckDNS)는 `C:\Users\james\Documents\API_Keys\api_keys_registry.txt`에 정리되어 있습니다. 코드에 평문으로 커밋하지 마세요.
