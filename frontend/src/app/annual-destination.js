/** 재사용되는 관리 화면에도 알림의 연도를 조회 전에 반영한다. */
export function annualDestinationYear(page,target,current){
 const value=Number(target?.year)
 return page?.startsWith('annual')&&Number.isInteger(value)&&value>=2000&&value<=9999?value:current
}
/** 같은 조직이어도 다른 요청의 제출본을 열지 않는다. 연도만 전달하는 To Do도 지원한다. */
export function annualDestinationMatches(target,request){
 return !!request&&(!target.year||Number(target.year)===Number(request.year))&&
  (!target.requestId||String(target.requestId)===String(request.id))
}
