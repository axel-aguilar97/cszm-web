#!/usr/bin/env bash
# Clona el motor y el cliente en .work/ en los commits fijados de versions.env
# (con submódulos) y aplica los parches propios:
#   patches/<repo>/*.patch                      -> sobre la raíz del repo
#   patches/<repo>/<ruta/submódulo>/*.patch     -> sobre ese submódulo
# Para regenerar los parches desde .work/ usar tools/export_patches.sh.
#   ./tools/fetch_sources.sh            -> prepara todo desde cero (DESCARTA cambios locales en .work/)
set -euo pipefail

szRoot="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck disable=SC1091
source "$szRoot/versions.env"
szWork="$szRoot/.work"
mkdir -p "$szWork"

applyPatchDir() {
	local szRepoDir="$1" szPatchDir="$2" szLabel="$3"
	local szPatch
	for szPatch in "$szPatchDir"/*.patch; do
		[[ -e "$szPatch" ]] || continue
		echo "[$szLabel] aplicando $(basename "$szPatch")"
		git -C "$szRepoDir" apply --whitespace=nowarn "$szPatch"
	done
}

prepareRepo() {
	local szName="$1" szRepo="$2" szCommit="$3"
	local szDir="$szWork/$szName"
	if [[ ! -d "$szDir/.git" ]]; then
		git -c core.autocrlf=false clone --no-checkout "$szRepo" "$szDir"
	fi
	git -C "$szDir" config core.autocrlf false
	git -C "$szDir" fetch --quiet origin "$szCommit"
	git -C "$szDir" checkout --quiet --force "$szCommit"
	git -C "$szDir" -c core.autocrlf=false submodule update --init --recursive --force --quiet
	git -C "$szDir" submodule foreach --recursive --quiet 'git config core.autocrlf false; git checkout --quiet --force HEAD; git clean -fdq'
	git -C "$szDir" clean -fdq

	local szPatchRoot="$szRoot/patches/$szName"
	applyPatchDir "$szDir" "$szPatchRoot" "$szName"
	# Parches de submódulos: cualquier subcarpeta de patches/<repo>/ es la ruta del submódulo
	if [[ -d "$szPatchRoot" ]]; then
		local szSub
		while IFS= read -r szSub; do
			local szRel="${szSub#"$szPatchRoot"/}"
			applyPatchDir "$szDir/$szRel" "$szSub" "$szName/$szRel"
		done < <(find "$szPatchRoot" -mindepth 1 -type d -exec sh -c 'ls "$1"/*.patch >/dev/null 2>&1' _ {} \; -print | sort)
	fi
	echo "[$szName] listo en $(git -C "$szDir" rev-parse --short HEAD)"
}

prepareRepo engine "$ENGINE_REPO" "$ENGINE_COMMIT"
prepareRepo client "$CLIENT_REPO" "$CLIENT_COMMIT"
