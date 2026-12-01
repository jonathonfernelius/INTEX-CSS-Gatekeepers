# Pillar illustrations

`source/` holds the team's brush drawings as SVG, one per pillar:
`education.svg`, `water-shelter.svg` and `jobs.svg`.

The home page doesn't load these files directly. Run

    python3 scripts/build-illustrations.py

to turn them into `views/partials/illustration-<pillar>.ejs`: the same
shapes, cropped, coloured with the site's navy, with the moving parts
marked for animation. Re-run it whenever a drawing changes. Which shapes
move is set in `PARTS` at the top of the script.
