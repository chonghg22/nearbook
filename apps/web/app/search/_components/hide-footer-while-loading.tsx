/**
 * 이 요소가 떠 있는 동안에만 푸터를 숨긴다. 푸터의 자리는 그대로 둔다.
 * 불러온 내용의 길이를 미리 알 수 없어, 보이는 채로 두면 푸터가 밀려나거나 끌려 올라온다.
 * 스크립트가 꺼진 브라우저에서는 푸터를 그대로 보여 준다.
 */
export function HideFooterWhileLoading() {
  return <style>{'@media (scripting: enabled) { body > footer { visibility: hidden } }'}</style>
}
