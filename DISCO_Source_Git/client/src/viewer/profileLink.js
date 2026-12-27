const near = (a, b, scale) => Math.abs(a - b) <= 1e-6 * Math.abs(scale);

/** Keeps the X and Y profiles alike: one width on the sky, the cursor in the middle.
 *
 * A member shows a `range()` of its cut, as fractions, whose whole `length()`
 * is in arcsec; `look(range, manual)` moves it, and `centre()` is the cursor.
 * Of the linked charts only one follows the image. The others follow that one,
 * or two charts with different fields would keep correcting each other.
 */
export class ProfileLink {
  constructor() {
    this.members = new Set();
    this.modes = { zoom: false, centre: false };
    this.span = null;
  }
  join(member) {
    this.members.add(member);
    this.settle(member);
    return () => {
      this.members.delete(member);
      if (!this.members.size) this.span = null;
    };
  }
  /** The width of `lead` is the one the others take. */
  setModes(modes, lead = null) {
    const released = this.modes.zoom && !modes.zoom || this.modes.centre && !modes.centre && !modes.zoom;
    this.modes = { ...modes };
    if (!modes.zoom || lead) this.span = null;
    if (released) for (const member of this.members) member.reset();
    for (const member of [lead, ...this.members]) if (member) this.settle(member);
  }
  /** Call after every change of a member: its view, its data or the cursor. */
  settle(member) {
    const length = member.length();
    if (member.busy() || !(length > 0)) return;
    if (this.modes.zoom) {
      const [a, b] = member.range(), span = (b - a) * length;
      if (!member.linked && this.span !== null) {
        // A chart that has just arrived takes the width in use.
        member.linked = true;
        this.adopt(member, length);
      } else if (this.span === null || !near(span, this.span, span)) {
        member.linked = true;
        this.span = span;
        for (const other of this.members) if (other !== member && other.length() > 0) {
          other.linked = true;
          this.adopt(other, other.length());
        }
      }
    } else member.linked = false;
    const at = this.modes.centre ? member.centre() : null, [a, b] = member.range();
    if (Number.isFinite(at) && !near((a + b) / 2, at, b - a)) member.look([at - (b - a) / 2, at + (b - a) / 2]);
  }
  adopt(member, length) {
    const [a, b] = member.range(), half = this.span / length / 2, middle = (a + b) / 2;
    if (!near(b - a, 2 * half, 2 * half)) member.look([middle - half, middle + half], true);
  }
}
export const profileLink = new ProfileLink();
