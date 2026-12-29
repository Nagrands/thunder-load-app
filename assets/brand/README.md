# Thunder — Obsidian Violet

Edit the download bolt in `tokens/thunder.tokens.json` (256-unit viewBox).
The identity colors apply to the mark and launcher tile. UI tokens are separate.
Keep the download path ID in logo, banner and Windows tray SVGs.

From the repository root, with Python 3.9+ in a virtual environment:

```sh
python3 -m pip install Pillow==11.3.0 resvg-py==0.2.0
python3 scripts/generate_brand_icons.py
```

The full build updates the standalone SVGs, launcher files, notifications,
tray states and website copies. Social preview text uses local system fonts.
Use `--app-only` for launcher files and their website PNG copies.
Check the arrow and state badges at 16 px on light and dark surfaces.
