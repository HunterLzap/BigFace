import { getSavedAccessCode, getSavedUserToken, resolveAppUrl } from './api'

export type ServerEvent =
  | { type: 'state'; state: 'thinking' | 'speaking' | 'idle' }
  | { type: 'assistant_turn_start'; turn_index: number; text: string }
  | { type: 'transcript_delta'; turn_index: number; delta: string }
  | { type: 'user_transcript'; turn_index: number; text: string }
  | { type: 'turn_done'; turn_index: number; text: string }
  | { type: 'session_meta'; scenario_title: string }
  | { type: 'reconnected'; last_turn_index: number | null; last_text: string }
  | { type: 'call_ended'; session_id: string }
  | { type: 'error'; message: string }

export class CallSocketClient {
  private ws: WebSocket | null = null
  private sessionId: string
  private voiceOverride: string
  private closedManually = false
  private reconnectTimer: number | null = null
  private onEvent: (ev: ServerEvent) => void
  private onAudio: (buf: ArrayBuffer) => void
  private onConnectionChange?: (connected: boolean) => void

  constructor(
    sessionId: string,
    onEvent: (ev: ServerEvent) => void,
    onAudio: (buf: ArrayBuffer) => void,
    onConnectionChange?: (connected: boolean) => void,
    voiceOverride = '',
  ) {
    this.sessionId = sessionId
    this.voiceOverride = voiceOverride
    this.onEvent = onEvent
    this.onAudio = onAudio
    this.onConnectionChange = onConnectionChange
  }

  public connect(): void {
    this.closedManually = false
    const code = getSavedAccessCode()
    const userToken = getSavedUserToken()
    const params = new URLSearchParams()
    if (code) params.set('code', code)
    if (userToken) params.set('token', userToken)
    if (this.voiceOverride) params.set('voice', this.voiceOverride)
    const query = params.toString() ? `?${params.toString()}` : ''
    const wsUrl = new URL(resolveAppUrl(`/ws/call/${this.sessionId}${query}`))
    wsUrl.protocol = wsUrl.protocol === 'https:' ? 'wss:' : 'ws:'
    const url = wsUrl.toString()

    const ws = new WebSocket(url)
    ws.binaryType = 'arraybuffer'
    this.ws = ws

    ws.onopen = () => {
      this.onConnectionChange?.(true)
    }

    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        this.onAudio(ev.data)
      } else if (typeof ev.data === 'string') {
        try {
          const parsed = JSON.parse(ev.data) as ServerEvent
          this.onEvent(parsed)
        } catch {
          // ignore
        }
      }
    }

    ws.onclose = () => {
      this.onConnectionChange?.(false)
      if (!this.closedManually) {
        this.reconnectTimer = window.setTimeout(() => this.connect(), 1500)
      }
    }
  }

  public async sendAudio(blob: Blob, mimeType: string): Promise<void> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('连接已断开，正在重连')
    }
    this.ws.send(JSON.stringify({ type: 'audio_meta', mime_type: mimeType }))
    const buf = await blob.arrayBuffer()
    this.ws.send(buf)
  }

  public sendInterrupt(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'interrupt' }))
    }
  }

  public sendSwitchTopic(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'switch_topic' }))
    }
  }

  public sendEndCall(): void {
    this.closedManually = true
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'end_call' }))
    }
  }

  public close(): void {
    this.closedManually = true
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.ws) {
      this.ws.close()
      this.ws = null
    }
  }
}
