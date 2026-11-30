# 전사 소명 반영 확인 표시

`InsightPage → InsightTrackingSummary`는 저장된 `detail.track`의 현재 판정·계획 차이 계산·예정월 변경 근거를 표시한다. API 요청과 AI 실행, 분류·소명·업무 저장 동작은 추가하지 않는다. 기존 `insight-source.js`가 `track` 전체를 전달하므로 별도 응답 변환은 필요하지 않다.

상단은 **현재 확인 상태 → 현재까지 확인된 반영 → 남은 계획 차이** 순서로 읽는다. `detail.status=WAITING`이고 `track.balance.progress=PARTIAL`이면 ‘확인 대기’와 ‘일부만 반영됨’을 함께 보여 준다. 이미 감소한 차이가 있어도 새 대상 월은 확정 전일 수 있으므로 두 상태를 하나로 합치지 않는다. `PARTIAL`, `REFLECTED` 등의 판정은 서버 값을 표시하며 브라우저가 금액으로 다시 판단하지 않는다.

금액은 `balance.scope=ITEM_PLAN_VARIANCE_REFERENCE`인 경우에만 사용한다. `remainingGapWon`은 **남은 계획 차이**, `offsetGapWon`은 **확인된 차이 감소분**이다. 서버의 `scopeNote`와 거래별 정산 잔액·확정 회수액이 아니라는 설명을 기본 펼침 상태로 표시한다. `formatRoundedMoney`로 억원 소수 둘째 자리까지 표시만 반올림하고 원금액은 title에 보존한다. null·잘못된 값은 확인 자료 없음이며 실제 0원과 구분한다.

`originClaim.targetMonth`는 최초 예정월, `claim.targetMonth`는 현재 예정월이다. `targetMonthChanges`의 실제 변경 전후 월·회신 월·소명 ID·인용 원문은 ‘예정월 변경 근거’에서 확인한다. 이전 응답에 `originClaim`이 없다면 ‘이전 기록 없음’으로 표시하며 현재 값을 최초 값으로 복사하지 않는다. 최초 원문 인용은 `originClaim.quote`를 우선하고 이전 계약만 `claim.quote`로 표시한다.

월별 표의 `track.months[]`에는 금액·차이·누계·확정 상태가 있으며 당시 실행의 추적 판정 snapshot은 없다. 따라서 표는 확정·미확정·자료 없음만 표시한다. 과거 10월의 일부 반영, 11월의 확인 대기 같은 실행별 판정을 현재 누계에서 역산하지 않는다. 표 제목도 실제 조회 범위에 맞게 ‘조직·항목 월별 추이’로 표시하며 한 조직의 차이를 전사 합계로 부르지 않는다.

| 함수 | 호출과 역할 |
| --- | --- |
| `InsightTrackingSummary.currentStatus` | detail의 현재 status를 우선하여 한국어 판정과 표시 색상 선택 |
| `currentBalance` | 계약된 조직·항목 계획 차이 범위만 지표로 선택 |
| `currentChanges` | 서버의 예정월 변경 이력만 선택 |
| `money` | 원금액을 재계산하지 않고 억원 표시로 반올림; 결측은 확인 자료 없음 |
| `exactTitle` | 십진 문자열의 정밀 원금액 표시 |

`insight-tracking-summary.test.js`는 실제 SFC를 메모리 SSR로 렌더링한다. 확인 대기+일부 반영 병기, 최초/현재 예정월과 인용 이스케이프, 실제 0원과 결측, 이전 계약·미지원 범위, 큰 십진 금액 정밀도를 검사한다. 기존 금액 서식·인사이트 지연 조회 회귀도 함께 통과했다. 실제 RDS 실행·브라우저 연결 확인은 별도 검증이다.

## 최신 인사이트 화면과 통합

PR #137의 상태 필터·근거 타임라인·화면 내부 스크롤은 유지한다. 기본 **진행 중** 목록은 확인 대기·일부만 반영·미반영을 보여 주며, `REFLECTED/NORMALIZED` 이력은 **반영 완료** 필터에서 별도로 연다. 월간 시트에서 완료 건 ID를 지정하면 완료 필터를 선택한 뒤 해당 상세를 연다. 빈 필터에서는 이전 상세와 진행 중인 상세 응답을 해제한다.

상태와 금액 판단은 저장된 서버 결과에 한정한다. 이전 프론트의 월별 차이 `Number` 합산, 누계로 추정한 거래 반영·미반영 및 지연 개월 표시는 사용하지 않는다. 현재 상태·남은 계획 차이는 `InsightTrackingSummary`의 서버 `balance`로 표시하며 월별 표는 자료의 확정 상태만 표시한다. 표의 원금액은 십진 문자열로 유지하고 표시만 억원 둘째 자리로 반올림한다.

근거 타임라인은 같은 조직·같은 전체 원문·같은 분류인 실제 중복만 묶는다. 서로 다른 조직이 같은 마지막 문장을 썼거나 앞 문장의 원인이 다른 경우에는 별도 근거로 남긴다. 모든 소명 ID와 월별 원문을 유지하며 `RELATED`를 동일 거래로 확정하지 않는다.

| 함수 | 호출과 역할 |
|---|---|
| `insightStage`, `filteredInsightSignals` | 저장 판정 → 업무 상태 묶음·진행 목록 또는 완료 이력. 숫자로 판정하거나 이력 삭제 없음 |
| `selectedInsightSignal` | 표시 목록·기존 ID → 목록 안의 선택 또는 null. 빈 필터에 이전 상세를 남기지 않음 |
| `insightMonthState` | 월별 자료 상태 → 확정·미확정·자료 없음. 과거 월 반영 판정 재구성 없음 |
| `groupInsightEvidence` | 원문 근거 → 조직·전체 문장·분류를 보존한 main/related 묶음·모든 근거 ID |
| `InsightPage.clearDetail/openSignal/load/dispose` | 현재 선택·기간의 요청 세대만 표시. 필터·기간 변경 또는 이탈 후 늦은 응답 폐기 |
| `pickFilter/openPendingSignal` | 사용자 필터·다른 화면의 지정 ID → 같은 목록 안의 상세; 완료 ID는 완료 필터로 연결 |
| `lit/ym/ymFull/countOf/amount/amountTitle` | 저장 분류·연월·건수·원금액의 표시만 변환. 금액 계산·추적 판정 없음 |

통합 후 `npm run test:prototype` 289개, `npm run check:prototype` 15개 화면, `npm run build` 422개 모듈을 통과했다. 신규 순수 회귀 5개는 완료 이력 접근·빈 필터 선택 해제·월별 판정 비추정·조직/원문 분리·중복 근거 ID 보존을 검사한다. 통합 후 실제 API·DB·브라우저 검증은 이 검사에 포함하지 않는다.
