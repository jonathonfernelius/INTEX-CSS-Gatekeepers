# Pillar illustrations

`source/` holds the team's brush drawings as SVG: one per pillar
(`education.svg`, `water-shelter.svg`, `jobs.svg`) and one per pilot in
"The model in practice" (`cafe-shave-ice.svg`, `farming-gardens.svg`,
`her-project.svg`). Each brush stroke is its own `<path id="shape-NN">`.

The home page doesn't load these files directly. Run

    python3 scripts/build-illustrations.py

to turn them into `views/partials/illustration-<name>.ejs`: the same
shapes, cropped, coloured with the site's navy, with the moving parts
marked for animation. Re-run it whenever a drawing changes. Which shapes
move is set in `PARTS` at the top of the script.
