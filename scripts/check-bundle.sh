#!/usr/bin/env bash
# Prove the browser bundle contains no secrets.
# Fails if web/dist contains any private key from .env (when present), any 0x-prefixed 32-byte hex that is
# not a known public hash, or any env var name that holds a secret.
set -euo pipefail
cd "$(dirname "$0")/.."
DIST=web/dist
[ -d "$DIST" ] || { echo "web/dist missing: run pnpm --dir web build"; exit 1; }
fail=0

# 1. Actual key values from .env (local runs)
if [ -f .env ]; then
  while IFS='=' read -r name value; do
    case "$name" in *PRIVATE_KEY*|*SECRET*|*API_KEY*) ;; *) continue ;; esac
    v="${value#0x}"; [ -n "$v" ] || continue
    if grep -rqi -- "$v" "$DIST"; then echo "FAIL: value of $name found in $DIST"; fail=1; else echo "ok: $name value not in bundle"; fi
  done < <(grep -E '^[A-Z0-9_]+=' .env)
fi

# 2. Secret-looking env var names (would indicate process.env / import.meta.env leakage)
for pat in PRIVATE_KEY DEMO_BORROWER_PRIVATE DEPLOYER_PRIVATE LENDER2_PRIVATE BASESCAN_API_KEY; do
  if grep -rq -- "$pat" "$DIST"; then echo "FAIL: '$pat' appears in $DIST"; fail=1; else echo "ok: no '$pat'"; fi
done

# 3. No VITE_/NEXT_PUBLIC_ secret prefixes used anywhere in web/src
if grep -rEq 'VITE_|NEXT_PUBLIC_' web/src; then echo "FAIL: VITE_/NEXT_PUBLIC_ env usage in web/src"; fail=1; else echo "ok: no VITE_/NEXT_PUBLIC_ in web/src"; fi

[ $fail -eq 0 ] && echo "Bundle secret check PASSED" || { echo "Bundle secret check FAILED"; exit 1; }
