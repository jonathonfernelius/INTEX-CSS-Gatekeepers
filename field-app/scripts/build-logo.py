"""Builds the "SR&C Field" logo from the brand kit's horizontal logo.

It keeps the sun-and-wave mark and the divider exactly as they are in
brand-kit/logos/svg/logo-horizontal-*.svg and replaces "Solomon / Rise & Care"
with "SR&C / Field", set in Outfit (the brand typeface) and converted to
shapes, so the logo needs no font on the phone.

Needs fontTools (pip install fonttools) and the Outfit 400 and 600 TTF files
(free from Google Fonts). Run from the repository root:

    python field-app/scripts/build-logo.py Outfit-Regular.ttf Outfit-SemiBold.ttf

Writes field-app/public/icons/field-lockup-white.svg and field-lockup-navy.svg.
"""

import re
import sys
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'field-app' / 'public' / 'icons'

# Same palette as the brand kit's own logos.
VERSIONS = {
    'white': {'text': '#FFFFFF', 'accent': '#F4A261', 'source': 'logo-horizontal-white.svg'},
    'navy': {'text': '#14304F', 'accent': '#C75B1E', 'source': 'logo-horizontal-navy.svg'},
}

TEXT_X = 239.0  # where "Solomon" starts in the original
LINES = [
    # (text, font, size, baseline, letter spacing in em, which characters are accent)
    ('SR&C', 'bold', 60, 80.0, 0.0, {'&'}),
    ('Field', 'regular', 41, 123.0, 0.01, set()),
]


def glyph_paths(font, text, size, x, baseline, tracking):
    """Returns [(char, svg path d)] and the line's width."""
    glyphs = font.getGlyphSet()
    cmap = font.getBestCmap()
    hmtx = font['hmtx']
    scale = size / font['head'].unitsPerEm
    out = []
    cursor = x
    for ch in text:
        name = cmap[ord(ch)]
        pen = SVGPathPen(glyphs, ntos=lambda n: f'{n:.2f}'.rstrip('0').rstrip('.'))
        glyphs[name].draw(TransformPen(pen, (scale, 0, 0, -scale, cursor, baseline)))
        out.append((ch, pen.getCommands()))
        cursor += hmtx[name][0] * scale + tracking * size
    return out, cursor - x


def main(regular_path, bold_path):
    fonts = {'regular': TTFont(regular_path), 'bold': TTFont(bold_path)}
    for key, v in VERSIONS.items():
        source = (ROOT / 'brand-kit' / 'logos' / 'svg' / v['source']).read_text()
        mark = re.search(r'<path transform="[^"]*"[^>]*/>', source).group(0)
        divider = re.search(r'<rect [^>]*/>', source).group(0)

        parts, widest = [], 0.0
        for text, weight, size, baseline, tracking, accent in LINES:
            glyphs, width = glyph_paths(fonts[weight], text, size, TEXT_X, baseline, tracking)
            widest = max(widest, width)
            for ch, d in glyphs:
                if d:
                    parts.append(f'<path fill="{v["accent"] if ch in accent else v["text"]}" d="{d}"/>')

        width = round(TEXT_X + widest + 24)
        svg = (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} 153" width="{width}" height="153" '
            f'role="img" aria-label="SR&amp;C Field"><title>SR&amp;C Field</title>'
            + mark + divider + ''.join(parts) + '</svg>\n'
        )
        target = OUT / f'field-lockup-{key}.svg'
        target.write_text(svg)
        print(f'Wrote {target.relative_to(ROOT)} ({len(svg) // 1024} KB, {width}x153)')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
