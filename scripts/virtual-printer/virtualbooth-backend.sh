#!/bin/sh
# SnapSync virtual printer backend for CUPS (macOS) — with output previews.
# Emulates a dye-sub/inkjet printer: saves the exact job a real printer would
# receive (filtered PDF), rasterizes it to a PNG preview, records the resolved
# job options, and maintains an index.html print log in ~/VirtualPrints.
#
# Install (run in Terminal):
#   sudo ./install-mac.sh
#
# Then open ~/VirtualPrints/index.html to verify what the "printer" received.

JOB_ID="$1"; shift
USER="$1"; shift
TITLE="$1"; shift
COPIES="$1"; shift
OPTIONS="$1"; shift

SPOOL_DIR="$HOME/VirtualPrints"
mkdir -p "$SPOOL_DIR"

INFILE=""
if [ -n "$1" ]; then
  INFILE="$1"
else
  # Job came over stdin: spool it first
  INFILE="$SPOOL_DIR/.stdin.$$"
  cat > "$INFILE"
fi

BASE="job-${JOB_ID}"
OUT_PDF="$SPOOL_DIR/${BASE}.pdf"
cp "$INFILE" "$OUT_PDF"
[ -z "$1" ] && rm -f "$INFILE"

# --- Raster preview of page 1 (sips ships with macOS and rasterizes PDFs) ---
PREVIEW_OK="no"
if sips -s format png "$OUT_PDF" --out "$SPOOL_DIR/${BASE}.png" >/dev/null 2>&1; then
  PREVIEW_OK="yes"
fi

# --- Parse interesting options out of the CUPS options argument ---
MEDIA=$(printf '%s' "$OPTIONS" | tr ' ' '\n' | sed -n 's/^media=//p' | head -1)
COLOR=$(printf '%s' "$OPTIONS" | tr ' ' '\n' | sed -n 's/^ColorModel=//p' | head -1)
FIT=$(printf '%s' "$OPTIONS" | tr ' ' '\n' | sed -n 's/^fit-to-page/p' | head -1)
COPIES_OPT=$(printf '%s' "$OPTIONS" | tr ' ' '\n' | sed -n 's/^copies=//p' | head -1)
[ -z "$COPIES_OPT" ] && COPIES_OPT="$COPIES"

# --- Per-job metadata ---
NOW=$(date '+%Y-%m-%d %H:%M:%S')
cat > "$SPOOL_DIR/${BASE}.txt" <<EOF
job-id:     $JOB_ID
received:   $NOW
user:       $USER
title:      $TITLE
copies:     ${COPIES_OPT:-$COPIES}
media:      ${MEDIA:-(not specified)}
colorModel: ${COLOR:-(not specified)}
fit-to-page: ${FIT:+yes}${FIT:-no}
preview:    $PREVIEW_OK
options:    $OPTIONS
EOF

# --- Rebuild the print log (index.html) ---
LOG="$SPOOL_DIR/index.html"
{
  echo '<!doctype html><html><head><meta charset="utf-8"><title>VirtualBooth Print Log</title>'
  echo '<style>body{background:#111;color:#eee;font:14px -apple-system,sans-serif;margin:2rem}'
  echo 'h1{font-size:1.4rem}.job{display:flex;gap:1.5rem;background:#1c1c1e;border-radius:12px;padding:1rem;margin-bottom:1rem;align-items:flex-start}'
  echo 'img{max-height:240px;border:1px solid #444;border-radius:6px;background:#fff}'
  echo 'pre{margin:0;white-space:pre-wrap;color:#9fd69f;font:12px Menlo,monospace}'
  echo '.meta{color:#aaa;font:11px Menlo,monospace}</style></head><body>'
  echo '<h1>VirtualBooth — jobs received (newest first)</h1>'
  for f in "$SPOOL_DIR"/job-*.txt; do
    [ -e "$f" ] || continue
    base="${f%.txt}"
    echo '<div class="job">'
    if [ -f "$base.png" ]; then
      echo "<img src=\"$(basename "$base").png\">"
    else
      echo '<div style="color:#f66">no preview</div>'
    fi
    echo '<div><pre>'
    cat "$f"
    echo '</pre><p class="meta">files: '"$(basename "$base")"'.pdf'
    [ -f "$base.png" ] && echo " · $(basename "$base").png"
    echo '</p></div></div>'
  done
  echo '</body></html>'
} > "$LOG" 2>/dev/null

echo "Saved $OUT_PDF (preview: $PREVIEW_OK)"
exit 0
