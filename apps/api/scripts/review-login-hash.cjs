#!/usr/bin/env node
// 심사용 로그인 비밀번호의 해시를 만든다. 비밀번호는 화면·셸 기록·파일에 남지 않는다.
//   node apps/api/scripts/review-login-hash.cjs            숨김 입력 (두 번)
//   pbpaste | node apps/api/scripts/review-login-hash.cjs  클립보드에서
// 형식은 apps/api/src/modules/auth/review/review-credentials.ts와 같아야 한다.
const { randomBytes, scryptSync } = require('node:crypto')

function ask(label) {
  return new Promise((resolve, reject) => {
    process.stderr.write(label)
    const { stdin } = process
    let value = ''
    stdin.setRawMode(true)
    stdin.setEncoding('utf8')
    stdin.resume()
    const onEnd = () => reject(new Error('입력이 끝나기 전에 닫혔습니다.'))
    const onData = (chunk) => {
      for (const key of chunk) {
        if (key === '\u0003') { stdin.setRawMode(false); process.stderr.write('\n'); process.exit(130) }
        if (key === '\r' || key === '\n') {
          stdin.off('data', onData)
          stdin.off('end', onEnd)
          stdin.off('error', reject)
          stdin.setRawMode(false)
          stdin.pause()
          process.stderr.write('\n')
          return resolve(value)
        }
        value = key === '\u007f' || key === '\b' ? value.slice(0, -1) : value + key
      }
    }
    stdin.on('data', onData)
    stdin.once('end', onEnd)
    stdin.once('error', reject)
  })
}

// readFileSync(0) fails with EAGAIN when the pipe has no data yet, so wait for the stream to end.
async function readPipe() {
  process.stdin.setEncoding('utf8')
  let value = ''
  for await (const chunk of process.stdin) value += chunk
  return value.replace(/\r?\n$/, '')
}

async function main() {
  let password
  if (process.stdin.isTTY) {
    password = await ask('비밀번호 (보이지 않음): ')
    if ((await ask('한 번 더: ')) !== password) throw new Error('두 값이 다릅니다.')
  } else {
    password = await readPipe()
  }
  if (!password) throw new Error('입력된 비밀번호가 없습니다.')
  // Typed by hand on a phone: printable ASCII without spaces only.
  if (!/^[\x21-\x7e]{16,128}$/.test(password)) throw new Error('영문·숫자·기호로 16~128자여야 합니다(공백·한글 불가).')
  const salt = randomBytes(16)
  const hash = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 5 })
  process.stdout.write(`REVIEW_LOGIN_PASSWORD_HASH=scrypt:16384:8:5:${salt.toString('base64url')}:${hash.toString('base64url')}\n`)
}

main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exit(1) })
