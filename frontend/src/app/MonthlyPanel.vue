<script setup>
import SubmissionGapSettings from './SubmissionGapSettings.vue'
import {submissionGapCriteria} from './submission-gap-criteria.js'
import vTableViewport from './table-viewport.js'
import copy from './copy-text.js'
import PButton from 'primevue/button'
import PCheckbox from 'primevue/checkbox'
import PColumn from 'primevue/column'
import PDataTable from 'primevue/datatable'
import PInputText from 'primevue/inputtext'
import PSelect from 'primevue/select'
import PTag from 'primevue/tag'
import PTextarea from 'primevue/textarea'
import {calculatorStages,calculatorStageCounts,matchesCalculatorStage,canSelectForReview,calculatorStage,defaultCalculatorStage} from './calculator-stages.js'
import {versionLabel,dateTime as tableDateTime} from './presentation.js'
import {revealOrganization} from './reveal-organization.js'
import {calculatorConditionsSnapshot,calculatorConditionsError,convertMinimumUnit} from './calculator-conditions.js'
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { useAppStore } from './live-store.js'
import { useHelperScreenContext } from './helper-context.js'
import { helperTarget, helperTargetFresh, settleHelperTarget } from './helper-target.js'
import { valuesFor, seoulPeriod, seoulDeadline } from './domain.js'
import { samePeriod } from './monthly-period.js'
import { formatMoney } from '../lib/decimal-display.js'
import './monthly.css'
import './organization-tables.css'
import LiveReviewDetail from './LiveReviewDetail.vue'
import AiGapStrip from '../insight/components/AiGapStrip.vue'
import { useMonthlyMarks } from '../insight/source/use-insight.js'
import LiveGapTable from './LiveGapTable.vue'
import { sum, subtract, percent, compare } from './exact-money.js'
import {monthlyOrganizationStatus} from './monthly-progress.js'
import {matchesCalculatorConditions} from './calculator-values.js'

const panelElement=ref(null),actionBarElement=ref(null),actionBarStyle=ref({}),actionBarHeight=ref(130)
let actionBarObserver
function alignActionBar(){
  if(!panelElement.value||!actionBarElement.value)return
  const rect=panelElement.value.getBoundingClientRect()
  actionBarStyle.value={left:Math.max(8,rect.left)+'px',width:Math.min(rect.width,window.innerWidth-16)+'px'}
  actionBarHeight.value=actionBarElement.value.getBoundingClientRect().height
  const resultTable=panelElement.value.querySelector('.live-gap-table')
  if(resultTable){
    const available=window.innerHeight-resultTable.getBoundingClientRect().top-actionBarHeight.value-24
    panelElement.value.style.setProperty('--gap-result-max-height',Math.max(132,Math.min(720,available))+'px')
  }
}
watch([panelElement,actionBarElement],()=>{
  actionBarObserver?.disconnect()
  if(!panelElement.value||!actionBarElement.value)return
  actionBarObserver=new ResizeObserver(alignActionBar)
  actionBarObserver.observe(panelElement.value);actionBarObserver.observe(actionBarElement.value)
  alignActionBar()
},{flush:'post'})
onMounted(()=>window.addEventListener('resize',alignActionBar))
onBeforeUnmount(()=>{actionBarObserver?.disconnect();window.removeEventListener('resize',alignActionBar)})
const props = defineProps({ page: String })
const emit = defineEmits(['navigate'])
const store = useAppStore()
// 달력의 이번 달과 처리 중인 마감 월을 분리한다(#130). 화면의 연·월은 store가 연 요청의 기간이다.
const today = seoulPeriod(), { month } = today
const shown = computed(() => store.monthlyShown || today)
const expandedOrg = ref(null), replyLoading = ref(null)
// Keep each organization's applied comparison across menu navigation and component remounts.
const session = computed(() => store.monthlySession(store.activeOrg))
const sessionField = key => computed({ get: () => session.value[key], set: value => { session.value[key] = value } })
const draft = sessionField('draft'), applied = sessionField('applied'), selection = sessionField('selection'), stage = sessionField('stage'), search = sessionField('search'), sort = sessionField('sort'), unit = sessionField('unit')
const columnWidths = sessionField('columnWidths')
const minimumUnit = computed({ get: () => session.value.minimumUnit === 'HUNDRED_MILLION' ? 'HUNDRED_MILLION' : 'THOUSAND', set: value => { session.value.minimumUnit = value } })
// draft.minimum is always KRW; toggling only changes the input's display unit.
const amountUnitLabel = computed(() => unit.value === 'HUNDRED_MILLION' ? '억원' : '천원')
const minimumInput = computed({ get: () => convertMinimumUnit(draft.value.minimum,'KRW',minimumUnit.value), set: value => { draft.value.minimum = convertMinimumUnit(value,minimumUnit.value,'KRW') } })
const conditionError = ref(''), feedback = ref('')
const reviewComments = ref({})
const criteriaError = computed(() => calculatorConditionsError(draft.value))
let criteriaToastId
watch([() => props.page, () => draft.value.rateEnabled, () => draft.value.amountEnabled], ([page,rateEnabled,amountEnabled]) => {
  if (page==='calculator' && !rateEnabled && !amountEnabled) { store.notify(calculatorConditionsError(draft.value),'error'); criteriaToastId=store.toast?.id }
  else if(criteriaToastId) { store.dismissToast(criteriaToastId); criteriaToastId=null }
}, {immediate:true})
const activeCell = sessionField('activeCell'), detailSource = sessionField('detailSource'), dockOpen = ref(false), requestMessage = ref('차이 원인과 영향 기간, 거래별 산출 근거를 확인해 주세요.'), requestDue = ref(''), requestError = ref('')
const requestRecipients = computed(() => store.organizations.filter(o => !store.monthlyRequest || !o.monthlyRequested))
const recipientIds = ref(requestRecipients.value.map(o => o.id)), bulkDue = ref(''), bulkMessage = ref(`${month}월 실적 및 추정을 월간 시트 양식에 작성해 회신해 주세요.`), bulkError = ref('')
const bulkCriteria=ref({rateEnabled:true,rate:'5',amountEnabled:true,minimum:'10000000'})
const bulkCriteriaError=computed(()=>store.monthlyRequest?'':calculatorConditionsError(bulkCriteria.value))
const sentGapCriteriaLabel=computed(()=>{
 const request=store.monthlyRequest?.request
 if(!request)return ''
 const criteria=request.gapCriteria
 if(!criteria)return '차이율 — · 차이 금액 —'
 const parts=[]
 if(criteria.percentEnabled)parts.push(`±${criteria.percent}%`)
 if(criteria.amountEnabled)parts.push(`${formatMoney(convertMinimumUnit(criteria.amount,'KRW','HUNDRED_MILLION'))}억원`)
 return parts.join(' · ')
})
const currentOrg = computed(() => store.currentOrg)
// Start on all states so selected workspace items remain visible on return.
if (stage.value === '회신 대기') stage.value = '소명 대기'
if (!calculatorStages.some(item => item.label === stage.value)) stage.value = defaultCalculatorStage
const orgItems = computed(() => store.comparisonItems(store.activeOrg, applied.value))
const candidates = computed(() => applied.value ? orgItems.value.filter(i => matchesCalculatorConditions(i, applied.value)) : [])
const counts = computed(() => calculatorStageCounts(candidates.value))
const rows = computed(() => candidates.value.filter(i => matchesCalculatorStage(i, stage.value) && `${i.name} ${i.group} ${i.cell}`.toLowerCase().includes(search.value.toLowerCase())).sort((a,b) => {
  const va = valuesFor(a, applied.value.type), vb = valuesFor(b, applied.value.type)
  const da = sort.value.includes('차이율') ? percent(va.base, va.current) : subtract(va.current,va.base)
  const db = sort.value.includes('차이율') ? percent(vb.base, vb.current) : subtract(vb.current,vb.base)
  return sort.value.includes('오름') ? compare(da,db) : compare(db,da)
}))
const groups = computed(() => [...new Set(rows.value.map(i => i.group))].map(name => {
  const items = rows.value.filter(i => i.group === name)
  const categories = [...new Set(items.map(i => i.category))].map(category => ({
    name: category,
    items: items.filter(i => i.category === category),
  }))
  return { name, items, categories, childRowCount: categories.reduce((count, category) => count + category.items.length + 2, 1) }
}))
const majorRowCount = computed(() => groups.value.reduce((count, group) => count + group.childRowCount + 1, 1))
const cart = computed(() => store.carts[store.activeOrg] || [])
const detailItems = computed(() => detailSource.value === 'recent' && store.recentCellTarget?.organizationId === store.activeOrg ? [store.recentCellTarget.item, ...cart.value.filter(item => String(item.id) !== String(store.recentCellTarget.id))] : cart.value)
// 조직 목록을 받기 전에는 currentOrg가 id 없는 안내용 값이라 조회하지 않는다(organizationId=undefined 400 방지)
const ai = useMonthlyMarks(() => (store.currentOrg?.id ? { ...store.currentOrg, requestId: store.monthlyRequest?.request?.id } : null))   // AI 표시(칩·카드·질문 초안·안내 줄)
// 셀 화면 왼쪽 목록은 일괄 소명 요청 대상만 보인다. 소명 대기·회신 도착 항목은 Gap 표에서 눌렀을 때 상세로만 연다
const requestItems = computed(() => detailItems.value.filter(canSelectForReview))
const detail = computed(() => detailItems.value.find(i => (i.key || i.id) === activeCell.value) || requestItems.value[0] || detailItems.value[0])
// 표에서 소명 대기·회신 도착 항목을 열면 같은 조직의 같은 단계 항목만 모아 보인다
const followUpLists = { '소명 진행중': '소명 대기', '재검토 필요': '회신 도착' }
const detailList = computed(() => followUpLists[detail.value?.status]
  ? { label: followUpLists[detail.value.status], copyKey: undefined, items: detailItems.value.filter(i => i.status === detail.value.status) }
  : { label: copy.monthly.reviewItems, copyKey: 'monthly.reviewItems', items: requestItems.value })
const sameCartContext = computed(() => new Set(cart.value.map(i => JSON.stringify(i.conditions))).size <= 1)
const detailConditions = computed(() => detail.value?.conditions || applied.value || draft.value)
const requestCount = computed(() => cart.value.filter(canSelectForReview).length)
const dateLabel = value => value ? new Intl.DateTimeFormat('ko-KR', { timeZone:'Asia/Seoul', month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false }).format(new Date(/Z$|[+-]\d\d:\d\d$/.test(value)?value:seoulDeadline(value))) : '미설정'
const defaultRequestMessage = '차이 원인과 영향 기간, 거래별 산출 근거를 확인해 주세요.'
watch(()=>[dockOpen.value,ai.draftFor(cart.value)],([open,draft])=>{if(open&&draft&&requestMessage.value===defaultRequestMessage)requestMessage.value=draft})
watch(() => props.page, page => { if (page !== 'monthly') feedback.value = ''; conditionError.value = ''; if (page !== 'cell') dockOpen.value = false })
watch(() => store.activeOrg, org => { expandedOrg.value = null; dockOpen.value = false; requestError.value = ''; requestDue.value = ''; requestMessage.value = '차이 원인과 영향 기간, 거래별 산출 근거를 확인해 주세요.' })
watch(rows, visible => { selection.value = selection.value.filter(id => visible.some(item => item.id === id)) })
async function calculate() {
  const org=store.activeOrg,targetSession=store.monthlySession(org)
  let snapshot
  try { snapshot=calculatorConditionsSnapshot(draft.value) } catch(error) { conditionError.value=error.message; return }
  if(await store.run(()=>store.loadCalculator(org))){targetSession.applied=snapshot;targetSession.selection=[];targetSession.stage=defaultCalculatorStage;if(store.activeOrg===org)conditionError.value=''}
}
function money(v) { return formatMoney(v, unit.value) }
function signed(v, displayUnit = unit.value) { return `${v > 0 ? '+' : ''}${formatMoney(String(v), displayUnit)}` }
function rate(base,current) {const r=percent(base,current);return r===null?'산정 불가':r+'%'}
function total(items){const values=items.map(i=>valuesFor(i,applied.value?.type||draft.value.type));return {base:sum(values.map(v=>v.base)),current:sum(values.map(v=>v.current))}}
/** AI 칩 카드의 "자세히 보기": 이미 검토 목록에 있으면 바로 열고, 아니면 그 항목만 골라 "선택 항목 검토하기"와 같은 흐름으로 Gap 상세를 연다. */
function openAiDetail(row) {
  if (store.busy) return
  if (cart.value.some(item => item.id === row.id)) return openDetail(row)
  if (!canSelectForReview(row)) { feedback.value = `"${row.name}"은(는) 지금 '${row.status}' 상태라 여기서 상세를 열 수 없어요. 검토 필요·검토 완료 항목에서 열어 주세요.`; return }
  selection.value = [row.id]; addSelected()
}
function toggle(id) { selection.value = selection.value.includes(id) ? selection.value.filter(x => x !== id) : [...selection.value,id] }
function selectVisible(checked,visibleIds) { selection.value = checked ? rows.value.filter(i=>canSelectForReview(i)&&(!visibleIds||visibleIds.includes(i.id))).map(i=>i.id) : [] }
async function addSelected() {
  const org=store.activeOrg,targetSession=store.monthlySession(org)
  const chosen = rows.value.filter(i => selection.value.includes(i.id) && canSelectForReview(i))
  if (!chosen.length) return
  if(!await store.run(()=>store.addToCart(org, chosen, applied.value)))return
  targetSession.activeCell=chosen[0].id;targetSession.detailSource='cart';targetSession.selection=[]
  if(store.activeOrg===org&&props.page==='calculator')emit('navigate','cell')
}
async function excludeSelected(){if(await store.run(()=>store.excludeItems(store.activeOrg,selection.value,'')))selection.value=[]}
function openDetail(item){if(!cart.value.some(row=>row.id===item.id))return;activeCell.value=item.id;detailSource.value='cart';emit('navigate','cell')}
function openCalculator(org) {store.activeOrg=org;emit('navigate','calculator')}
async function sendRequest() {
  const org=store.activeOrg
  requestError.value = ''
  if (!requestMessage.value.trim() || !requestDue.value) { requestError.value = '회신 기한과 요청 메시지를 입력해 주세요.'; return }
  if (!Number.isFinite(seoulDeadline(requestDue.value)) || seoulDeadline(requestDue.value) <= Date.now()) { requestError.value = '현재 시각 이후의 회신 기한을 선택해 주세요.'; return }
  if (await store.run(()=>store.sendExplanation(org, requestMessage.value, requestDue.value))) { store.notify('소명 요청을 보냈습니다.');if(store.activeOrg===org&&props.page==='cell'){dockOpen.value=false;expandedOrg.value=org;emit('navigate','monthly')} }
}

async function decideMonthly(org,decision){
  const submission=org.submission,comment=reviewComments.value[org.id]?.trim()||''
  if(!submission||submission.status!=='PENDING')return
  if(decision==='REJECT'&&!comment){store.notify('재제출 요청 사유를 입력해 주세요.','error');return}
  await store.run(async()=>{
    const result=await store.decideSubmission(submission,decision,comment)
    reviewComments.value[org.id]=''
    await store.loadMonthly()
    if(props.page==='monthly'&&expandedOrg.value===org.id)await store.reply(org.id)
    store.notify(decision==='REJECT'?'파일 재제출을 요청했습니다.':result?.masterPublished?'제출본을 승인하고 월별 취합본을 만들었습니다.':'제출본을 승인했습니다.')
  })
}
async function sendMonthly() {
  bulkError.value = ''
  if (!recipientIds.value.length || !bulkDue.value || !bulkMessage.value.trim()) { bulkError.value = '대상 조직·회신 기한·요청 메시지를 확인해 주세요.'; return }
  if (!Number.isFinite(seoulDeadline(bulkDue.value)) || seoulDeadline(bulkDue.value) <= Date.now()) { bulkError.value = '현재 시각 이후의 회신 기한을 선택해 주세요.'; return }
  if(bulkCriteriaError.value){bulkError.value=bulkCriteriaError.value;return}
  const additional = !!store.monthlyRequest
  const criteria=additional?store.monthlyRequest.request.gapCriteria:submissionGapCriteria(bulkCriteria.value)
  if(await store.run(()=>store.createRequest('MONTHLY_ACTUAL',recipientIds.value,bulkDue.value,bulkMessage.value,undefined,criteria))){emit('navigate','monthly');feedback.value=additional?'선택한 미요청 조직에 월간 시트 요청을 추가 발송했습니다.':'월간 시트 요청을 보냈습니다.'}

}
watch([feedback,conditionError,bulkError,requestError],(values,old=[])=>{
  values.forEach((message,index)=>{if(message&&message!==old[index])store.notify(message,index?'error':'info')})
})
// 요청 화면에서 돌아온 직후에는 아직 요청 화면(이번 달) 기준 데이터가 남아 있다. 다시 불러올 때까지 '요청 없음' 안내를 미룬다.
const reloadingFromRequest=ref(false)
watch([()=>props.page,()=>store.monthlyRequest,()=>store.monthlyLoaded],([page,request,loaded],[oldPage]=[])=>{
  if(oldPage==='monthly-request'&&page==='monthly'){reloadingFromRequest.value=true;return}
  if(!loaded){reloadingFromRequest.value=false;return}
  if(reloadingFromRequest.value)return
  // 요청 작성 화면에서는 '요청을 작성해 주세요' 안내가 중복이라 월간 관리 화면에서만 띄운다
  if(page==='monthly'&&!request)store.notify('이번 달 월간 시트 요청이 없습니다. 월간 시트 요청에서 요청을 작성해 주세요.')
},{immediate:true})
watch([() => props.page, requestRecipients], ([page, recipients]) => {
  if (page === 'monthly-request') { recipientIds.value = recipients.map(o => o.id); bulkError.value = '' }
}, { immediate: true })
function toggleConditionSurface(field,event){
 if(event.target.closest('input,textarea,select,.gap-amount-units'))return
 draft.value[field]=!draft.value[field]
}
watch(() => props.page, async page => {
  const target = store.notificationTarget
  if (page !== 'monthly' || !target?.organizationId) return
  store.notificationTarget = null
  if (target.year && !samePeriod(target, shown.value)) {
    feedback.value = '알림의 요청 기간과 현재 관리 기간이 다릅니다. 아카이브에서 해당 제출본을 확인해 주세요.'
    return
  }
  // 맨 위에서 조직 행까지 스크롤한 뒤 행을 펼친다(reveal-organization.js).
  const open = async () => { expandedOrg.value = target.organizationId; await store.reply(target.organizationId) }
  try { await revealOrganization('monthly-org-'+target.organizationId,()=>props.page==='monthly',expandedOrg.value===target.organizationId ? async () => { await store.reply(target.organizationId) } : open) } catch (error) { store.error = error.message }
}, { immediate: true })


const expandedOrganizationRows = computed(() => expandedOrg.value == null ? {} : { [expandedOrg.value]: true })
const allRecipientsSelected = computed(() => requestRecipients.value.length > 0 && requestRecipients.value.every(org => recipientIds.value.includes(org.id)))
const someRecipientsSelected = computed(() => !allRecipientsSelected.value && requestRecipients.value.some(org => recipientIds.value.includes(org.id)))
// 최소 금액 선택지는 모두 안전한 정수 범위이며 기존 Gap 필터의 값 형식을 유지한다.
const unitOptions = [{ label: '천원', value: 'THOUSAND' }, { label: '억원', value: 'HUNDRED_MILLION' }]
const sortOptions = ['차액 내림차순', '차액 오름차순', '차이율 내림차순', '차이율 오름차순']

/** 조직 행을 한 개씩 펼치고 해당 조직의 최신 제출본을 조회한다.
 * Args: org 조직 정보. Returns: 없음. Raises: 없음(화면 오류로 표시).
 * Side Effects: 행 펼침 상태와 서버 제출본 정보를 갱신한다.
 */
async function toggleOrganization(org) {
  if (expandedOrg.value === org.id) { expandedOrg.value = null; return }
  // 바로 펼치고, 회신을 불러오는 동안은 같은 자리에 스켈레톤을 보여 준다.
  expandedOrg.value = org.id
  if (!org.latestSubmission?.id) return
  // 이미 불러온 제출본이면 그대로 보여 주고 뒤에서 새로 고친다.
  if (org.submission?.id !== org.latestSubmission.id) replyLoading.value = org.id
  try { await store.run(() => store.reply(org.id)) } finally { if (replyLoading.value === org.id) replyLoading.value = null }
}

/** 요청 대상 전체 선택을 체크박스의 모델 값으로 적용한다.
 * Args: checked 전체 선택 여부. Returns: 없음. Raises: 없음. Side Effects: 요청 대상 ID 목록을 갱신한다.
 */
function selectRecipients(checked) { recipientIds.value = checked ? requestRecipients.value.map(org => org.id) : [] }

/** 월간 제출본 다운로드를 사용자의 버튼 동작으로 실행한다.
 * Args: org 제출본이 있는 조직. Returns: Promise<boolean>. Raises: 없음(화면 오류로 표시).
 * Side Effects: 서버 파일 조회와 브라우저 다운로드를 실행한다.
 */
function downloadMonthlySubmission(org) { return store.run(() => store.downloadSubmission(org.submission.id, org.fileName)) }


/** 월간 화면의 처리 기간과 명시적으로 선택한 조직을 헬퍼에 공유한다.
 * Args: 없음. Returns: 기준 연월·업무 요청·선택 조직·조회 상태.
 * Raises: 없음. Side Effects: 없음.
 */
function helperContext() {
  const organizationId = ['calculator', 'cell', 'workspace'].includes(props.page) ? store.activeOrg : expandedOrg.value
  const organization = store.organizations.find(item => String(item.id) === String(organizationId))
  return {
    actorId: store.actor?.id, year: shown.value.year, month: shown.value.month, period: 'MONTH',
    requestId: store.monthlyRequest?.request?.id || null, requestType: 'MONTHLY_ACTUAL',
    organizationId: organization?.id || null, organizationName: organization?.name || null,
    loading: !store.monthlyLoaded,
  }
}
useHelperScreenContext(() => props.page, helperContext)
let helperNavigation = 0

/** 헬퍼에서 고른 월간 조직을 같은 요청 기간에서 펼친다.
 * Args: 없음. Returns: Promise<void>. Raises: 없음; 조회 오류는 화면 알림에 표시한다.
 * Side Effects: 헬퍼 목적지를 소비하고 기존 조직 상세 조회·행 강조를 실행한다. 업무 변경은 없다.
 */
async function openHelperOrganization() {
  const target = helperTarget.value
  if (props.page !== 'monthly' || target?.page !== 'monthly' || target.id !== 'helper-organization' || !helperTargetFresh(target) || !store.monthlyLoaded) return
  const navigation = ++helperNavigation
  settleHelperTarget(target)
  if (!samePeriod(target, shown.value)) {
    store.notify('요청 기간이 달라졌습니다. 현재 기간에서 조직을 다시 선택해 주세요.', 'info')
    return
  }
  const organization = store.organizations.find(item => String(item.id) === String(target.organizationId))
  if (!organization) {
    store.notify('현재 요청에서 해당 조직을 찾지 못했습니다.', 'info')
    return
  }
  const actorId = store.actor?.id
  /** 이동 중에도 사용자와 조회 기간이 동일한지 확인한다.
   * Args: 없음. Returns: 현재 목적지의 유효 여부. Raises: 없음. Side Effects: 없음.
   */
  function isCurrent() { return navigation === helperNavigation && props.page === 'monthly' && store.actor?.id === actorId && samePeriod(target, shown.value) }
  /** 현재 행이 닫혀 있을 때만 기존 펼치기 처리를 호출한다.
   * Args: 없음. Returns: Promise<void>. Raises: 없음. Side Effects: 조직 상세 조회·행 상태 변경.
   */
  async function expand() { if (isCurrent() && expandedOrg.value !== organization.id) await toggleOrganization(organization) }
  try { await revealOrganization('monthly-org-' + organization.id, isCurrent, expand) }
  catch (error) { if (isCurrent()) store.notify(error.message || '조직 상세를 불러오지 못했습니다.', 'error') }
}
watch([helperTarget, () => props.page, () => store.monthlyLoaded], openHelperOrganization, { immediate: true, flush: 'post' })
</script>

<template>
  <div ref="panelElement" class="page-stack monthly-panel" :data-page="page"><p v-if="store.monthlyLoaded && !reloadingFromRequest && !store.monthlyRequest && page !== 'monthly-request'" class="notice"><span data-copy-key="monthlyText.text001">{{ copy.monthlyText.text001 }}</span></p>
    <header class="page-heading"><h1><button v-if="page==='monthly-request'" type="button" class="back-link" title="월간 관리로 돌아가기" @click="emit('navigate','monthly')"><span :data-copy-key="'pages.'+page">{{ copy.pages[page] }}</span><span class="back-link-hint">, 월간 관리로 돌아가기</span></button><span v-else :data-copy-key="'pages.'+page">{{ copy.pages[page] }}</span><template v-if="['calculator','workspace'].includes(page)">/{{currentOrg.name}}</template></h1><p v-if="page==='workspace'">{{ currentOrg.name }} · {{ currentOrg.code }} · {{ shown.year }}<span data-copy-key="monthlyText.text003">{{ copy.monthlyText.text003 }}</span> {{ shown.month }}<span data-copy-key="monthlyText.text004">{{ copy.monthlyText.text004 }}</span></p></header>
    <p v-if="ai.error.value" role="alert">AI 근거를 불러오지 못했습니다. <button class="btn" @click="ai.reload">다시 시도</button></p><div v-if="feedback" class="notice" role="status">{{ feedback }}</div>


    <form v-if="page === 'monthly-request'" class="page-stack monthly-request-form" @submit.prevent="sendMonthly">

      <div class="card"><h2>{{ store.monthlyRequest ? '추가 요청 대상 조직' : '요청 대상 조직' }}</h2><div v-overlay-scroll class="table-scroll"><table><thead><tr><th><input type="checkbox" aria-label="미요청 조직 전체 선택" :checked="requestRecipients.length > 0 && recipientIds.length === requestRecipients.length" @change="recipientIds = $event.target.checked ? requestRecipients.map(o => o.id) : []" /></th><th><span data-copy-key="monthlyText.text014">{{ copy.monthlyText.text014 }}</span></th><th><span data-copy-key="monthlyText.text015">{{ copy.monthlyText.text015 }}</span></th><th><span data-copy-key="monthlyText.text032">{{ copy.monthlyText.text032 }}</span></th></tr></thead><tbody><tr v-for="org in requestRecipients" :key="org.id"><td><input v-model="recipientIds" type="checkbox" :value="org.id" :aria-label="`${org.name} 요청 대상 선택`" /></td><td>{{ org.name }}</td><td>{{ org.code }}</td><td>{{ org.author }}</td></tr><tr v-if="!requestRecipients.length"><td colspan="4" class="muted"><span data-copy-key="monthlyText.text033">{{ copy.monthlyText.text033 }}</span></td></tr></tbody></table></div></div>
      <SubmissionGapSettings v-model="bulkCriteria" :locked="!!store.monthlyRequest" :fixed-criteria="store.monthlyRequest?.request.gapCriteria" :error="bulkCriteriaError" :busy="store.busy" />
      <div class="card request-fields"><label class="field"><span data-copy-key="monthly.replyDeadline">{{ copy.monthly.replyDeadline }}</span><input v-model="bulkDue" type="datetime-local" required /></label><label class="field"><span data-copy-key="monthly.requestMessage">{{ copy.monthly.requestMessage }}</span><textarea v-model="bulkMessage" rows="5" required /></label><p v-if="bulkError" class="error" role="alert">{{ bulkError }}</p><div class="actions"><button type="button" class="btn" @click="emit('navigate','monthly')"><span data-copy-key="monthlyText.text035">{{ copy.monthlyText.text035 }}</span></button><button class="btn primary" type="submit" :disabled="store.busy || !recipientIds.length || !!bulkCriteriaError">{{ recipientIds.length }}<span :data-copy-key="store.monthlyRequest ? 'monthly.additionalSend' : 'monthly.initialSend'">{{ store.monthlyRequest ? copy.monthly.additionalSend : copy.monthly.initialSend }}</span></button></div></div>
    </form>
    <template v-if="page === 'monthly'">
      <section class="card org-status organization-progress"><div class="table-card-heading"><h2><span v-if="!store.monthlyLoaded && !store.organizations.length" class="skeleton-line skeleton-inline" style="width:96px" aria-hidden="true" /><template v-else>{{ shown.year }}년 {{ shown.month }}월</template> 월간 시트</h2><div class="monthly-heading-actions"><button class="btn primary" @click="emit('navigate','monthly-request')"><span data-copy-key="monthlyText.text006">{{ copy.monthlyText.text006 }}</span></button></div></div>
        <div v-overlay-scroll class="table-scroll" tabindex="0" role="region" v-table-viewport.fill="32" aria-label="월간 시트 조직별 진행 현황"><table><thead><tr><th><span data-copy-key="monthlyText.text014">{{ copy.monthlyText.text014 }}</span></th><th><span data-copy-key="monthlyText.text015">{{ copy.monthlyText.text015 }}</span></th><th><span data-copy-key="monthly.replyDeadline">{{ copy.monthly.replyDeadline }}</span></th><th>수신일(최신 기준)</th><th>수신 담당자</th><th><span data-copy-key="monthly.organizationStatus">{{ copy.monthly.organizationStatus }}</span></th><th><span data-copy-key="monthly.submissionVersion">{{ copy.monthly.submissionVersion }}</span></th></tr></thead><tbody><template v-if="!store.monthlyLoaded && !store.organizations.length"><tr v-for="n in 6" :key="'sk'+n" class="skeleton-row" aria-hidden="true"><td v-for="c in 7" :key="c"><span class="skeleton-line" :style="{width: c===1 ? '70%' : c===5 ? '80%' : '55%'}" /></td></tr></template><template v-for="org in store.organizations" :key="org.id"><tr :id="'monthly-org-'+org.id" class="org-row organization-reveal-row organization-progress-row" :class="{expanded:expandedOrg === org.id}" @click="toggleOrganization(org)"><td><button class="text-button" :aria-expanded="expandedOrg === org.id" @click.stop="toggleOrganization(org)">{{ org.name }}</button></td><td>{{ org.code }}</td><td>{{ tableDateTime(org.requestDue,{year:false}) }}</td><td>{{ tableDateTime(org.latestSubmission?.submittedAt,{year:false}) }}</td><td>{{ org.managers?.length ? org.managers.map(m => m.name + ' · ' + m.email).join(', ') : '—' }}</td><td><span class="badge organization-status" :data-status="monthlyOrganizationStatus(org)">{{ monthlyOrganizationStatus(org) }}</span></td><td class="organization-version">{{ org.latestSubmission ? versionLabel(org.latestSubmission.label) || '—' : '—' }}</td></tr>
        <tr v-if="expandedOrg === org.id"><td colspan="7" class="reply-cell"><div v-if="replyLoading === org.id" class="reply-card skeleton-card" aria-busy="true" aria-label="회신 불러오는 중"><span class="skeleton-line" style="width:28%" /><span class="skeleton-line" style="width:62%" /><span class="skeleton-line" style="width:18%;height:30px" /></div><div v-else class="reply-card"><div class="row-between"><strong>{{ org.author }} · {{ org.department }}</strong><small class="muted">{{ org.fileName ? dateLabel(org.submittedAt) : org.monthlyRequested ? '제출 대기' : org.submissionStatus }}</small></div><p :data-copy-key="!org.message &amp;&amp; !org.monthlyRequested &amp;&amp; !!store.monthlyRequest ? 'monthly.notRequestedMessage' : undefined">{{ org.message || (org.monthlyRequested ? '아직 회신이 없습니다.' : !!store.monthlyRequest ? copy.monthly.notRequestedMessage : '이번 달 월간 시트 요청이 없습니다.') }}</p><div class="row-between"><button v-if="org.fileName" class="btn subtle" @click="store.run(()=>store.downloadSubmission(org.submission.id,org.fileName))" :disabled="!org.submission || store.busy">{{ org.fileName }} ↓</button><div class="actions"><button v-if="org.submission?.status==='PENDING'" type="button" class="btn primary" :disabled="store.busy" @click="decideMonthly(org,'APPROVE')">제출본 승인</button><button v-if="org.fileName" class="btn primary" @click="openCalculator(org.id)"><span data-copy-key="monthlyText.text020">{{ copy.monthlyText.text020 }}</span></button></div></div>

        </div></td></tr></template></tbody></table></div>
      </section>
    </template>

    <template v-if="page === 'calculator'">
      <section class="card calculator-settings">
      <div class="field">
        <div class="gap-controls calculator-condition-row">
      <div class="calculator-org"><button type="button" class="back-link calculator-org-title" title="월간 관리로 돌아가기" @click="emit('navigate','monthly')"><span>{{ currentOrg.name }}</span><span class="back-link-hint">, 월간 관리로 돌아가기</span></button></div>
      <div v-if="sentGapCriteriaLabel" class="calculator-sent-criteria">
        <span class="calculator-sent-label"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>요청 시 기준</span>
        <strong>{{sentGapCriteriaLabel}}</strong>
      </div>

          <div class="calculator-condition-fields"><span class="calculator-filter-label">조회 조건</span>
          <div class="custom-gap-condition" :class="{on:draft.rateEnabled}" @click="toggleConditionSurface('rateEnabled',$event)">
            <button type="button" class="gap-condition-toggle" :aria-pressed="draft.rateEnabled" @click.stop="draft.rateEnabled = !draft.rateEnabled"><span data-copy-key="monthlyText.text040">{{ copy.monthlyText.text040 }}</span></button>
            <label class="gap-condition-input"><span class="sr-only">차이율 기준 (%)</span><input v-model="draft.rate" type="text" inputmode="decimal" aria-label="차이율 기준 (%)" :disabled="!draft.rateEnabled" :aria-invalid="draft.rateEnabled && !!criteriaError" placeholder="예: 5"><span>% 이상</span></label>
          </div>
          <div class="custom-gap-condition" :class="{on:draft.amountEnabled}" @click="toggleConditionSurface('amountEnabled',$event)">
            <button type="button" class="gap-condition-toggle" :aria-pressed="draft.amountEnabled" @click.stop="draft.amountEnabled = !draft.amountEnabled"><span data-copy-key="monthlyText.text042">{{ copy.monthlyText.text042 }}</span></button>
            <label class="gap-condition-input amount-input"><span class="sr-only">차이 금액 기준</span><input v-model="minimumInput" type="text" inputmode="decimal" :aria-label="'차이 금액 기준 ('+(minimumUnit==='THOUSAND'?'천원':'억원')+')'" :disabled="!draft.amountEnabled" :aria-invalid="draft.amountEnabled && !!criteriaError" :placeholder="minimumUnit==='THOUSAND'?'예: 10,000':'예: 0.1'"></label>
            <div class="gap-amount-units" role="group" aria-label="차이 금액 입력 단위"><button type="button" :aria-pressed="minimumUnit==='THOUSAND'" :disabled="!draft.amountEnabled" @click="minimumUnit='THOUSAND'">천원</button><button type="button" :aria-pressed="minimumUnit==='HUNDRED_MILLION'" :disabled="!draft.amountEnabled" @click="minimumUnit='HUNDRED_MILLION'">억원</button></div><span class="gap-amount-suffix">이상</span>
          </div>
          <div class="actions"><button class="btn primary" :disabled="store.busy || !!criteriaError" :title="criteriaError || undefined" :aria-describedby="criteriaError ? 'gap-criteria-error' : undefined" @click="calculate"><span data-copy-key="monthly.apply">{{ copy.monthly.apply }}</span></button></div>
          </div>
        </div>
        <p v-if="criteriaError" id="gap-criteria-error" class="gap-criteria-warning" role="alert">{{ criteriaError }}</p>

      </div><p v-if="conditionError" class="error" role="alert">{{ conditionError }}</p></section>
      <p v-if="store.currentSubmission?.status==='APPROVED'" class="notice"><span data-copy-key="monthlyText.text043">{{ copy.monthlyText.text043 }}</span></p><div class="calculator-status-row"><div class="status-tabs calculator-status-tabs" role="group" aria-label="진행 단계별 현황"><button v-for="filter in calculatorStages" :key="filter.label" :class="[filter.tone,{selected:stage === filter.label}]" :aria-pressed="stage === filter.label" @click="stage = filter.label; selection = []">{{ filter.label }} <b>{{ counts[filter.label] || 0 }}</b></button></div>
      <div class="result-toolbar"><label class="unit-field"><small class="muted"><span data-copy-key="monthlyText.text045">{{ copy.monthlyText.text045 }}</span></small><select v-model="unit" aria-label="금액 표시 단위"><option value="THOUSAND">천원</option><option value="HUNDRED_MILLION">억원</option></select></label><label class="search-field"><span class="sr-only"><span data-copy-key="monthlyText.text046">{{ copy.monthlyText.text046 }}</span></span><input v-model="search" type="search" placeholder="항목명 검색" aria-label="항목명 검색" /></label><label class="sort-field"><small class="muted"><span data-copy-key="monthlyText.text047">{{ copy.monthlyText.text047 }}</span></small><select v-model="sort" aria-label="결과 정렬"><option value="차액 내림차순">계획 대비 차액 내림차순</option><option value="차액 오름차순">계획 대비 차액 오름차순</option><option value="차이율 내림차순">계획 대비 차이율 내림차순</option><option value="차이율 오름차순">계획 대비 차이율 오름차순</option></select></label></div>
</div>


      <div v-if="!applied" class="empty-state calculator-empty"><h3><span data-copy-key="monthlyText.text048">{{ copy.monthlyText.text048 }}</span></h3></div>
      <div v-else-if="!rows.length" class="empty-state"><h3><span data-copy-key="monthlyText.text049">{{ copy.monthlyText.text049 }}</span></h3><p><span data-copy-key="monthlyText.text050">{{ copy.monthlyText.text050 }}</span></p></div>
      <LiveGapTable v-else v-model:column-widths="columnWidths" grouped-statuses :rows="rows" :selected="selection" :unit="unit" :type="applied.type" :editable="store.currentSubmission?.status==='PENDING'" :openable-ids="cart.map(item => item.id)" @select="toggle" @all="selectVisible" @detail="openDetail" :mark-of="ai.markOf" @ai-detail="openAiDetail" />
      <div v-if="applied" class="calculator-actions-space" :style="{height:(actionBarHeight+24)+'px'}" aria-hidden="true" /><div v-if="applied" ref="actionBarElement" class="selection-bar calculator-actions-dock" :style="actionBarStyle" role="region" aria-label="선택 항목 처리"><strong>{{ selection.length }}<span data-copy-key="monthlyText.text051">{{ copy.monthlyText.text051 }}</span></strong><div class="actions"><button class="btn text" :disabled="!selection.length" @click="selection = []"><span data-copy-key="monthly.clearSelection">{{ copy.monthly.clearSelection }}</span></button><button class="btn" :disabled="!selection.length || store.busy" @click="excludeSelected"><span data-copy-key="monthly.exclude">{{ copy.monthly.exclude }}</span></button><button class="btn primary" :disabled="!selection.length || store.busy" @click="addSelected"><span data-copy-key="monthly.reviewSelected">{{ copy.monthly.reviewSelected }}</span></button></div></div>

    </template>


    <template v-if="page === 'cell'">

      <div v-if="!detail" class="empty-state"><span data-copy-key="monthlyText.text069">{{ copy.monthlyText.text069 }}</span></div>
      <div v-else class="cell-layout" :class="{'no-answer-list':!detailList.items.length}"><aside v-if="detailList.items.length" class="answer-list"><h2><span :data-copy-key="detailList.copyKey">{{ detailList.label }}</span> <small class="answer-group-count">{{ detailList.items.length }}</small></h2><button v-for="item in detailList.items" :key="item.id" class="answer-card" :class="{active:detail?.id===item.id}" @click="activeCell=item.id"><strong>{{ item.name }}</strong><small>{{ item.group }} / {{ item.category }}</small></button></aside><LiveReviewDetail :id="detail.id" @back="emit('navigate','calculator')" /></div>
      <AiGapStrip v-if="detail && ai.markOf(detail)?.gapNote" :note="ai.markOf(detail).gapNote" />
      <div v-if="requestCount && detail && canSelectForReview(detail)" class="selection-bar"><p><span data-copy-key="monthlyText.text070">{{ copy.monthlyText.text070 }}</span> {{ requestCount }}<span data-copy-key="monthlyText.text071">{{ copy.monthlyText.text071 }}</span></p><button class="btn primary" @click="dockOpen = !dockOpen"><span data-copy-key="monthly.requestExplanation">{{ copy.monthly.requestExplanation }}</span></button></div>
    </template>
    <aside v-if="dockOpen" class="message-dock" role="region" aria-labelledby="request-dock-title"><header class="row-between"><div><h2 id="request-dock-title">{{ currentOrg.name }} <span data-copy-key="monthlyText.text073">{{ copy.monthlyText.text073 }}</span></h2><small class="muted"><span data-copy-key="monthlyText.text061">{{ copy.monthlyText.text061 }}</span> {{ requestCount }}개</small></div><button class="btn text" aria-label="요청 작성 닫기" @click="dockOpen = false"><span data-copy-key="monthly.close">{{ copy.monthly.close }}</span></button></header><label class="field"><span data-copy-key="monthly.replyDeadline">{{ copy.monthly.replyDeadline }}</span><input v-model="requestDue" type="datetime-local" required /></label><label class="field"><span data-copy-key="monthly.requestMessage">{{ copy.monthly.requestMessage }}</span><textarea v-model="requestMessage" rows="3" required /></label><p v-if="requestError" class="error" role="alert">{{ requestError }}</p><div class="row-between"><small class="muted"><span data-copy-key="monthlyText.text075">{{ copy.monthlyText.text075 }}</span></small><button class="btn primary" :disabled="store.busy" @click="sendRequest">{{ requestCount }}<span data-copy-key="monthlyText.text076">{{ copy.monthlyText.text076 }}</span></button></div></aside>
  </div>
</template>
