#!/bin/sh
# Score npm packages with Socket and print one Markdown table row each.
#
# Usage:   sh scripts/score-deps.sh [--public] <name@version>...
# Example: sh scripts/score-deps.sh zod@4.6.7 ai@7.1.1
#
# Default mode runs `socket package score` (the Socket CLI's own token and org).
# It costs 100 API quota units per package and keeps full reports in
# .tmp/deps/<name>.md. `socket package shallow` isn't used: on CLI 1.18 it gets a
# 404 from the batch API.
#
# --public reads Socket's token-free firewall API instead, the source the Bun
# security scanner and `sfw` use. It costs no quota and needs curl and jq.
#
# Output: a Markdown table on stdout with the package's own (shallow) scores on a
# 0-100 scale, then any critical, high or middle alerts.
set -eu

mode=cli
if [ "${1:-}" = "--public" ]; then
	mode=public
	shift
fi

out_dir=".tmp/deps"
mkdir -p "$out_dir"

printf '| Package | Overall | Supply chain | Vulnerability | Quality | Maintenance | License | Critical/high/middle alerts |\n'
printf '| --- | --- | --- | --- | --- | --- | --- | --- |\n'

row_public() {
	purl=$(printf 'pkg:npm/%s' "$1" | jq -sRr @uri)
	if ! json=$(curl -fsS -m 30 "https://firewall-api.socket.dev/purl/$purl"); then
		printf '| %s | error | | | | | | public API request failed |\n' "$1"
		return
	fi
	printf '%s' "$json" | jq -r --arg spec "$1" '
		def pct: if . == null then "?" else (. * 100 | round | tostring) end;
		[ $spec,
		  (.score.overall | pct), (.score.supplyChain | pct), (.score.vulnerability | pct),
		  (.score.quality | pct), (.score.maintenance | pct), (.score.license | pct),
		  ([.alerts[]? | select(.severity == "critical" or .severity == "high" or .severity == "middle")
		    | "\(.severity):\(.type)"] | unique | join(", ") | if . == "" then "none" else . end)
		] | "| " + join(" | ") + " |"'
}

row_cli() {
	file="$out_dir/$(printf '%s' "$1" | tr '/@' '__').md"
	if ! socket package score npm "$1" --markdown --no-banner --no-spinner >"$file" 2>&1; then
		printf '| %s | error | | | | | | see %s |\n' "$1" "$file"
		return
	fi
	# The first "Shallow Score" block is the package's own score.
	score() {
		awk -v key="$1" '
			/^### Shallow Score/ { inblock = 1; next }
			inblock && /^### / { exit }
			inblock && index($0, "- " key ": ") == 1 { sub("- " key ": ", ""); print; exit }
		' "$file"
	}
	alerts=$(awk '
		/^### Alerts for this package/ { inblock = 1; next }
		inblock && /^### / { exit }
		inblock && /^\| (high|middle|critical) / { gsub(/^\| | *\|$/, ""); gsub(/ *\| */, ":"); printf "%s%s", sep, $0; sep = ", " }
	' "$file")
	printf '| %s | %s | %s | %s | %s | %s | %s | %s |\n' \
		"$1" "$(score Overall)" "$(score 'Supply Chain')" "$(score Vulnerability)" \
		"$(score Quality)" "$(score Maintenance)" "$(score License)" "${alerts:-none}"
}

for spec in "$@"; do
	if [ "$mode" = public ]; then row_public "$spec"; else row_cli "$spec"; fi
done
