# crowfoot v2.0 Clean-room 아키텍처 및 실행 계획

- 상태: planning
- 토픽: `erd-viewer`
- 작성: 2026-12-21
- 작업 표면: `v2/packages/{schema,erd-engine,erd-viewer,cli}` (v1과 완전 격리)

## 1. 배경 및 오너 확정 방향

v1(`1.x`)은 Liam ERD 포크 기반(`@xyflow/react` + DOM 테이블 + SVG 엣지 + `html-to-image`)으로 출발해 100+ 테이블 / 1,000+ 컬럼 / 200+ FK 규모에서 DOM·리렌더·측정·PNG Export의 구조적 천장에 도달했다.

v2.0은 아래 **3가지 오너 확정 방향**에 따라 **완전 Clean-room**으로 재구축한다.

1. **완전 Clean-room (핵심 포맷)**: 뷰어·엔진·UI뿐 아니라 `postgres`/`tbls`/`json` 파서·IR·디파서·CLI까지 100% 신규 작성해 Liam ERD(ROUTE06, Inc.) 유래 코드와 Apache-2.0 `NOTICE` 귀속을 최종적으로 완전히 제거한다.
2. **스키마 Diff 1급 기능화**: CLI `--baseline` 옵션과 함께 테이블·컬럼·인덱스·제약조건 Diff를 `erd-engine` 렌더링, `erd-viewer` 필터/토글, CLI 파이프라인의 1급 기능으로 설계한다.
3. **핵심 입력 포맷 3종 집중**: `postgres`, `tbls`, `json`에 집중하고 `schemarb`, `drizzle`, `prisma`(및 `prism.wasm`·`removeImportWasi` 빌드 우회)를 v2.0에서 제거한다.

> **Clean-room 작성 원칙**: `v2/` 하위의 모든 코드는 기존 `frontend/packages/*` 소스에서 복사·번안하지 않고 처음부터 새로 설계·작성한다. 기존 v1 문서는 오직 사용자 데이터 하위 호환 계약(`schema.json`, `layout.json`, `groups.json`, `memos.json`, URL 쿼리 파라미터) 확인 용도로만 참조한다.

---

## 2. Clean-room 패키지 구조 및 경계

v2 전환 기간 동안 `v2/` 독립 워크스페이스(`v2/pnpm-workspace.yaml`)에서 개발하여 v1 빌드·테스트·배포에 일절 영향을 주지 않으며, Milestone 4 완료 시점에 루트 패키지로 승격한다.

```text
v2/
├── pnpm-workspace.yaml
└── packages/
    ├── schema/                 # [Node & Browser 공용, React/DOM 무의존]
    │   ├── ir/                 #   Schema IR (valibot), 정규화 및 인플레이스 편집 연산
    │   ├── diff/               #   순수 도메인 Diff 엔진 (fast-json-patch 미사용)
    │   ├── parser/             #   postgres (libpg_query WASM), tbls (JSON), json (IR 직렬화)
    │   ├── deparser/           #   postgresql, mysql, yaml DDL 출력
    │   └── layout-contract/    #   layout.json / groups.json / memos.json / diff.json 스키마 + 치수 상수 SSOT
    │
    ├── erd-engine/             # [순수 TypeScript Canvas2D 엔진, React/DOM 프레임워크 무의존]
    │   ├── types.ts            #   ErdTable, ErdColumn, ErdRelation, ErdGroup, ErdMemo, ErdDiffState, ErdCamera, LodTier
    │   ├── geometry.ts         #   결정적 치수 계산(measureText 캐시), O(1) 컬럼 포트 좌표, 파생 그룹 AABB
    │   ├── spatial.ts          #   STR R-tree Spatial Index (뷰포트 컬링, O(log N) 히트테스트, Partial 박스 선택)
    │   ├── camera.ts           #   팬/커서 앵커 줌/트랙패드 핀치/fitView Tween/좌표 변환
    │   ├── markers.ts          #   순수 Canvas2D 기하 크로우즈풋 마커 (zero-or-one, one, zero-or-many)
    │   ├── renderer.ts         #   HiDPI 2-Layer Canvas2D (Scene + Overlay), OffscreenCanvas 카드 캐시, 3단계 LOD
    │   ├── exporter.ts         #   네이티브 OffscreenCanvas PNG Exporter (whole / viewport / selection)
    │   ├── layout/             #   ELK Web Worker 래퍼(전량 핀 시 스킵) + settleOverlaps
    │   ├── interaction/        #   Pointer/Wheel/Keyboard 제스처 머신 + 인메모리 Command History(Undo/Redo)
    │   └── adapters/           #   v1 호환 schema.json / layout.json / groups.json / memos.json / diff.json 로더
    │
    ├── erd-viewer/             # [경량 React UI 셸]
    │   ├── theme/              #   자체 디자인 토큰 (CSS 변수 & Canvas 팔레트 SSOT)
    │   ├── primitives/         #   최소 접근성 UI (Dialog, Dropdown, Popover, 단일 Root Tooltip, Toast)
    │   ├── shell/              #   AppBar, 가상화 LeftPane(접힘 시 언마운트), Toolbar, TableDetailDrawer,
    │   │                       #   CommandPalette, DiffToolbar, SelectionHud, ContextMenu
    │   ├── overlays/           #   편집 중 활성 Memo 1개 전용 <textarea> DOM 오버레이
    │   └── url-sync/           #   경량 자체 URL 인코더/디코더 (nuqs·next 간접 의존 제거)
    │
    └── cli/                    # [npm 배포 패키지 `crowfoot` v2.0]
        ├── commands/           #   erd build(--baseline 포함), erd plan, erd arrange(--check), erd from-link, init
        └── site/               #   Vite 정적 사이트 엔트리 (erd-viewer 마운트)
```

### 패키지 의존 방향 (비순환 DAG)

```text
schema  ◀──  erd-engine  ◀──  erd-viewer  ◀──  cli
  ▲                                             │
  └─────────────────────────────────────────────┘
```

- `erd-engine`은 React, CSS Modules, 외부 그래프 라이브러리에 일절 의존하지 않는다(런타임 외부 의존성 0개 목표).
- `schema/layout-contract`가 테이블 폭·헤더 높이·컬럼 행 높이·그룹 패딩 상수의 **단일 진실 공급원(SSOT)** 역할을 하므로, `erd-engine` 렌더링 치수와 `cli erd arrange --check` 겹침 검사가 영구히 일치한다.

---

## 3. 1급 스키마 Diff 설계

### 3.1 CLI 및 정적 산출물 계약

```bash
# 일반 빌드 (기존과 동일)
crowfoot erd build --input schema.sql --format postgres --output-dir dist

# Diff 포함 빌드 (v2.0 신규)
crowfoot erd build \
  --input current/schema.sql \
  --baseline previous/schema.sql \
  --format postgres \
  --output-dir dist
```

- `--baseline <path|url>`은 `--input`과 동일한 포맷(또는 `--baseline-format`으로 별도 지정)으로 파싱한다. 마이그레이션 폴더 glob도 동일하게 지원한다.
- 산출물:
  - `dist/schema.json`: 현재(`--input`) 스키마 본체 + `meta` (기존 호환 유지).
  - `dist/diff.json`: `--baseline`이 주어졌을 때만 생성. 뷰어는 `./diff.json`을 선택적으로 fetch(404 시 Diff UI 비활성화)하므로, Diff 없는 일반 빌드의 `schema.json` 크기와 로드 속도에 영향이 없다.
- `--json` 리포트 출력에 `diffSummary: { tablesAdded, tablesRemoved, tablesModified, columnsChanged, relationsChanged }`를 포함해 CI 코멘트·품질 게이트에서 즉시 소비할 수 있게 한다.

### 3.2 순수 도메인 IR Diff 모델 (`fast-json-patch` 미사용)

JSON Patch 기반 Diff는 배열 순서 변동·키 경로 파싱·렌더러 매핑이 취약하다. v2.0은 도메인 엔티티에 직접 대응하는 결정적 Diff 스키마를 사용한다.

```ts
export type DiffKind = 'added' | 'removed' | 'modified'

export type ColumnFieldChange = {
  field: 'type' | 'notNull' | 'default' | 'comment' | 'check'
  before: string | number | boolean | null
  after: string | number | boolean | null
}

export type ColumnDiff =
  | { kind: 'added'; columnName: string; after: ColumnSnapshot }
  | { kind: 'removed'; columnName: string; before: ColumnSnapshot }
  | { kind: 'modified'; columnName: string; changes: ColumnFieldChange[] }

export type ConstraintDiff =
  | { kind: 'added'; name: string; constraintType: 'PRIMARY KEY' | 'FOREIGN KEY' | 'UNIQUE' | 'CHECK'; summary: string }
  | { kind: 'removed'; name: string; constraintType: 'PRIMARY KEY' | 'FOREIGN KEY' | 'UNIQUE' | 'CHECK'; summary: string }
  | { kind: 'modified'; name: string; constraintType: 'PRIMARY KEY' | 'FOREIGN KEY' | 'UNIQUE' | 'CHECK'; before: string; after: string }

export type IndexDiff =
  | { kind: 'added'; name: string; columns: string[]; unique: boolean }
  | { kind: 'removed'; name: string; columns: string[]; unique: boolean }
  | { kind: 'modified'; name: string; before: string; after: string }

export type TableDiff = {
  kind: DiffKind
  tableName: string
  commentChange?: { before: string | null; after: string | null }
  columns: Record<string, ColumnDiff>
  constraints: ConstraintDiff[]
  indexes: IndexDiff[]
  /** removed 테이블을 캔버스에 고스트 카드로 그리기 위한 baseline 스냅샷 */
  removedTableSnapshot?: TableSnapshot
}

export type RelationDiff = {
  kind: 'added' | 'removed'
  relationId: string
  sourceTable: string
  sourceColumn: string
  targetTable: string
  targetColumn: string
  cardinality: 'ONE_TO_ONE' | 'ONE_TO_MANY' | 'MANY_TO_ONE'
}

export type SchemaDiffDocument = {
  version: 2
  baselineSources: { path: string; sha256: string }[]
  currentSources: { path: string; sha256: string }[]
  summary: {
    tablesAdded: number
    tablesRemoved: number
    tablesModified: number
    columnsAdded: number
    columnsRemoved: number
    columnsModified: number
    relationsAdded: number
    relationsRemoved: number
  }
  tables: Record<string, TableDiff>
  relations: Record<string, RelationDiff>
}
```

- **삭제된 테이블 처리**: `removedTableSnapshot`을 `diff.json`에 포함해, Diff 표시가 켜졌을 때 삭제된 테이블도 캔버스에 반투명 점선 고스트 카드(배치: `layout.json`에 좌표가 있으면 해당 위치, 없으면 연관 테이블 인근)로 렌더링한다.
- **삭제된 컬럼 처리**: `modified` 테이블 내에 `kind: 'removed'` 컬럼 행을 취소선과 적색 틴트로 병기해 스키마 변경의 맥락을 카드 안에서 즉시 파악할 수 있게 한다.

### 3.3 Canvas2D Diff 렌더링 및 UX

| 대상 | `added` | `removed` | `modified` |
|---|---|---|---|
| **테이블 카드** | 녹색(`#22C55E`) 2px 테두리 + 헤더 우측 `+` 배지 | 적색(`#EF4444`) 1.5px 점선 테두리 + 반투명(`0.75`) + `−` 배지 | 앰버(`#F59E0B`) 2px 테두리 + `~` 배지 |
| **컬럼 행** | 연녹색 행 배경 틴트 + 좌측 3px 녹색 바 | 연적색 행 배경 틴트 + 취소선 + 좌측 3px 적색 바 | 연앰버 행 배경 틴트 + 변경 속성 요약(예: `int → bigint`, `NULL → NOT NULL`) |
| **FK 관계 엣지** | 녹색 1.5px 실선 + 녹색 크로우즈풋 마커 | 적색 1.5px 점선(`[6, 4]`) + 적색 마커 | 기존 유지 (끝점 컬럼 변경 시 앰버 강조) |
| **줌아웃 LOD** | `table-name` 칩에 `+`/`−`/`~` 색 도트 유지 | `group-only` 그룹 칩에도 내부 변경 테이블 수 배지(`Δ 3`) 표시 | 전체 조감에서도 변경 영역 즉시 식별 가능 |

- **Diff 필터 / 토글 UX**:
  - 툴바에 Diff 모드 스위치(`Off` / `Overlay` / `Changed Only`) 제공, URL 파라미터 `?diff=off|overlay|only` 동기화.
  - `Changed Only` 선택 시 변경된 테이블 + 직접 연결된 1-hop 이웃만 표시(배치는 유지, `fitView`로 변경 영역 프레이밍).
  - 사이드바(`LeftPane`)에 `Changed only` 필터 토글 및 테이블명 우측 `+`/`−`/`~` 상태 칩 표시.

---

## 4. 하위 호환 계약 vs v2.0 Breaking 변경표

### 4.1 하위 호환 유지 (User Data & CI Contract)

| 계약 | 상세 명세 |
|---|---|
| `schema.json` | v1 포맷(`tables`, `enums`, `extensions`, `meta`)을 v2 어댑터가 무손실 로드 |
| `layout.json` | `{ [tableName]: { x: number, y: number, color?: ViewColorKey } }` 완전 호환 |
| `groups.json` | `[{ id, name, tableNames, color? }]` 완전 호환 |
| `memos.json` | `[{ id, text, x, y, width, height, fontSize?, color? }]` 완전 호환 |
| URL 파라미터 | `?active=`, `?show=all\|table\|key`, `?hidden=`, `?showgroups=on\|off`, `?edit=1`, `?positions=`, `?colors=`, `?memos=`, `?groups=`, `?schemaedits=`, `?base=` 호환 + 신규 `?focus=table:depth`, `?diff=off\|overlay\|only` |
| CLI 핵심 명령 | `crowfoot erd build`, `erd plan`, `erd arrange`, `erd from-link`, `init` 명령 구조 유지 |
| 정적 배포 | 상대 경로 에셋 + HTTP `./schema.json` 로드 + `serve.json` 유지 |

### 4.2 v2.0 Breaking Changes (구조 단순화 및 유산 제거)

| 항목 | v1 동작 | v2.0 변경 | 이득 |
|---|---|---|---|
| **입력 포맷** | `postgres`, `schemarb`, `prisma`, `drizzle`, `tbls`, `liam` | **`postgres`, `tbls`, `json`** 3종으로 집중 | `@ruby/prism`(`prism.wasm`·`removeImportWasi`), `@swc/core`, `@prisma/internals` 대형 의존성 제거, Clean-room 공수 60% 단축 |
| **고아 테이블 좌표계** | `non-related-table-group` `parentId` 상대좌표 | **전 테이블 평탄 월드 좌표** (배경 영역만 파생 렌더) | 4곳에 흩어져 있던 부모 오프셋 보정 로직·좌표 점프 버그 영구 제거 |
| **선택 모델** | `LeftPane` + React Flow + `selectedGroupId` 3중 분열 | `erd-engine` 단일 `SelectionState` | 선택 불일치 제거, 다중 선택/그룹 작업 일관화 |
| **Undo / Redo** | `window.history.back()` + `nuqs` 매 키스트로크 URL 쓰기 | **인메모리 Command History Stack** + 디바운스 URL 공유 동기화 | `nuqs`(+`next` 124MB 간접 의존) 제거, 드래그·메모 타이핑 시 URL 압축 병목 소멸 |
| **미사용 유산** | `nextjs/`, `gtm/`, `liam:*`/`erdkit:*` 스토리지 키, `route06/actions` | **완전 삭제** | 번들·의존성·보안 표면 최소화 |
| **패키지 외부 API** | `@crowfoot/erd-core`가 React Flow 타입 재export | 내부 전용 도메인 타입(`@crowfoot/erd-engine`), 외부 배포는 `crowfoot` CLI 중심 | 엔진 내부 구현 자유도 확보 |

---

## 5. Milestone 0~4 세부 실행 계획 (Clean-room 전체 로드맵)

| 마일스톤 | 핵심 범위 | 예상 공수 | 완료 검증 게이트 |
|---|---|---|---|
| **M0: 벤치마크 & `erd-engine` PoC** *(이번 작업)* | • v2.0 Clean-room 스펙 확정<br>• 150/300 테이블(+Diff) 결정적 합성 픽스처<br>• 순수 TS `erd-engine` 코어(Geometry, R-tree, Camera, 2-Layer HiDPI Canvas2D, 3단계 LOD, Diff 렌더, Native PNG Export)<br>• Vite 인터랙티브 PoC + 단위 테스트 + 실측 벤치마크 | **1주** | • 단위 테스트 전 통과 & `tsc --noEmit` 0 errors<br>• 300 테이블 전체 조감 팬/줌 **≥ 55fps**, 호버 **< 4ms**, PNG Export **< 1s** |
| **M1: Clean-room `schema` + Diff + 핵심 파서** | • `v2/packages/schema` 신규 작성:<br>  - IR (`valibot`) + `layout-contract` 치수 SSOT<br>  - 순수 도메인 Diff 엔진 (`diffSchemas`)<br>  - `postgres` 파서 (`pg-query-emscripten` + 마이그레이션 리플레이 + `unparsed` 보고)<br>  - `tbls` 파서 + `json` 로더<br>  - `postgresql`/`mysql`/`yaml` 디파서 | **3~4주** | • PG DDL 회귀 스위트(복합 PK/FK, ALTER/DROP/RENAME, `DO $$`, 배열/ENUM, 마이그레이션 리플레이) 통과<br>• `demo/schema.sql` 및 사내 Core/DMS DDL 파싱 결과 v1과 테이블·컬럼·FK 100% 일치 확인 |
| **M2: 읽기 전용 `erd-viewer` + Diff UI** | • `erd-viewer` 경량 셸(자체 CSS 토큰, 최소 UI 프리미티브)<br>• 가상화 `LeftPane`(접힘 시 언마운트) + Diff 필터<br>• `Toolbar`(LOD/ShowMode/Diff/Zoom/FitView/TidyUp) + `CommandPalette` + `TableDetailDrawer`<br>• Focus Mode(`?focus=table:depth`) + `RelatedTables` 경량 캔버스<br>• `elkjs` Web Worker + 전량 핀 시 ELK 스킵 | **2주** | • 300 테이블 실브라우저 TTI **< 1.5s**, 60fps 탐색<br>• Diff Overlay / Changed Only / Off 전환 정상<br>• 기존 `demo/{schema,layout,groups,memos}.json` 무수정 로드 |
| **M3: 편집 모드 · Undo/Redo · Clean-room CLI** | • 편집 인터랙션(다중/Partial 박스 선택, 테이블·메모·그룹 라벨 드래그, 메모 8방향 리사이즈 + 활성 1개 `<textarea>` 오버레이, FK 연결, 컨텍스트 메뉴)<br>• 인메모리 Undo/Redo + 디바운스 URL 동기화 + `TableEditor` + `settleOverlaps`<br>• `v2/packages/cli` 신규 작성(`erd build --baseline`, `erd plan`, `erd arrange --check`, `erd from-link`, `init`) | **2.5~3주** | • `erd from-link` ↔ 브라우저 URL 왕복 무손실<br>• `erd arrange --check`와 캔버스 치수 0px 오차<br>• 한글 IME 메모 입력 및 줌/팬 오버레이 정렬 검증 |
| **M4: v1 제거 · Clean-room 법적 감사 · v2.0 릴리스** | • `frontend/packages/*` (v1) 및 `route06/actions` 워크플로 제거, `v2/packages/*` 루트 승격<br>• Clean-room 전수 감사: upstream 유래 파일 **0건**, `@xyflow/react`/`html-to-image`/`nuqs`/`@ruby/prism`/`@swc/core`/`@prisma/internals` 0건<br>• 자체 `LICENSE`(프로젝트 정책에 따른 저작권) 정리 및 ROUTE06 `NOTICE` 제거 검증<br>• v1 vs v2 최종 벤치마크 리포트 + `v2.0.0` 릴리스 | **1주** | • 전 패키지 lint/tsc/test/build 통과<br>• `npm pack --dry-run` 번들 검증 및 150/300 테이블 최종 E2E 통과<br>• Clean-room 감사 체크리스트 100% 충족 |

> **총 예상 공수 (M0~M4 전체)**: 약 **9.5~11주** (시니어 1인 기준, M0 완료 후 M1(파서)과 M2(뷰어)는 `schema` 계약 고정 하에 병렬 진행 가능하여 실제 리드타임은 **6~7주**까지 단축 가능).
