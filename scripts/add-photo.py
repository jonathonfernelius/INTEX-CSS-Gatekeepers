"""Make web-ready copies of a photo for the site.

Usage:  python scripts/add-photo.py path/to/photo.jpg srca-garden [max-width]

Writes public/img/photos/srca-garden-480.webp, -720.webp and -full.webp
(the full copy is capped at max-width, 1200px by default; use 2000 for
full-screen photos like the hero) and prints the line to paste into
homePhotos in data/site-content.js. Requires Pillow: pip install pillow
"""
import sys
from pathlib import Path

from PIL import Image, ImageOps

if len(sys.argv) not in (3, 4):
    sys.exit(__doc__)

src, name = Path(sys.argv[1]), sys.argv[2]
max_width = int(sys.argv[3]) if len(sys.argv) == 4 else 1200
out = Path(__file__).resolve().parent.parent / 'public' / 'img' / 'photos'
out.mkdir(parents=True, exist_ok=True)

# exif_transpose turns phone photos upright; RGB drops any alpha channel.
image = ImageOps.exif_transpose(Image.open(src)).convert('RGB')


def save(img, suffix, width, quality):
    if img.width > width:
        img = img.resize((width, round(img.height * width / img.width)), Image.LANCZOS)
    # WebP at these qualities keeps photos small for slow, costly connections.
    img.save(out / f'{name}-{suffix}.webp', 'WEBP', quality=quality, method=6)
    return img


save(image, '480', 480, 68)
save(image, '720', 720, 72)
full = save(image, 'full', max_width, 72)
print(f"photo('{name}', {full.width}, {full.height}, 'DESCRIBE THE PHOTO FOR SCREEN READERS'),")
