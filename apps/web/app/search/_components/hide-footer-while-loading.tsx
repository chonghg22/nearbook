/**
 * 이 요소가 떠 있는 동안에만 푸터를 숨긴다. 푸터의 자리는 그대로 둔다.
 * 불러온 내용의 길이를 미리 알 수 없어, 보이는 채로 두면 푸터가 밀려나거나 끌려 올라온다.
 * 스크립트가 꺼진 브라우저에서는 푸터를 그대로 보여 준다.
 *
 * revealAfterSeconds를 주면 그 시간이 지난 뒤 CSS만으로 푸터를 다시 보여 준다.
 * 스크립트 파일을 받지 못해 이 요소가 사라지지 않는 경우를 위한 것이다.
 */
export function HideFooterWhileLoading({ revealAfterSeconds }: { revealAfterSeconds?: number }) {
  const reveal = revealAfterSeconds === undefined ? '' : `; animation: reveal-footer 0s ${revealAfterSeconds}s forwards`
  return <style>{`@keyframes reveal-footer { to { visibility: visible } } @media (scripting: enabled) { body > footer { visibility: hidden${reveal} } }`}</style>
}
