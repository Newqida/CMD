// Telnet as far as the console of a switch needs it (RFC 854, 857, 858, 1073, 1091): the bytes of the protocol are taken
// out of what the switch says, its offers are answered, and what a person types is wrapped back. No sockets in here.

const IAC = 255, DONT = 254, DO = 253, WONT = 252, WILL = 251, SB = 250, SE = 240
const ECHO = 1, SGA = 3, TTYPE = 24, NAWS = 31
const TTYPE_SEND = 1, TTYPE_IS = 0

export class Telnet {
  /** send — bytes for the switch; show — text for the person */
  constructor(send, show) {
    this.send = send
    this.show = show
    this.state = 'data'
    this.verb = 0
    this.sub = []
    this.answered = new Set()
    this.size = { cols: 80, rows: 24 }
    this.naws = false
  }

  /** what came from the switch; a command may be cut anywhere between two calls */
  feed(chunk) {
    const text = []
    for (const b of chunk) {
      if (this.state === 'data') { if (b === IAC) this.state = 'iac'; else text.push(b) }
      else if (this.state === 'iac') {
        if (b === IAC) { text.push(IAC); this.state = 'data' }
        else if (b >= WILL && b <= DONT) { this.verb = b; this.state = 'option' }
        else if (b === SB) { this.sub = []; this.state = 'sub' }
        else this.state = 'data'                      // NOP, GA and the like
      } else if (this.state === 'option') { this.state = 'data'; this.answer(this.verb, b) }
      else if (this.state === 'sub') { if (b === IAC) this.state = 'sub-iac'; else if (this.sub.length < 256) this.sub.push(b) }
      else if (b === SE) { this.state = 'data'; if (this.sub[0] === TTYPE && this.sub[1] === TTYPE_SEND) this.send(Buffer.from([IAC, SB, TTYPE, TTYPE_IS, ...Buffer.from('xterm'), IAC, SE])) }
      else { if (b === IAC && this.sub.length < 256) this.sub.push(IAC); this.state = 'sub' }
    }
    if (text.length) this.show(Buffer.from(text))
  }

  answer(verb, option) {
    // each offer is answered once: two sides agreeing to each other's agreement never stop
    const key = `${verb}:${option}`
    if (this.answered.has(key)) return
    this.answered.add(key)
    if (verb === DO) {
      const yes = option === TTYPE || option === NAWS || option === SGA
      this.send(Buffer.from([IAC, yes ? WILL : WONT, option]))
      if (option === NAWS) { this.naws = true; this.resize(this.size.cols, this.size.rows) }
    } else if (verb === WILL) this.send(Buffer.from([IAC, option === ECHO || option === SGA ? DO : DONT, option]))
  }

  /** what a person typed */
  type(data) {
    const out = []
    for (const b of data) {
      out.push(b)
      if (b === IAC) out.push(IAC)
      if (b === 13) out.push(0)                       // Enter is CR NUL
    }
    this.send(Buffer.from(out))
  }

  resize(cols, rows) {
    this.size = { cols, rows }
    if (!this.naws) return
    const size = [cols >> 8, cols & 255, rows >> 8, rows & 255].flatMap(b => (b === IAC ? [IAC, IAC] : [b]))
    this.send(Buffer.from([IAC, SB, NAWS, ...size, IAC, SE]))
  }
}
