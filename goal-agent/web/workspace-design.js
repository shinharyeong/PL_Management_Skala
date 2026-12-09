// 손익 관계도를 기본으로 열고 주소에 design=new를 지정하면 랜딩 시안을 표시한다.
const requestedWorkspaceDesign = new URLSearchParams(window.location.search).get('design');
document.body.dataset.workspaceDesign = requestedWorkspaceDesign === 'new' ? 'new' : 'classic';
