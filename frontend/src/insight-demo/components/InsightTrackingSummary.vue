<script setup>
import { computed } from 'vue'
import { formatMoney, formatRoundedMoney } from '../../lib/decimal-display.js'

const props = defineProps({ track: { type: Object, required: true }, status: { type: String, default: '' } })
const STATUS = {
  PARTIAL: { label: '일부만 반영됨', tone: 'wait' }, WAITING: { label: '확인 대기', tone: 'wait' },
  REFLECTED: { label: '반영 확인', tone: 'ok' }, NORMALIZED: { label: '정상화 확인', tone: 'ok' },
  NOT_REFLECTED: { label: '반영 안 됨', tone: 'bad' }, NOT_NORMALIZED: { label: '정상화 안 됨', tone: 'bad' },
  OPPOSITE_OBSERVED: { label: '반대 방향 관찰 · 확인 필요', tone: 'wait' }, NEEDS_REVIEW: { label: '확인 필요', tone: 'wait' },
}
const PROGRESS = { PARTIAL: '일부만 반영됨', REFLECTED: '반영 확인', UNREFLECTED: '반영 미확인', UNVERIFIED: '확인 자료 부족' }

/** 서버의 현재 추적 판정만 표시하고 누계 금액으로 상태를 다시 판정하지 않는다.
 * Args: 없음. Returns: 상태 문구·표시 색상. Raises: 없음. Side Effects: 없음.
 */
function currentStatus() { return STATUS[props.status || props.track.status] || { label: '확인 필요', tone: 'mute' } }
const status = computed(currentStatus)
/** 계약된 조직·항목 계획 차이 계산만 잔여 차이 지표로 사용한다.
 * Args: 없음. Returns: 범위가 확인된 계산 또는 null. Raises: 없음. Side Effects: 없음.
 */
function currentBalance() { return props.track.balance?.scope === 'ITEM_PLAN_VARIANCE_REFERENCE' ? props.track.balance : null }
const balance = computed(currentBalance)
/** 서버가 보존한 대상 월 변경 이력만 순서대로 선택한다.
 * Args: 없음. Returns: 원문 변경 이력. Raises: 없음. Side Effects: 날짜·회신·변경 사실 생성 없음.
 */
function currentChanges() { return Array.isArray(props.track.targetMonthChanges) ? props.track.targetMonthChanges : [] }
const changes = computed(currentChanges)
/** 서버 원금액을 계산 없이 억원 소수 둘째 자리로 표시한다.
 * Args: value 원 단위 십진 문자열. Returns: 금액 문구 또는 확인 자료 없음. Raises: 없음. Side Effects: 원금액 변경 없음.
 */
function money(value) { const formatted = formatRoundedMoney(value, 'HUNDRED_MILLION', 2); return formatted === '—' ? '확인 자료 없음' : `${formatted}억 원` }
/** 표시 반올림 전 원 단위 값을 마우스 설명에 보존한다.
 * Args: value 원 단위 십진 문자열. Returns: 원금액 또는 자료 없음. Raises: 없음. Side Effects: 없음.
 */
function exactTitle(value) { const formatted = formatMoney(value, 'KRW'); return formatted === '—' ? '자료 없음' : `원금액 ${formatted}원` }
</script>

<template>
  <section class="tracking-summary" aria-label="소명 반영 확인 현황">
    <div class="tracking-summary__main">
      <div class="tracking-summary__state">
        <span class="tracking-summary__label">현재 확인 상태</span>
        <strong :class="`tracking-summary__status is-${status.tone}`">{{ status.label }}</strong>
        <p v-if="balance">현재까지 확인된 반영: <b>{{ PROGRESS[balance.progress] || '확인 필요' }}</b></p>
        <p v-if="track.statusReason" class="tracking-summary__reason">{{ track.statusReason }}</p>
      </div>
      <div class="tracking-summary__remaining">
        <span class="tracking-summary__label">남은 계획 차이</span>
        <strong :title="exactTitle(balance?.remainingGapWon)">{{ money(balance?.remainingGapWon) }}</strong>
        <span v-if="balance?.offsetGapWon != null" :title="exactTitle(balance.offsetGapWon)">확인된 차이 감소분 {{ money(balance.offsetGapWon) }}</span>
        <span v-else>차이 감소분은 아직 확인하지 못했습니다.</span>
      </div>
    </div>
    <dl class="tracking-summary__targets">
      <div><dt>소명 기준월</dt><dd>{{ track.claim?.baseMonth || '미확인' }}</dd></div>
      <div><dt>최초 예정월</dt><dd>{{ track.originClaim?.targetMonth || '이전 기록 없음' }}</dd></div>
      <div><dt>현재 예정월</dt><dd>{{ track.claim?.targetMonth || '미확인' }}</dd></div>
    </dl>
    <p class="tracking-summary__scope">{{ balance ? balance.scopeNote || '조직·항목 전체의 계획 차이를 사용한 참고 계산입니다.' : '잔여 차이를 계산한 결과가 없습니다. 월별 원문과 확인 상태를 검토해 주세요.' }}</p>
    <p v-if="balance" class="tracking-summary__scope">금액은 계획 차이의 참고 계산이며 거래별 정산 잔액이나 확정 회수액이 아닙니다.</p>
    <details v-if="changes.length" class="tracking-summary__changes">
      <summary>예정월 변경 근거 {{ changes.length }}건</summary>
      <ol><li v-for="(change, index) in changes" :key="`${change.explanationId}-${index}`">
        <strong>{{ change.previousTargetMonth }} → {{ change.targetMonth }}</strong>
        <span>{{ change.sourceMonth }} 회신 · 소명 {{ change.explanationId }}</span>
        <p>“{{ change.quote }}”</p>
      </li></ol>
    </details>
  </section>
</template>

<style scoped>
.tracking-summary{border-top:2px solid #365740;border-bottom:1px solid #dce5dd;padding:20px 0;color:var(--text)}
.tracking-summary__main{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(220px,1fr);gap:24px}
.tracking-summary__label{display:block;font-size:12px;font-weight:600;color:var(--muted);margin-bottom:7px}
.tracking-summary__status,.tracking-summary__remaining>strong{display:block;font-size:27px;line-height:1.35;letter-spacing:-.04em;font-weight:750;overflow-wrap:anywhere}
.tracking-summary__status.is-ok{color:#326146}.tracking-summary__status.is-wait{color:#8a5c23}.tracking-summary__status.is-bad{color:#9d4e43}
.tracking-summary__state>p{font-size:13px;line-height:1.7;margin:9px 0 0}.tracking-summary__reason{color:var(--muted)}
.tracking-summary__remaining{border-left:1px solid #dce5dd;padding-left:24px;min-width:0}.tracking-summary__remaining>strong{font-variant-numeric:tabular-nums;color:#243c2c}.tracking-summary__remaining>span:last-child{display:block;font-size:12px;color:var(--muted);margin-top:9px}
.tracking-summary__targets{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin:20px 0 12px;padding-top:15px;border-top:1px solid #e8ede8}.tracking-summary__targets dt{font-size:12px;color:var(--muted)}.tracking-summary__targets dd{font-size:15px;font-weight:650;margin:4px 0 0}
.tracking-summary__scope{font-size:12px;line-height:1.7;color:var(--muted);margin:5px 0 0;overflow-wrap:anywhere}
.tracking-summary__changes{font-size:13px;margin-top:14px}.tracking-summary__changes summary{cursor:pointer;font-weight:600}.tracking-summary__changes ol{padding-left:20px;margin-bottom:0}.tracking-summary__changes li{padding:10px 0}.tracking-summary__changes li>strong,.tracking-summary__changes li>span{display:block}.tracking-summary__changes li>span{font-size:12px;color:var(--muted);margin-top:3px}.tracking-summary__changes p{line-height:1.7;margin:6px 0 0;white-space:pre-line;overflow-wrap:anywhere}
@media(max-width:600px){.tracking-summary__main{grid-template-columns:1fr;gap:18px}.tracking-summary__remaining{border-left:0;border-top:1px solid #e8ede8;padding:16px 0 0}.tracking-summary__status,.tracking-summary__remaining>strong{font-size:25px}.tracking-summary__targets{gap:9px}.tracking-summary__targets dd{font-size:13px}}
</style>
