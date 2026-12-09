const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

let lastTime = 0;
const lastRand = new Uint8Array(10);

function fillRandom(buf: Uint8Array<ArrayBuffer>): void {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(buf);
    return;
  }
  for (let i = 0; i < buf.length; i++) {
    buf[i] = Math.floor(Math.random() * 256);
  }
}

function encodeTime(now: number): string {
  let t = now;
  const chars = new Array<string>(10);
  for (let i = 9; i >= 0; i--) {
    chars[i] = CROCKFORD[t % 32];
    t = Math.floor(t / 32);
  }
  return chars.join('');
}

function encodeRandom80(bytes: Uint8Array): string {
  // 80 bits -> 16 base32 chars (5 bits each)
  let out = '';
  let bitBuf = 0;
  let bitCount = 0;
  for (let i = 0; i < bytes.length; i++) {
    bitBuf = (bitBuf << 8) | bytes[i];
    bitCount += 8;
    while (bitCount >= 5) {
      bitCount -= 5;
      out += CROCKFORD[(bitBuf >> bitCount) & 31];
    }
  }
  return out;
}

/**
 * Generates a lexicographically sortable, monotonic 26-char ULID.
 */
export function createUlid(now: number = Date.now()): string {
  if (now === lastTime) {
    // Increment 80-bit random component monotonically
    for (let i = lastRand.length - 1; i >= 0; i--) {
      if (lastRand[i] < 255) {
        lastRand[i] += 1;
        break;
      }
      lastRand[i] = 0;
    }
  } else {
    lastTime = now;
    fillRandom(lastRand);
  }
  return encodeTime(now) + encodeRandom80(lastRand);
}
