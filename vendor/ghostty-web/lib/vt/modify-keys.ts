/**
 * The modifyOtherKeys level a program asked for. The engine keeps only level 2,
 * so this reads the requests from the output too. Every ESC starts its parser
 * afresh, which is why the bytes alone are enough.
 */
export class ModifyOtherKeys {
  level = 0;
  /** A request that may go on in the next output. */
  private pending = '';

  read(bytes: Uint8Array): void {
    for (let at = 0; at < bytes.length; at++) {
      if (!this.pending) {
        at = bytes.indexOf(0x1b, at);
        if (at < 0) return;
      }
      this.pending = bytes[at] === 0x1b ? '\x1b' : this.pending + String.fromCharCode(bytes[at]);
      if (/^\x1b(\[(>[\d;]{0,8})?)?$/.test(this.pending)) continue;
      const asked = /^\x1b\[>(?:4(?:;(\d*))?)?([mn])$/.exec(this.pending);
      if (asked) this.level = asked[2] === 'm' ? Number(asked[1] ?? 0) : 0;
      else if (this.pending === '\x1bc') this.level = 0;
      this.pending = '';
    }
  }
}
