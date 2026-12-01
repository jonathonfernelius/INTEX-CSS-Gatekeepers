# Solomon Rise & Care — Brand Guide (for website builders & AI assistants)

Use this file as the single source of truth when designing or coding anything for **Solomon Rise & Care**. All logo files are in the `logos/` folder.

---

## 1. Name

- Full name: **Solomon Rise & Care** (always with the ampersand `&`, never "and")
- Short name: **SR&C** (only when space is tight, e.g. mobile header, social avatar)

## 2. Logo files

| File | Use it for |
|---|---|
| `logos/svg/logo-horizontal-navy.svg` | **Primary logo.** Website header / navbar on light backgrounds |
| `logos/svg/logo-horizontal-white.svg` | Header or footer on navy / dark backgrounds or photos |
| `logos/svg/logo-stacked-navy.svg` | Centered layouts: hero, about page, footer, print |
| `logos/svg/logo-stacked-white.svg` | Same, on dark backgrounds |
| `logos/svg/logo-compact-SRC-navy.svg` / `-white.svg` | Small spaces: mobile nav, social profile pictures |
| `logos/svg/mark-navy.svg` / `mark-white.svg` | The sun-and-wave symbol alone (decorative, loaders, watermarks) |
| `*-black.svg` | One-colour black versions for faxes, stamps, single-colour print |
| `logos/png/*.png` | Same logos as high-resolution transparent PNGs (for tools that don't accept SVG) |
| `logos/png/favicon-32.png`, `favicon-192.png`, `favicon-512.png`, `apple-touch-icon.png` | Browser tab icon and phone home-screen icon |

**Prefer SVG on the website** (sharp at every size). Text in the logos is already converted to shapes, so they don't need the font installed.

### Logo rules
- Don't stretch, squash, rotate, add shadows/outlines, or recolor the logo beyond the provided versions.
- Keep clear space around the logo at least equal to the height of the "S" in "Solomon".
- Minimum size: horizontal logo **160px wide** on screen; below that use the compact `SR&C` version.
- On photos, only use the white logo over a dark, calm area (or add a navy overlay behind it).

## 3. Colours

| Role | Name | Hex | Notes |
|---|---|---|---|
| Primary | Deep Navy | `#14304F` | Logo, headings, primary buttons, footer background |
| Accent | Sunrise Orange | `#C75B1E` | The "&", links, highlights, secondary buttons. Passes contrast on white |
| Accent on dark | Soft Sunrise | `#F4A261` | Use instead of Sunrise Orange on navy backgrounds |
| Background | Mist | `#EDF0F4` | Alternating section backgrounds, cards |
| Background | White | `#FFFFFF` | Main page background |
| Text | Ink | `#14304F` | Headings |
| Text | Slate | `#4A5565` | Body copy and secondary text |

Use the orange sparingly. It's the "sunrise" in the brand: one accent per section, not large fills.

## 4. Typography

One typeface for everything: **Outfit** (free Google Font, Open Font License).

```html
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700&display=swap" rel="stylesheet">
```

| Use | Weight | Size (desktop) | Letter spacing |
|---|---|---|---|
| H1 | 600 SemiBold | 48–64px | -0.03em |
| H2 | 600 SemiBold | 36–40px | -0.02em |
| H3 | 600 SemiBold | 24px | -0.01em |
| Body | 400 Regular | 17–18px, line-height 1.6 | normal |
| Small labels / eyebrows | 500 Medium, UPPERCASE | 13px | 0.18em |
| Buttons | 600 SemiBold | 16px | normal |

## 5. Ready-to-use CSS

```css
:root {
  --color-navy: #14304F;
  --color-orange: #C75B1E;
  --color-orange-light: #F4A261; /* on navy backgrounds */
  --color-mist: #EDF0F4;
  --color-white: #FFFFFF;
  --color-text: #4A5565;

  --font: 'Outfit', system-ui, sans-serif;
  --radius: 10px;
}

body {
  margin: 0;
  font-family: var(--font);
  font-size: 18px;
  line-height: 1.6;
  color: var(--color-text);
  background: var(--color-white);
}
h1, h2, h3 { color: var(--color-navy); font-weight: 600; line-height: 1.1; }
h1 { font-size: clamp(2.5rem, 5vw, 4rem); letter-spacing: -0.03em; }
h2 { font-size: clamp(2rem, 3.5vw, 2.5rem); letter-spacing: -0.02em; }
a  { color: var(--color-orange); }

.btn-primary {
  background: var(--color-navy); color: #fff;
  padding: 14px 28px; border-radius: var(--radius);
  font-weight: 600; text-decoration: none; display: inline-block;
}
.btn-secondary {
  border: 2px solid var(--color-navy); color: var(--color-navy);
  padding: 12px 26px; border-radius: var(--radius);
  font-weight: 600; text-decoration: none; display: inline-block;
}
.section-alt { background: var(--color-mist); }
.footer { background: var(--color-navy); color: #fff; }
.footer a { color: var(--color-orange-light); }
```

## 6. Favicon tags

```html
<link rel="icon" type="image/png" sizes="32x32" href="/logos/png/favicon-32.png">
<link rel="icon" type="image/png" sizes="192x192" href="/logos/png/favicon-192.png">
<link rel="apple-touch-icon" href="/logos/png/apple-touch-icon.png">
<meta name="theme-color" content="#14304F">
```

## 7. Look & feel

- **Personality:** warm, hopeful, caring, trustworthy. The mark is a person greeting the sunrise over the waves.
- **Layout:** clean and spacious, with plenty of white space, rounded corners (10px) and soft section backgrounds in Mist.
- **Imagery:** real, warm photography of people and community; natural light. Avoid cold stock-photo looks.
- **Don't:** gradients everywhere, neon colours, emoji as icons, more than one accent colour.
- Use simple line icons (e.g. Lucide or Heroicons, 1.5–2px stroke) in navy.

## 8. Content

Don't invent facts about the organisation (services, prices, staff, stats, testimonials, contact details). Use clear placeholders like `[YOUR PHONE NUMBER]` until the real information is provided.
