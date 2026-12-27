"""Writes the DISCO logo files: a tilted ringed disk crossed by its radial profile."""
import os
import sys

OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
STOPS = '<stop offset="0" stop-color="#ff9a1f"/><stop offset=".48" stop-color="#e0369a"/><stop offset="1" stop-color="#7a2fe0"/>'
LINE = "M3 17.5C11 18 14.5 22 18.5 33.5S25 47.5 28 47.5s2.6-5.5 5-5.5 2.4 5.5 5.2 5.5 5-6.500 7.800-14S51 24.500 61 24"
def mark(uid, line, simple=False, gap=8.5, width=4):
    # The gradient turns with the rings: its ends are given already turned back.
    rings = ([(29, 18.5, 5.2), (17.5, 10.8, 5.6)] if simple else [(29.3, 18.8, 3.6), (22.2, 14, 4.4), (14.6, 8.4, 3.6)])
    body = "".join(f'<ellipse cx="32" cy="32" rx="{a}" ry="{b}" stroke-width="{w}"/>' for a, b, w in rings)
    return (f'<defs><linearGradient id="{uid}g" gradientUnits="userSpaceOnUse" x1="64.56" y1="32.29" x2="-0.56" y2="31.71">{STOPS}</linearGradient>'
            f'<mask id="{uid}m" maskUnits="userSpaceOnUse" x="-4" y="-4" width="72" height="72"><path fill="#fff" d="M-4-4h72v72H-4z"/>'
            f'<path d="{LINE}" fill="none" stroke="#000" stroke-width="{gap}" stroke-linecap="round"/></mask></defs>'
            f'<g mask="url(#{uid}m)"><g transform="rotate(-48 32 32)" fill="none" stroke="url(#{uid}g)">{body}</g></g>'
            f'<path d="{LINE}" fill="none" stroke="{line}" stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round"/>')
# "DISCO" in Inter Display Bold (SIL Open Font License), as outlines 100 units tall.
WORD, LEFT, RIGHT = "M42.8 100H7.4V0H43.2Q58.2 0 69.2 6.1Q80.2 12.2 86.2 23.4Q92.1 34.6 92.1 49.9Q92.1 65.3 86.2 76.5Q80.2 87.8 69.2 93.9Q58.1 100 42.8 100ZM28.1 82.6H41.7Q56.8 82.6 64.1 74.2Q71.3 65.7 71.3 49.9Q71.3 34.2 64.1 25.8Q56.8 17.4 41.9 17.4H28.1ZM121.1 0V100H100.4V0ZM170.4 101.6Q151.2 101.6 140.5 92.6Q129.8 83.5 129.8 67.2H149.7Q149.9 75.4 155.4 80Q160.9 84.6 170.5 84.6Q179.1 84.6 184.3 81.1Q189.6 77.7 189.6 71.8Q189.6 67 185.4 64Q181.2 60.9 171.7 58.9L161.1 56.6Q131.7 50.2 131.7 28.8Q131.7 19.7 136.5 12.9Q141.2 6 149.8 2.2Q158.3 -1.6 169.7 -1.6Q187 -1.6 197.1 7Q207.2 15.6 207.6 30.7H188.3Q187.8 23.6 182.8 19.5Q177.8 15.4 169.8 15.4Q162.1 15.4 157.3 18.9Q152.4 22.3 152.4 27.8Q152.4 32.4 156.4 35.2Q160.4 38.1 169.6 40.1L179.2 42.1Q195.2 45.6 202.6 52.4Q210 59.2 210 70.5Q210 84.9 199.4 93.3Q188.8 101.6 170.4 101.6ZM263 101.6Q249.3 101.6 238.6 95.3Q227.8 89.1 221.7 77.5Q215.5 65.9 215.5 50.1Q215.5 34.1 221.7 22.5Q227.8 10.9 238.6 4.7Q249.3 -1.6 263 -1.6Q274.8 -1.6 284.2 3Q293.5 7.5 299.5 15.8Q305.5 24.1 307.1 35.2H286.2Q284.4 26.4 278.3 21.5Q272.2 16.6 263.3 16.6Q250.6 16.6 243.4 25.7Q236.3 34.7 236.3 50.1Q236.3 65.3 243.4 74.3Q250.6 83.4 263.3 83.4Q272.2 83.4 278.2 78.5Q284.3 73.7 286.3 64.9H307.1Q305.5 76 299.5 84.3Q293.5 92.6 284.2 97.1Q274.8 101.6 263 101.6ZM359 101.6Q345.6 101.6 334.9 95.3Q324.2 89.1 318.1 77.5Q311.9 65.9 311.9 50.1Q311.9 34.1 318.1 22.5Q324.2 10.9 334.9 4.7Q345.6 -1.6 359 -1.6Q372.5 -1.6 383.1 4.7Q393.8 10.9 400 22.5Q406.2 34.1 406.2 50.1Q406.2 66 400 77.5Q393.8 89.1 383.1 95.3Q372.5 101.6 359 101.6ZM359 83.4Q370.6 83.4 378 74.7Q385.4 66 385.4 50.1Q385.4 34.1 378 25.4Q370.6 16.6 359 16.6Q347.5 16.6 340.1 25.4Q332.7 34.1 332.7 50.1Q332.7 66 340.1 74.7Q347.5 83.4 359 83.4Z", 7.4, 406.2
def word(x, y, h, colour):
    k = h / 100
    return f'<path transform="translate({x - LEFT * k:.3f} {y}) scale({k})" fill="{colour}" d="{WORD}"/>', (RIGHT - LEFT) * k
def save(name, box, body): open(f"{OUT}/{name}", "w").write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{box}" role="img" aria-label="DISCO">{body}</svg>\n')
INK, PAPER, NIGHT = "#1d1033", "#ffffff", "#170c29"
save("disco-mark.svg", "0 0 64 64", mark("a", INK)); save("disco-mark-dark.svg", "0 0 64 64", mark("b", PAPER))
save("disco-icon.svg", "0 0 64 64", f'<rect width="64" height="64" rx="14" fill="{NIGHT}"/><g transform="translate(5.500 5.500) scale(.828)">{mark("c", PAPER, True, 9.5, 5)}</g>')
for name, c, u in (("disco-logo.svg", INK, "d"), ("disco-logo-dark.svg", PAPER, "e")):
    w, n = word(79, 17.5, 29, c); save(name, f"0 0 {79 + n + 6:.0f} 64", mark(u, c) + w)
