#!/usr/bin/env bash
# Start de webcams elk uur bij daglicht en het leren elke nacht. Tijden in UTC.
minuten_geleden() {
  local t; t=$(gh run list --workflow "$1" --limit 1 --json createdAt -q '.[0].createdAt')
  if [ -z "$t" ]; then echo 99999; else echo $(( ($(date +%s) - $(date -d "$t" +%s)) / 60 )); fi
}
uur=${UUR:-$(date -u +%-H)}
if [ "$uur" -ge 6 ] && [ "$uur" -le 19 ] && [ "$(minuten_geleden webcams.yml)" -ge 55 ]; then gh workflow run webcams.yml; fi
if [ "$uur" -ge 2 ] && [ "$uur" -le 5 ] && [ "$(minuten_geleden leren.yml)" -ge 360 ]; then gh workflow run leren.yml; fi
echo "gekeken om $uur uur UTC"
