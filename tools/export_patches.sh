#!/usr/bin/env bash
# Exporta los cambios locales de .work/<repo> (y de sus submódulos) a patches/<repo>/
# como un parche por repositorio: patches/<repo>/[<submódulo>/]0001-cszm-web.patch
# Después de exportar, tools/fetch_sources.sh debe reproducir exactamente el mismo árbol.
set -euo pipefail

szRoot="$(cd "$(dirname "$0")/.." && pwd)"

exportRepo() {
	local szName="$1"
	local szDir="$szRoot/.work/$szName"
	local szOutRoot="$szRoot/patches/$szName"
	rm -rf "$szOutRoot"
	mkdir -p "$szOutRoot"

	# Archivos nuevos: intent-to-add para que entren en el diff (respeta .gitignore)
	git -C "$szDir" add -N .

	# Raíz (sin cambios de punteros de submódulos)
	git -C "$szDir" diff --ignore-submodules=all --binary > "$szOutRoot/0001-cszm-web.patch"

	# Submódulos con cambios
	local szSub
	while IFS= read -r szSub; do
		[[ -n "$szSub" ]] || continue
		git -C "$szDir/$szSub" add -N .
		if [[ -n "$(git -C "$szDir/$szSub" status --porcelain --untracked-files=no)" ]]; then
			mkdir -p "$szOutRoot/$szSub"
			git -C "$szDir/$szSub" diff --binary > "$szOutRoot/$szSub/0001-cszm-web.patch"
		fi
	done < <(git -C "$szDir" submodule foreach --recursive --quiet 'echo "$displaypath"')

	find "$szOutRoot" -name '*.patch' -empty -delete
	find "$szOutRoot" -name '*.patch' -printf '%6s  %P\n' | sort -k2
}

exportRepo "${1:-engine}"
