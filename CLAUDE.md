# CLAUDE.md

## LOCKED UI — DO NOT TOUCH MAP MARKERS OR BUTTON LAYOUT
- **FREEZE `pinIcon` (`app.js`)**: Do NOT modify `<svg class="pn">`, `<svg class="pk">`, `<circle>`, `<text>` coordinates (`x`, `y`, `viewBox`), or `MP`/`MD` badge markup.
- **FREEZE Marker & Control CSS (`style.css`)**: Do NOT edit `.pin`, `.pin .pn`, `.pin .pk`, `.mp`, `.md`, `.tm` (time pill), `#undo`, `#redo`, or any `@media (min-width: 768px)` marker positioning rules.
- If a task involves pay calculations, presets, or logic, touch **ONLY** pay/calculation functions—never CSS or marker rendering.
