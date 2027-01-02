import { connect, constants, type ClientHttp2Session } from 'http2'
import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import { isAppleId, parseApplePrivateKey } from '../auth/apple/apple-key'

export type ApnsEnvironment = 'production' | 'sandbox'
/** `unknown`: no answer arrived, so the phone may have shown it. */
export type ApnsResult = { status: 'sent' | 'failed' | 'unknown' } | { status: 'invalid'; since: Date | null }

const HOSTS: Record<ApnsEnvironment, string> = {
  production: 'https://api.push.apple.com',
  sandbox: 'https://api.sandbox.push.apple.com',
}
/** Apple refuses tokens older than an hour and more than one new token in 20 minutes. */
const TOKEN_TTL_MS = 40 * 60 * 1000
const TIMEOUT_MS = 10_000
const INVALID_TOKEN = ['BadDeviceToken', 'DeviceTokenNotForTopic', 'Unregistered', 'ExpiredToken']

@Injectable()
export class ApnsClient {
  private readonly logger = new Logger(ApnsClient.name)
  private readonly jwt = new JwtService({})
  private readonly config: { topic: string; teamId: string; keyId: string; privateKey: string } | null
  private readonly connections = new Map<ApnsEnvironment, ClientHttp2Session>()
  private readonly connected = new WeakSet<ClientHttp2Session>()
  private token: { value: string; madeAt: number } | null = null

  constructor(config: ConfigService) {
    const topic = config.get<string>('APNS_TOPIC')?.trim()
    const teamId = config.get<string>('APPLE_TEAM_ID')?.trim()
    const keyId = config.get<string>('APNS_KEY_ID')?.trim()
    const privateKey = parseApplePrivateKey(config.get<string>('APNS_PRIVATE_KEY'))
    this.config = topic && isAppleId(teamId) && isAppleId(keyId) && privateKey ? { topic, teamId, keyId, privateKey } : null
    if (!this.config && config.get<string>('APNS_PRIVATE_KEY'))
      this.logger.warn('iOS push is off: APNS_TOPIC, APNS_KEY_ID, APNS_PRIVATE_KEY or APPLE_TEAM_ID is missing or malformed')
  }

  get enabled() {
    return this.config !== null
  }

  /** Overridden in tests only. */
  protected host(environment: ApnsEnvironment) {
    return HOSTS[environment]
  }

  async send(deviceToken: string, environment: ApnsEnvironment, payload: object, collapseId: string): Promise<ApnsResult> {
    if (!this.config) return { status: 'failed' }
    const headers = {
      [constants.HTTP2_HEADER_METHOD]: 'POST',
      [constants.HTTP2_HEADER_PATH]: `/3/device/${deviceToken}`,
      authorization: `bearer ${await this.providerToken()}`,
      'apns-topic': this.config.topic,
      'apns-push-type': 'alert',
      'apns-priority': '5',
      // A day late it would describe yesterday's shelf.
      'apns-expiration': String(Math.floor(Date.now() / 1000) + 12 * 60 * 60),
      'apns-collapse-id': collapseId,
    }
    return new Promise((resolve) => {
      let status = 0
      let body = ''
      const session = this.connection(environment)
      const request = session.request(headers)
      request.setEncoding('utf8')
      request.setTimeout(TIMEOUT_MS, () => request.close(constants.NGHTTP2_CANCEL))
      request.on('response', (response) => { status = Number(response[constants.HTTP2_HEADER_STATUS]) })
      request.on('data', (chunk: string) => { body += chunk })
      request.on('error', () => {})
      request.on('close', () => resolve(this.read(status, body, this.connected.has(session))))
      request.end(JSON.stringify(payload))
    })
  }

  private read(status: number, body: string, connected: boolean): ApnsResult {
    if (status === 200) return { status: 'sent' }
    if (!status) {
      this.logger.warn(`iOS push got no answer: connected=${connected}`)
      return { status: connected ? 'unknown' : 'failed' }
    }
    let answer: { reason?: unknown; timestamp?: unknown } = {}
    try { answer = JSON.parse(body) } catch { /* The status is enough. */ }
    const reason = typeof answer.reason === 'string' ? answer.reason : 'unknown'
    if (INVALID_TOKEN.includes(reason))
      return { status: 'invalid', since: typeof answer.timestamp === 'number' ? new Date(answer.timestamp) : null }
    // A refused provider token must not be kept for the next try.
    if (reason === 'ExpiredProviderToken') this.token = null
    this.logger.warn(`iOS push failed: status=${status} reason=${reason.replace(/[^A-Za-z]/g, '').slice(0, 40)}`)
    return { status: 'failed' }
  }

  private connection(environment: ApnsEnvironment) {
    const open = this.connections.get(environment)
    if (open && !open.closed && !open.destroyed) return open
    const session = connect(this.host(environment))
    session.on('connect', () => this.connected.add(session))
    session.on('error', () => session.destroy())
    session.on('goaway', () => session.close())
    this.connections.set(environment, session)
    return session
  }

  /** Called after a batch: pushes are sent once a day, so an idle connection is not worth keeping. */
  close() {
    for (const session of this.connections.values()) session.close()
    this.connections.clear()
  }

  private async providerToken() {
    const { teamId, keyId, privateKey } = this.config!
    if (!this.token || Date.now() - this.token.madeAt > TOKEN_TTL_MS)
      this.token = {
        value: await this.jwt.signAsync({}, { privateKey, algorithm: 'ES256', keyid: keyId, issuer: teamId }),
        madeAt: Date.now(),
      }
    return this.token.value
  }
}
