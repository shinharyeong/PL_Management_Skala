
// Resolve historical items by actual server IDs, and check the full path before
// attaching a round to a version. Identical account names alone are insufficient.
export async function loadVersionExplanations({ detail, columns, currentSubmission, api }) {
  const versions = columns.length ? columns : currentSubmission ? [{submissionId:currentSubmission.id,label:currentSubmission.label,state:'NEW'}] : []
  return Promise.all(versions.map(async (column, index) => {
    const block = { column, previousLabel:versions[index-1]?.label, submission:null, detail:null, error:'' }
    try {
      const current = String(column.submissionId)===String(currentSubmission?.id)
      block.submission = current ? currentSubmission : await api('/api/v1/submissions/'+column.submissionId)
      if (current) { block.detail = detail; return block }
      const list = await api('/api/v1/review-items?view=ORG&submissionId='+column.submissionId)
      // 같은 달의 같은 구분(실적/추정)을 먼저 찾고, 없으면 같은 달의 다른 구분을 쓴다.
      // 전월 제출본에서 이번 달은 '추정'이고 이번 제출본에서는 '실적'이라 구분까지 같아야 하면 늘 못 찾는다.
      const months = (list.groups || []).flatMap(group=>(group.months || []).filter(month=>month.month===detail.month))
      const ordered = [...months.filter(month=>month.scenario===detail.scenario), ...months.filter(month=>month.scenario!==detail.scenario)]
      const account = detail.path.split(' › ').at(-2)
      // 경로의 마지막 마디는 '11월 실적'·'11월 추정'처럼 구분을 담으므로 계정 경로까지만 비교한다
      const accountPath = path => String(path || '').split(' › ').slice(0, -1).join(' › ')
      for (const candidate of ordered.flatMap(month=>month.items || []).filter(item=>item.name===account)) {
        const result = await api('/api/v1/review-items/'+candidate.reviewItemId)
        if (accountPath(result.path)===accountPath(detail.path) && result.month===detail.month) { block.detail=result; break }
      }
    } catch { block.error='이 버전의 소명 이력을 불러오지 못했습니다.' }
    return block
  }))
}
