#!/bin/bash
set -euo pipefail

# FAA and GitHub downloads sometimes answer 5xx for a moment; retry each
# request before failing the build.
curl() {
  command curl --retry 4 --retry-delay 3 --retry-all-errors "$@"
}

echo "📥 Downloading FAA data..."

# Data goes in public/ so Next.js serves it statically
DATA_DIR="public/data"
CIFP_DIR="$DATA_DIR/cifp"
AIRSPACE_DIR="$DATA_DIR/airspace"
APPROACH_DB_DIR="$DATA_DIR/approach-db"
OBSTACLE_DIR="$DATA_DIR/obstacles"
MVA_DIR="$DATA_DIR/mva"

mkdir -p "$CIFP_DIR" "$AIRSPACE_DIR" "$APPROACH_DB_DIR" "$OBSTACLE_DIR" "$MVA_DIR"

# ── Step 1: Download approach-db (source of truth for cycle) ─────────────────
echo "Fetching FAA instrument approach database release..."
APPROACH_DB_RELEASE_API="https://api.github.com/repos/andyfangdz/faa-instrument-approach-db/releases/latest"

# Anonymous api.github.com requests are rate-limited per IP, which 403s on
# shared CI runners; authenticate when a token is available. The release-asset
# download below stays unauthenticated: it redirects to a signed CDN URL that
# rejects requests carrying an Authorization header.
github_api_curl() {
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" "$@"
  else
    curl -fsSL "$@"
  fi
}

RELEASE_JSON="$(github_api_curl "$APPROACH_DB_RELEASE_API")"

# Release tag = CIFP cycle (from CIFP zip filename the scraper used)
CIFP_CYCLE="$(echo "$RELEASE_JSON" | node -e '
  let raw = "";
  process.stdin.on("data", chunk => (raw += chunk));
  process.stdin.on("end", () => {
    process.stdout.write(JSON.parse(raw).tag_name || "");
  });
')"

APPROACH_DB_URL="$(echo "$RELEASE_JSON" | node -e '
  let raw = "";
  process.stdin.on("data", chunk => (raw += chunk));
  process.stdin.on("end", () => {
    const parsed = JSON.parse(raw);
    const asset = (parsed.assets || []).find(item => item.name === "approaches.json");
    if (asset && asset.browser_download_url) {
      process.stdout.write(asset.browser_download_url);
    }
  });
')"

if [ -z "$APPROACH_DB_URL" ]; then
  echo "❌ Could not find approaches.json release URL"
  exit 1
fi

if [ -z "$CIFP_CYCLE" ]; then
  echo "❌ Could not determine CIFP cycle from release tag"
  exit 1
fi

echo "Fetching approach DB from $APPROACH_DB_URL..."
curl -fsSL "$APPROACH_DB_URL" -o "$APPROACH_DB_DIR/approaches.json"

# dtpp_cycle_number inside the JSON is the d-TPP cycle (can differ from CIFP cycle)
DTPP_CYCLE="$(node -e '
  const path = require("path");
  const d = require(path.resolve("'"$APPROACH_DB_DIR/approaches.json"'"));
  process.stdout.write(d.dtpp_cycle_number || "");
')"

echo "✅ Approach DB downloaded ($(wc -c < "$APPROACH_DB_DIR/approaches.json" | tr -d ' ') bytes)"
echo "📌 CIFP cycle: $CIFP_CYCLE, d-TPP cycle: $DTPP_CYCLE"

# ── Step 2: Download the matching CIFP ───────────────────────────────────────
CIFP_ZIP_URL="https://aeronav.faa.gov/Upload_313-d/cifp/CIFP_${CIFP_CYCLE}.zip"
echo "Fetching CIFP from $CIFP_ZIP_URL..."
if ! curl -fsSL "$CIFP_ZIP_URL" -o "/tmp/cifp.zip"; then
  echo "❌ Failed to download CIFP_${CIFP_CYCLE}.zip — cycle may no longer be available on FAA servers"
  exit 1
fi
unzip -o -j "/tmp/cifp.zip" "FAACIFP18" -d "$CIFP_DIR"
rm "/tmp/cifp.zip"
echo "$CIFP_CYCLE" > "$CIFP_DIR/cycle.txt"
echo "✅ CIFP data downloaded ($(wc -c < "$CIFP_DIR/FAACIFP18" | tr -d ' ') bytes, cycle $CIFP_CYCLE)"

# NASR publishes separate APT and FRQ CSV archives on the CIFP effective date.
nasr_date="$(node -e '
  const [,yy,mm,dd] = process.argv[1].match(/^(\d{2})(\d{2})(\d{2})$/);
  const month = new Date(Date.UTC(2000+Number(yy), Number(mm)-1)).toLocaleString("en-US",{month:"short",timeZone:"UTC"});
  console.log(dd+"_"+month+"_20"+yy);
' "$CIFP_CYCLE")"
mkdir -p "$DATA_DIR/nasr"
for group in APT FRQ; do
  archive="$DATA_DIR/nasr/$group.zip"
  curl -fsSL "https://nfdc.faa.gov/webContent/28DaySub/extra/${nasr_date}_${group}_CSV.zip" -o "$archive"
  file="$group.csv"
  if [[ "$group" == APT ]]; then file=APT_BASE.csv; fi
  unzip -oj "$archive" "$file" -d "$DATA_DIR/nasr"
  rm "$archive"
done

# ── Step 3: Download airspace overlays ───────────────────────────────────────
# Pinned to a specific commit so upstream force-pushes/deletions cannot
# silently change or break the airspace data.
AIRSPACE_DATA_COMMIT="064ed5102e29c008235361436dd42a2ff8a73000"
AIRSPACE_BASE_URL="https://raw.githubusercontent.com/drnic/faa-airspace-data/$AIRSPACE_DATA_COMMIT"

download_airspace() {
  local class_name="$1"
  local source_file="$2"
  local target_file="$3"
  echo "Fetching Class $class_name airspace..."
  curl -fsSL "$AIRSPACE_BASE_URL/$source_file" -o "$target_file.tmp"
  # Validate the payload is parseable GeoJSON before moving it into place.
  node -e '
    const fs = require("fs");
    const parsed = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    if (!Array.isArray(parsed.features)) {
      throw new Error("GeoJSON payload has no features array");
    }
  ' "$target_file.tmp" || {
    echo "❌ Class $class_name airspace payload failed GeoJSON validation"
    rm -f "$target_file.tmp"
    exit 1
  }
  mv "$target_file.tmp" "$target_file"
  echo "✅ Class $class_name airspace downloaded ($(wc -c < "$target_file" | tr -d ' ') bytes)"
}

download_airspace "B" "class_b.geo.json" "$AIRSPACE_DIR/class_b.geojson"
download_airspace "C" "class_c.geo.json" "$AIRSPACE_DIR/class_c.geojson"
download_airspace "D" "class_d.geo.json" "$AIRSPACE_DIR/class_d.geojson"

# ── Step 4: Download FAA Digital Obstacle File (published obstacles) ─────────
# Stage to a temp dir and validate before installing, so a bad download never
# replaces a previously good DOF.DAT (same pattern as the airspace payloads).
DOF_URL="https://aeronav.faa.gov/Obst_Data/DAILY_DOF_DAT.ZIP"
echo "Fetching FAA Digital Obstacle File from $DOF_URL..."
DOF_STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "$DOF_STAGE_DIR"' EXIT
curl -fsSL "$DOF_URL" -o "$DOF_STAGE_DIR/dof.zip"
unzip -o -j "$DOF_STAGE_DIR/dof.zip" "DOF.DAT" -d "$DOF_STAGE_DIR"

# Validate the payload before accepting it: currency-date header present and a
# plausible record count (the daily file carries ~650k obstacle records).
if ! head -1 "$DOF_STAGE_DIR/DOF.DAT" | grep -q "CURRENCY DATE"; then
  echo "❌ DOF.DAT is missing the CURRENCY DATE header"
  exit 1
fi
DOF_LINE_COUNT="$(wc -l < "$DOF_STAGE_DIR/DOF.DAT" | tr -d ' ')"
if [ "$DOF_LINE_COUNT" -lt 100000 ]; then
  echo "❌ DOF.DAT is implausibly small ($DOF_LINE_COUNT lines)"
  exit 1
fi
mv "$DOF_STAGE_DIR/DOF.DAT" "$OBSTACLE_DIR/DOF.DAT"
echo "✅ Digital Obstacle File downloaded ($DOF_LINE_COUNT lines, $(head -1 "$OBSTACLE_DIR/DOF.DAT" | tr -s ' ' | sed 's/^ *//'))"

# ── Step 5: Download FAA MVA charts for the TRACON facility presets ─────────
# AIXM 5.1 Minimum Vectoring Altitude charts, one per facility preset in
# lib/tracon-facilities.ts (the single list of charts). Charts are revised
# individually, not on the CIFP cycle, so the current file is always taken.
MVA_BASE_URL="https://aeronav.faa.gov/MVA_Charts/aixm"
MVA_CHART_IDS="$(node --import tsx -e '
  import("./lib/tracon-facilities.ts").then(({ TRACON_FACILITIES }) => {
    process.stdout.write(TRACON_FACILITIES.map((facility) => facility.mvaChartId).join(" "));
  });
')"
if [ -z "$MVA_CHART_IDS" ]; then
  echo "❌ Could not list MVA charts from lib/tracon-facilities.ts"
  exit 1
fi
for chart in $MVA_CHART_IDS; do
  echo "Fetching MVA chart $chart..."
  curl -fsSL "$MVA_BASE_URL/$chart.xml" -o "$MVA_DIR/$chart.xml.tmp"
  if ! grep -q "AIXMBasicMessage" "$MVA_DIR/$chart.xml.tmp" || ! grep -q "posList" "$MVA_DIR/$chart.xml.tmp"; then
    echo "❌ MVA chart $chart is not an AIXM airspace message"
    rm -f "$MVA_DIR/$chart.xml.tmp"
    exit 1
  fi
  mv "$MVA_DIR/$chart.xml.tmp" "$MVA_DIR/$chart.xml"
done
echo "✅ MVA charts downloaded ($(echo "$MVA_CHART_IDS" | wc -w | tr -d ' ') charts)"

echo "🎉 All data downloaded successfully (CIFP: $CIFP_CYCLE, d-TPP: $DTPP_CYCLE)"
